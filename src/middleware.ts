import { NextRequest, NextResponse } from "next/server"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { secretsMatch } from "@/lib/constant-time"
import {
  MAINTENANCE_PATH,
  MAINTENANCE_TEXT,
  isMaintenanceExempt,
  serviceKeyFromRequest,
} from "@/lib/maintenance"
import { verifyJwt } from "@/lib/server/v2/jwt"

// The exact origins allowed to make credentialed cross-origin requests to
// the v2 API. Matched as whole hostnames, never as a domain suffix: a suffix
// test like `.tully.sh` trusts every sibling subdomain, including
// assets.wasans.tully.sh — the public R2 bucket, which can serve
// attacker-uploaded HTML — and since those hosts are same-site, the
// SameSite=Lax auth cookie is sent with their requests too, so the one thing
// that would otherwise blunt a reflected-credentials policy doesn't apply.
// The site itself calls /v2 same-origin (see src/lib/api.ts), so this list
// only needs the genuine cross-origin callers; add a host here deliberately.
const allowedHosts = new Set([
  "wasans.tully.sh",
  "parkourreborn.com",
  "www.parkourreborn.com",
])

function isAllowedOrigin(origin: string) {
  try {
    const { hostname, protocol } = new URL(origin)

    // localhost (any port, http included) is for local development only.
    if (hostname === "localhost" || hostname === "127.0.0.1") {
      return true
    }

    return protocol === "https:" && allowedHosts.has(hostname)
  } catch {
    return false
  }
}

function applyCorsHeaders(response: NextResponse, origin: string) {
  response.headers.set("Access-Control-Allow-Origin", origin)
  response.headers.set("Access-Control-Allow-Credentials", "true")
  response.headers.set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
  response.headers.set(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, Idempotency-Key, X-Requested-With, Accept"
  )
  response.headers.set("Vary", "Origin")
}

// Everything the pages legitimately pull in. Kept as one place to look so a
// new third-party dependency has to be a deliberate edit rather than an
// accident nobody notices.
const cspDirectives = [
  "default-src 'self'",
  // No third-party scripts at all now that the ad script is gone. The
  // inline/eval allowances are Next's hydration payload only, and are the
  // thing to tighten next by moving them onto nonces.
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://cdn.discordapp.com https://*.rbxcdn.com https://assets.wasans.tully.sh https://i.ytimg.com",
  // The R2 endpoint: owners preview old WR Drive files from the private
  // uploads bucket (/admin/site/wr-imports).
  "media-src 'self' blob: https://assets.wasans.tully.sh https://*.r2.cloudflarestorage.com",
  "font-src 'self' data:",
  // R2 S3 endpoint: browsers PUT videos straight to the private uploads
  // bucket with presigned URLs (see /v2/uploads).
  "connect-src 'self' https://assets.wasans.tully.sh https://*.r2.cloudflarestorage.com",
  // Combo videos are YouTube embeds (the no-cookie host); nothing else is
  // framed. Nothing here may be framed, and nothing may post a form off-site.
  "frame-src https://www.youtube-nocookie.com https://www.youtube.com",
  "frame-ancestors 'none'",
  "form-action 'self' https://discord.com https://accounts.google.com https://apis.roblox.com",
  "base-uri 'self'",
  "object-src 'none'",
  "upgrade-insecure-requests",
].join("; ")

// Applied to every response, API and page alike. These are the headers that
// decide how much an XSS or a clickjacking attempt is worth if one ever
// lands, so they belong on responses that predate the bug rather than being
// added after one is found.
function applySecurityHeaders(response: NextResponse, request: NextRequest) {
  response.headers.set("X-Content-Type-Options", "nosniff")
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin")
  response.headers.set("X-Frame-Options", "DENY")
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()")
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin")

  // Report-only to begin with: a CSP that breaks the site is a CSP someone
  // switches off. Watch for violations, tighten script-src onto nonces, then
  // promote this to Content-Security-Policy.
  response.headers.set("Content-Security-Policy-Report-Only", cspDirectives)

  if (request.nextUrl.protocol === "https:") {
    response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
  }

  return response
}

// ---- Maintenance mode -----------------------------------------------------
//
// While the maintenance_mode switch is on (admin Site page), everyone but
// owners gets the maintenance page and the public API answers 503. What
// stays open is listed in isMaintenanceExempt; the cron worker and the
// Discord bot get through by presenting their keys.

type MaintenanceEnv = CloudflareEnv & {
  JWT_SECRET?: string
  CRON_SECRET?: string
  BOT_TO_SITE_KEY?: string
  botApiKey?: string
  BOT_API_KEY?: string
}

