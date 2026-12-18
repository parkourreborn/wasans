// Maintenance mode, the parts shared by the middleware, the maintenance page
// and the admin switch. Kept free of `server-only` (and of anything that
// touches D1) so the middleware can import it and `node --test` can cover
// it.

export const MAINTENANCE_TEXT = "Wasans is under maintenance"

export const MAINTENANCE_MESSAGE_MAX_LENGTH = 280

// The page every frozen request is rewritten to. Its URL stays the one the
// visitor asked for.
export const MAINTENANCE_PATH = "/maintenance"

// What still works while the site is frozen, for everyone:
//  - /v2/auth/*: signing in, so an owner can get past the freeze (and the
//    refresh that keeps their session alive).
//  - /v2/internal/*: the video worker's callbacks, which authenticate
//    themselves; freezing them would lose finished jobs.
//  - /v2/health: uptime checks.
//  - the maintenance page itself, and the icons it uses. Next's build
//    output under /_next is already left out by the middleware's matcher;
//    /_next/data and friends are matched here so a page that's frozen
//    still loads its own scripts.
const EXEMPT_PREFIXES = ["/v2/auth/", "/v2/internal/", "/_next/", "/images/"]
const EXEMPT_PATHS = new Set([
  "/v2/health",
  MAINTENANCE_PATH,
  "/icon.png",
  "/apple-icon.png",
  "/favicon.ico",
  "/robots.txt",
])

export function isMaintenanceExempt(pathname: string) {
  return EXEMPT_PATHS.has(pathname) || EXEMPT_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

// The key a server-to-server caller presents: the cron worker sends
// `Authorization: Bearer <CRON_SECRET>`, the Discord bot its BOT_TO_SITE_KEY
// either that way or in X-Api-Key / X-Bot-Api-Key (see bot-auth.ts).
export function serviceKeyFromRequest(headers: Headers) {
  const authorization = headers.get("authorization")
  if (authorization?.startsWith("Bearer ")) {
    return authorization.slice("Bearer ".length).trim() || null
  }

  return headers.get("x-api-key")?.trim() || headers.get("x-bot-api-key")?.trim() || null
}

export type MaintenanceSettings = {
  message: string | null
  // Unix seconds, or null when no time was given.
  eta: number | null
}

// Cleans what an owner typed in the admin page. Returns an error message
// instead when it can't be saved.
export function parseMaintenanceSettings(body: unknown): MaintenanceSettings | { error: string } {
  if (!body || typeof body !== "object") {
    return { error: "message and eta are required" }
  }

  const { message, eta } = body as { message?: unknown; eta?: unknown }

  if (message !== null && typeof message !== "string") {
    return { error: "message must be text or null" }
  }
  const cleanMessage = typeof message === "string" ? message.replace(/\s+/g, " ").trim() : ""
  if (cleanMessage.length > MAINTENANCE_MESSAGE_MAX_LENGTH) {
    return { error: `message can be at most ${MAINTENANCE_MESSAGE_MAX_LENGTH} characters` }
  }

  if (eta !== null && (typeof eta !== "number" || !Number.isInteger(eta) || eta <= 0)) {
    return { error: "eta must be a unix time in seconds, or null" }
  }

  return { message: cleanMessage || null, eta: eta ?? null }
}
