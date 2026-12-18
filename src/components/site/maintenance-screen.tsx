"use client"

import { useEffect, useState } from "react"
import Image from "next/image"
import { MessageSquareIcon } from "lucide-react"
import { apiV2 } from "@/lib/api"
import { MAINTENANCE_TEXT } from "@/lib/maintenance"
import { LoginDialogProvider, useLoginDialog } from "@/components/site/login-dialog"
import { DISCORD_INVITE_URL } from "@/components/site/nav-items"

const PERMISSION_OWNER = 4
const RELOADED_KEY = "wasans:maintenance-owner-reload"

export function MaintenanceScreen({ message, eta }: { message: string | null; eta: number | null }) {
  return (
    <LoginDialogProvider>
      <OwnerSessionCheck />
      <main className="flex min-h-svh items-center justify-center bg-background px-6 py-12 text-foreground">
        <div className="flex w-full max-w-[520px] flex-col items-center gap-7 text-center">
          <Image src="/images/logo-mark.png" alt="" width={44} height={56} priority unoptimized />

          <div className="flex flex-col items-center gap-3.5">
            <p className="label-caps m-0 inline-flex items-center gap-2 text-[14px] text-primary">
              <span aria-hidden="true" className="size-2 rounded-full bg-primary" />
              Maintenance
            </p>
            <h1 className="m-0 font-display text-[40px] leading-none font-bold tracking-[0.01em] uppercase sm:text-[52px]">
              {MAINTENANCE_TEXT}
            </h1>
            {message ? (
              <p className="m-0 max-w-[440px] text-[16px] leading-relaxed text-muted-foreground">{message}</p>
            ) : null}
          </div>

          {eta ? <ExpectedBack eta={eta} /> : null}

          <a
            href={DISCORD_INVITE_URL}
            className="label-caps inline-flex min-h-11 items-center gap-2.5 rounded-sm border border-line-strong bg-surface-2 px-5 text-[15px] text-foreground no-underline transition-colors hover:border-[#5a5a5a] hover:bg-surface-3"
          >
            <MessageSquareIcon aria-hidden="true" className="size-[18px]" />
            Join the Discord
          </a>

          <StaffSignIn />
        </div>
      </main>
    </LoginDialogProvider>
  )
}

function StaffSignIn() {
  const { openLogin } = useLoginDialog()

  return (
    <button
      type="button"
      onClick={() => openLogin("Owners can sign in to use the site while it’s under maintenance.")}
      className="min-h-11 cursor-pointer bg-transparent px-2 text-[13px] text-subtle-foreground underline underline-offset-4 transition-colors hover:text-foreground"
    >
      Staff sign in
    </button>
  )
}

// The time is formatted in the visitor's own time zone, which the server
// doesn't know, so it is only filled in once the page is in the browser.
function ExpectedBack({ eta }: { eta: number }) {
  const [now, setNow] = useState<number | null>(null)

  useEffect(() => {
    const tick = () => setNow(Date.now())
    tick()
    const timer = window.setInterval(tick, 30_000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <div className="flex w-full flex-col items-center gap-1 border-y border-line px-1 py-3.5 sm:flex-row sm:justify-between sm:gap-4">
      <span className="label-caps text-[14px] whitespace-nowrap text-subtle-foreground">Expected back</span>
      <span className="num text-[15px] text-foreground">{now === null ? "\u00a0" : expectedBackText(eta * 1000, now)}</span>
    </div>
  )
}

function expectedBackText(etaMs: number, nowMs: number) {
  const eta = new Date(etaMs)
  const now = new Date(nowMs)
  const time = eta.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })

  const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const days = Math.round((startOfDay(eta) - startOfDay(now)) / 86_400_000)
  const day =
    days === 0 ? "Today" : days === 1 ? "Tomorrow" : eta.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })

  const minutes = Math.round((etaMs - nowMs) / 60_000)
  if (minutes <= 0) return `${day}, ${time} · any minute now`
  const left = minutes < 60 ? `${minutes}m` : minutes < 48 * 60 ? `${Math.round(minutes / 60)}h` : `${Math.round(minutes / 1440)}d`
  return `${day}, ${time} · in ~${left}`
}

// An owner whose 15-minute access token has run out lands here too, since
// the middleware can't see the refresh token (it's scoped to /v2/auth). Asking
// who is signed in refreshes the session if there is one; if it's an owner,
// one reload takes them through to the real page.
function OwnerSessionCheck() {
  useEffect(() => {
    let cancelled = false

    void (async () => {
      try {
        const response = await fetch(apiV2("/auth/me"), { cache: "no-store" })
        if (!response.ok || cancelled) return
        const body = (await response.json()) as { data?: { user?: { permission?: number } | null } }
        const isOwner = Number(body.data?.user?.permission) >= PERMISSION_OWNER
        // At most once a minute per tab, so a session the middleware still
        // won't accept can't reload forever.
        const last = Number(window.sessionStorage.getItem(RELOADED_KEY)) || 0
        if (isOwner && Date.now() - last > 60_000) {
          window.sessionStorage.setItem(RELOADED_KEY, String(Date.now()))
          window.location.reload()
        }
      } catch {
        // Offline or the API is unreachable: stay on this page.
      }
    })()

    return () => {
      cancelled = true
    }
  }, [])

  return null
}