const PERMISSION_OWNER = 4
const ACCESS_COOKIE = "wasans_v2_access"

// The switch is read from D1 at most once per isolate every few seconds, so
// the site doesn't pay a query on every request. Turning it on or off
// reaches every visitor within that window.
const MAINTENANCE_CACHE_MS = 5_000
let maintenanceCache: { on: boolean; at: number } | null = null

async function readMaintenanceMode(env: MaintenanceEnv) {
  const now = Date.now()
  if (maintenanceCache && now - maintenanceCache.at < MAINTENANCE_CACHE_MS) {
    return maintenanceCache.on
  }

  let on = false
  try {
    const row = await env.wasans
      .prepare(`SELECT enabled FROM feature_flags WHERE key = 'maintenance_mode'`)
      .first<{ enabled: number }>()
    on = Number(row?.enabled) === 1
  } catch {
    // No row, no table yet, or D1 unreachable: never freeze the site
    // because the switch couldn't be read.
    on = false
  }

  maintenanceCache = { on, at: now }
  return on
}

async function isOwnerRequest(request: NextRequest, env: MaintenanceEnv) {
  const token = request.cookies.get(ACCESS_COOKIE)?.value
  const secret = env.JWT_SECRET || process.env.JWT_SECRET
  if (!token || !secret) {
    return false
  }

  const claims = await verifyJwt(token, secret).catch(() => null)
  return Boolean(claims && claims.perm >= PERMISSION_OWNER)
}

function isServiceRequest(request: NextRequest, env: MaintenanceEnv) {
  const provided = serviceKeyFromRequest(request.headers)
  if (!provided) {
    return false
  }

  const keys = [
    env.CRON_SECRET || process.env.CRON_SECRET,
    env.BOT_TO_SITE_KEY || env.botApiKey || env.BOT_API_KEY || process.env.BOT_TO_SITE_KEY || process.env.botApiKey || process.env.BOT_API_KEY,
  ]
  return keys.some((key) => secretsMatch(provided, String(key || "").trim()))
}

// Returns the response to send instead of the real one, or null to let the
// request through.
async function maintenanceResponse(request: NextRequest): Promise<NextResponse | null> {
  const { pathname } = request.nextUrl
  if (isMaintenanceExempt(pathname)) {
    return null
  }

  let env: MaintenanceEnv
  try {
    env = (await getCloudflareContext({ async: true })).env as MaintenanceEnv
  } catch {
    return null
  }
  if (!env?.wasans || !(await readMaintenanceMode(env))) {
    return null
  }

  if (isServiceRequest(request, env) || (await isOwnerRequest(request, env))) {
    return null
  }

  const noStore = { "Cache-Control": "no-store", "Retry-After": "300" }

  if (pathname.startsWith("/v2/")) {
    return NextResponse.json(
      { error: { code: "maintenance", message: MAINTENANCE_TEXT, request_id: null, details: null } },
      { status: 503, headers: noStore }
    )
  }

  // Pages: show the maintenance page at the address they asked for. Only
  // GET and HEAD can be rewritten to a page; anything else (a form post, a
  // server action) gets the plain text.
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new NextResponse(MAINTENANCE_TEXT, { status: 503, headers: { ...noStore, "Content-Type": "text/plain; charset=utf-8" } })
  }

  const response = NextResponse.rewrite(new URL(MAINTENANCE_PATH, request.url))
  response.headers.set("Cache-Control", "no-store")
  return response
}

export async function middleware(request: NextRequest) {
  const origin = request.headers.get("origin")
  const isApiRequest = request.nextUrl.pathname.startsWith("/v2/")
  const isPreflight = request.method === "OPTIONS"

  if (isPreflight && isApiRequest) {
    if (!origin) {
      return new NextResponse(null, { status: 204 })
    }

    if (!isAllowedOrigin(origin)) {
      return NextResponse.json({ error: "Origin not allowed" }, { status: 403 })
    }

    const response = new NextResponse(null, { status: 204 })
    applyCorsHeaders(response, origin)
    return applySecurityHeaders(response, request)
  }

  const frozen = await maintenanceResponse(request)
  if (frozen) {
    if (isApiRequest && origin && isAllowedOrigin(origin)) {
      applyCorsHeaders(frozen, origin)
    }
    return applySecurityHeaders(frozen, request)
  }

  const response = NextResponse.next()

  if (isApiRequest && origin && isAllowedOrigin(origin)) {
    applyCorsHeaders(response, origin)
  }

  return applySecurityHeaders(response, request)
}

export const config = {
  matcher: [
    // Everything except Next's own build output and files served straight
    // from /public, which do not need (and should not pay for) this pass.
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
}
