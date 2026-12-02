"use client"

import { useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"

export type StateFilter = "all" | "pending" | "approved" | "denied"
export type SortOrder = "newest" | "oldest"

export type SubmissionFilters = {
  /** Free text, as typed (trimmed before it is sent). */
  q: string
  /** A trial name on the trial runs list, a category slug on the combos list. */
  scope: string
  player: string
  state: StateFilter
  sort: SortOrder
  /** Trial runs only: just the runs whose video failed to process. */
  failed: boolean
  page: number
}

// The URL is the single source of truth for every filter, so links such as
// "Your submissions" or a failed-video notice work even when this page is
// already open, filtered views can be shared, and Back restores them.
// player_uuid and video_status keep the names older links already use.
const KEYS = {
  q: "q",
  player: "player_uuid",
  state: "state",
  sort: "sort",
  failed: "video_status",
  page: "page",
} as const

function readState(value: string | null): StateFilter {
  return value === "pending" || value === "approved" || value === "denied" ? value : "all"
}

function readPage(value: string | null) {
  const page = Math.floor(Number(value))
  return Number.isFinite(page) && page > 1 ? page : 1
}

export function useSubmissionFilters(scopeKey: "trial" | "category") {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const filters: SubmissionFilters = {
    q: searchParams.get(KEYS.q) ?? "",
    scope: searchParams.get(scopeKey) ?? "",
    player: searchParams.get(KEYS.player) ?? "",
    state: readState(searchParams.get(KEYS.state)),
    sort: searchParams.get(KEYS.sort) === "oldest" ? "oldest" : "newest",
    failed: searchParams.get(KEYS.failed) === "failed",
    page: readPage(searchParams.get(KEYS.page)),
  }

  const hrefWith = useCallback(
    (patch: Partial<SubmissionFilters>) => {
      const params = new URLSearchParams(searchParams.toString())
      const set = (key: string, value: string | null) => {
        if (value) params.set(key, value)
        else params.delete(key)
      }
      if ("q" in patch) set(KEYS.q, patch.q?.trim() ? patch.q : null)
      if ("scope" in patch) set(scopeKey, patch.scope || null)
      if ("player" in patch) set(KEYS.player, patch.player || null)
      if ("state" in patch) set(KEYS.state, patch.state && patch.state !== "all" ? patch.state : null)
      if ("sort" in patch) set(KEYS.sort, patch.sort === "oldest" ? "oldest" : null)
      if ("failed" in patch) set(KEYS.failed, patch.failed ? "failed" : null)
      // Any change other than the page itself starts again from page 1.
      set(KEYS.page, "page" in patch && patch.page && patch.page > 1 ? String(patch.page) : null)
      const search = params.toString()
      return search ? `${pathname}?${search}` : pathname
    },
    [pathname, scopeKey, searchParams]
  )

  // Filters replace the history entry; paging pushes one, so Back steps
  // through pages the way it does on the leaderboard.
  const update = useCallback(
    (patch: Partial<SubmissionFilters>) => {
      const href = hrefWith(patch)
      if ("page" in patch) router.push(href, { scroll: true })
      else router.replace(href, { scroll: false })
    },
    [hrefWith, router]
  )

  const activeCount =
    (filters.q.trim() ? 1 : 0) +
    (filters.scope ? 1 : 0) +
    (filters.player ? 1 : 0) +
    (filters.state !== "all" ? 1 : 0) +
    (filters.failed ? 1 : 0)

  const clearHref = (() => {
    const search = filters.sort === "oldest" ? "?sort=oldest" : ""
    return `${pathname}${search}`
  })()

  return { filters, update, hrefWith, activeCount, clearHref }
}

// The search box types into local state and writes ?q= after a pause, so
// there is no navigation per keystroke. When the URL changes underneath
// (a nav link, Clear filters), the box follows it.
export function useDebouncedQuery(urlQuery: string, onCommit: (value: string) => void) {
  const [draft, setDraft] = useState(urlQuery)
  const [synced, setSynced] = useState(urlQuery)
  if (urlQuery !== synced) {
    setSynced(urlQuery)
    setDraft(urlQuery)
  }

  useEffect(() => {
    if (draft === urlQuery) {
      return
    }
    const timer = window.setTimeout(() => onCommit(draft), 300)
    return () => window.clearTimeout(timer)
  }, [draft, urlQuery, onCommit])

  return [draft, setDraft] as const
}

// The run page's back link returns to the list exactly as it was filtered.
const LIST_HREF_KEY = "submissions_list_href"

export function rememberListHref(href: string) {
  try {
    window.sessionStorage.setItem(LIST_HREF_KEY, href)
  } catch {
    // Storage blocked: the back link just goes to the unfiltered list.
  }
}

function readListHref() {
  try {
    return window.sessionStorage.getItem(LIST_HREF_KEY)
  } catch {
    return null
  }
}

const noopSubscribe = () => () => {}

export function useRememberedListHref(kind: "trials" | "combos") {
  const stored = useSyncExternalStore(noopSubscribe, readListHref, () => null)
  return stored && stored.startsWith(`/submissions/${kind}`) ? stored : `/submissions/${kind}`
}
