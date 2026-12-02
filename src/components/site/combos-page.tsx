"use client"

import { useCallback, useMemo, useState } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { ChevronRightIcon, LocateFixedIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react"
import { apiV2 } from "@/lib/api"
import { formatCount, formatDate } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useApi } from "@/hooks/use-api"
import { PlayerAvatar } from "@/components/custom/player-avatar"
import { useAuthSession } from "@/components/custom/use-auth-session"
import { useLoginDialog } from "@/components/site/login-dialog"
import { PageHeader } from "@/components/site/page-header"
import { Pager } from "@/components/site/pager"
import { RankCell } from "@/components/site/rank-cell"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

const PAGE_SIZE = 50

type ComboCategory = { slug: string; label: string; status: "active" | "disabled"; sort_order: number }
type ComboCategoriesResponse = { data?: ComboCategory[] }

type Entry = {
  player_uuid: string
  player_name: string
  discord_avatar?: string | null
  discord_discriminator?: string | null
  discord_id?: string | null
  has_roblox_avatar?: number | null
  combo_count: number | null
  submission_uuid: string | null
  date: number | null
  rank: number | null
}
type BoardResponse = { data?: { results?: Entry[] } }

type Row = Entry & { combo_count: number; rank: number; position: number; isMe: boolean }

// Desktop: Pos | Player | Combo | Gap | Set | open. Phones keep Pos,
// Player (with the date under the name) and Combo.
const gridClass =
  "grid grid-cols-[2.75rem_minmax(0,1fr)_5.5rem] md:grid-cols-[4rem_minmax(0,1fr)_7rem_6rem_8.5rem_2rem] items-center"

function pageFrom(value: string | null) {
  const page = Math.floor(Number(value))
  return Number.isFinite(page) && page > 1 ? page : 1
}

export function CombosPage() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { user } = useAuthSession()
  const { openLogin } = useLoginDialog()

  const categoriesState = useApi<ComboCategoriesResponse>(apiV2("/combo-categories"))
  const categories = useMemo(
    () =>
      [...(categoriesState.data?.data ?? [])]
        .filter((category) => category.status !== "disabled")
        .sort((a, b) => a.sort_order - b.sort_order),
    [categoriesState.data]
  )

  const requested = searchParams.get("category") ?? ""
  const active = categories.find((category) => category.slug === requested) ?? categories[0] ?? null
  const page = pageFrom(searchParams.get("page"))
  const focusMe = searchParams.get("focus") === "me"

  const board = useApi<BoardResponse>(
    active ? `${apiV2(`/leaderboards/combos/${encodeURIComponent(active.slug)}`)}?page=1&limit=500` : null
  )

  const ranked = useMemo<Row[]>(
    () =>
      (board.data?.data?.results ?? [])
        .filter((entry): entry is Entry & { combo_count: number } => entry.combo_count != null)
        .map((entry, index) => ({
          ...entry,
          rank: entry.rank ?? index + 1,
          position: index + 1,
          isMe: entry.player_uuid === user?.uuid,
        })),
    [board.data, user?.uuid]
  )
  const record = ranked[0] ?? null
  const me = ranked.find((row) => row.isMe) ?? null

  // The search box filters this category's board in place.
  const [query, setQuery] = useState("")
  const [queryFor, setQueryFor] = useState(active?.slug)
  if (queryFor !== active?.slug) {
    setQueryFor(active?.slug)
    setQuery("")
  }
  const needle = query.trim().toLowerCase()
  const filtered = needle ? ranked.filter((row) => row.player_name.toLowerCase().includes(needle)) : ranked
  const totalPages = needle ? 1 : Math.max(1, Math.ceil(ranked.length / PAGE_SIZE))
  const shownPage = Math.min(page, totalPages)
  const rows = needle ? filtered : filtered.slice((shownPage - 1) * PAGE_SIZE, shownPage * PAGE_SIZE)

  const hrefFor = useCallback(
    (target: { category?: string; page?: number; focus?: boolean }) => {
      const params = new URLSearchParams()
      const slug = target.category ?? active?.slug
      if (slug && slug !== categories[0]?.slug) params.set("category", slug)
      if (target.page && target.page > 1) params.set("page", String(target.page))
      if (target.focus) params.set("focus", "me")
      const search = params.toString()
      return search ? `${pathname}?${search}` : pathname
    },
    [active?.slug, categories, pathname]
  )

  // The "you" bar hides while your own row is on screen.
  const [meInView, setMeInView] = useState(false)
  const myRowRef = useCallback(
    (node: HTMLLIElement | null) => {
      if (!node) {
        return
      }
      if (focusMe) {
        node.scrollIntoView({ block: "center" })
        const params = new URLSearchParams(window.location.search)
        params.delete("focus")
        const search = params.toString()
        window.history.replaceState(null, "", search ? `${pathname}?${search}` : pathname)
      }
      const observer = new IntersectionObserver(([entry]) => setMeInView(entry.isIntersecting), {
        rootMargin: "-56px 0px -64px 0px",
      })
      observer.observe(node)
      return () => observer.disconnect()
    },
    [focusMe, pathname]
  )
  const myRowShown = rows.some((row) => row.isMe) && meInView

  const submitCombo = () => {
    if (user) router.push("/submit?type=combo")
    else openLogin("Sign in to submit a combo.")
  }

  const loading = categoriesState.loading || (active != null && board.loading)

  return (
    <>
      <PageHeader
        title="Combos"
        description="Each player's best approved combo in every category. A tie goes to whoever set it first."
        actions={
          <Button size="lg" className="label-caps text-[15px]" onClick={submitCombo}>
            <PlusIcon />
            Submit a combo
          </Button>
        }
      >
        {categories.length > 0 ? (
          <nav aria-label="Combo category" className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-0.5">
            {categories.map((category) => (
              <Link
                key={category.slug}
                href={hrefFor({ category: category.slug })}
                scroll={false}
                aria-current={category.slug === active?.slug ? "page" : undefined}
                className={cn(
                  "label-caps flex h-10 shrink-0 items-center rounded-lg border px-4 text-[15px] transition-colors",
                  category.slug === active?.slug
                    ? "border-foreground bg-foreground text-background"
                    : "border-line-strong text-muted-foreground hover:border-[#5a5a5a] hover:text-foreground"
                )}
              >
                {category.label}
              </Link>
            ))}
          </nav>
        ) : null}
        <RecordBanner loading={loading} record={record} runnerUp={ranked[1] ?? null} label={active?.label ?? ""} />
      </PageHeader>

      <section className="mx-auto flex max-w-[1200px] flex-col gap-4 px-4 pb-10 pt-6" aria-label={`${active?.label ?? "Combo"} leaderboard`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex h-10 w-full max-w-sm items-center gap-2.5 rounded-lg border border-line-strong bg-surface px-3 text-subtle-foreground transition-colors focus-within:border-primary sm:w-80">
            <SearchIcon className="size-4 shrink-0" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find a player"
              aria-label="Find a player on this board"
              className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-subtle-foreground [&::-webkit-search-cancel-button]:hidden"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="-mr-1 flex size-7 cursor-pointer items-center justify-center rounded-md hover:bg-surface-3 hover:text-foreground"
                aria-label="Clear search"
              >
                <XIcon className="size-4" />
              </button>
            ) : null}
          </label>
          <p className="label-caps text-[15px] text-subtle-foreground" aria-live="polite">
            {loading
              ? " "
              : needle
                ? `${formatCount(filtered.length)} ${filtered.length === 1 ? "match" : "matches"}`
                : `${formatCount(ranked.length)} ${ranked.length === 1 ? "player" : "players"}`}
          </p>
        </div>

        <div className="border-t border-line">
          <div className={cn(gridClass, "label-caps h-9 border-b border-line px-3 text-[13px] text-subtle-foreground")} aria-hidden>
            <span>Pos</span>
            <span>Player</span>
            <span className="text-right">Combo</span>
            <span className="hidden text-right md:block">Gap</span>
            <span className="hidden text-right md:block">Set</span>
            <span className="hidden md:block" />
          </div>

          {loading ? (
            <ol aria-label="Loading leaderboard">
              {Array.from({ length: 10 }).map((_, index) => (
                <li key={index} className={cn(gridClass, "h-12 border-b border-[#1c1c1c] px-3")}>
                  <Skeleton className="h-4 w-6 rounded-sm bg-surface-3" />
                  <span className="flex items-center gap-2.5">
                    <Skeleton className="size-7 rounded-md bg-surface-3" />
                    <Skeleton className="h-4 w-32 rounded-sm bg-surface-3" />
                  </span>
                  <Skeleton className="ml-auto h-4 w-12 rounded-sm bg-surface-3" />
                  <Skeleton className="ml-auto hidden h-4 w-10 rounded-sm bg-surface-3 md:block" />
                  <Skeleton className="ml-auto hidden h-4 w-20 rounded-sm bg-surface-3 md:block" />
                  <span className="hidden md:block" />
                </li>
              ))}
            </ol>
          ) : categoriesState.error || board.error ? (
            <div className="flex flex-col items-center gap-3 px-4 py-14 text-center">
              <p className="text-[15px] text-muted-foreground">
                Couldn&apos;t load the combo leaderboard. {categoriesState.error || board.error}
              </p>
              <Button variant="outline" onClick={categoriesState.error ? categoriesState.refetch : board.refetch}>
                Try again
              </Button>
            </div>
          ) : categories.length === 0 ? (
            <p className="px-4 py-14 text-center text-[15px] text-muted-foreground">There are no combo categories yet.</p>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-4 py-14 text-center">
              <p className="text-[15px] text-muted-foreground">
                {needle ? <>No players match &ldquo;{query.trim()}&rdquo;.</> : `Nobody has an approved ${active?.label ?? ""} combo yet.`}
              </p>
              {!needle ? (
                <Button variant="outline" onClick={submitCombo}>
                  Be the first
                </Button>
              ) : null}
            </div>
          ) : (
            <ol aria-label={`${active?.label} combos`}>
              {rows.map((row, index) => (
                <li
                  key={row.player_uuid}
                  ref={row.isMe ? myRowRef : undefined}
                  className={cn(
                    gridClass,
                    "relative h-14 border-b border-[#1c1c1c] px-3 transition-colors hover:bg-surface-3 md:h-12",
                    row.isMe ? "bg-primary/10 hover:bg-primary/15" : index % 2 === 1 && "bg-surface"
                  )}
                >
                  <RankCell rank={row.rank} />
                  <span className="flex min-w-0 items-center gap-2.5">
                    <PlayerAvatar
                      size="sm"
                      className="size-7"
                      playerName={row.player_name}
                      playerUuid={row.player_uuid}
                      hasRobloxAvatar={row.has_roblox_avatar}
                      discordId={row.discord_id}
                      discordAvatar={row.discord_avatar}
                      discordDiscriminator={row.discord_discriminator}
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="flex min-w-0 items-center gap-2">
                        <Link
                          href={`/players/${encodeURIComponent(row.player_uuid)}`}
                          className="relative z-10 truncate text-[15px] font-medium hover:underline hover:underline-offset-4"
                        >
                          {row.player_name}
                        </Link>
                        {row.isMe ? <span className="label-caps shrink-0 bg-primary px-1.5 text-[12px] text-primary-foreground">You</span> : null}
                      </span>
                      <span className="text-[13px] leading-tight text-subtle-foreground md:hidden">{formatDate(row.date)}</span>
                    </span>
                  </span>
                  <span className="num text-right text-base font-semibold">
                    {row.submission_uuid ? (
                      <Link
                        href={`/submissions/${encodeURIComponent(row.submission_uuid)}`}
                        aria-label={`${row.player_name}'s ${formatCount(row.combo_count)} combo`}
                        className="after:absolute after:inset-0"
                      >
                        {formatCount(row.combo_count)}
                      </Link>
                    ) : (
                      formatCount(row.combo_count)
                    )}
                  </span>
                  <span className="hidden text-right md:block">
                    {row.position === 1 ? (
                      <span className="label-caps text-[13px] text-gold">Record</span>
                    ) : record ? (
                      <span className="num text-[13px] text-subtle-foreground">−{formatCount(record.combo_count - row.combo_count)}</span>
                    ) : null}
                  </span>
                  <span className="hidden text-right text-[13px] text-subtle-foreground md:block">{formatDate(row.date)}</span>
                  <span className="hidden justify-end text-subtle-foreground md:flex" aria-hidden>
                    {row.submission_uuid ? <ChevronRightIcon className="size-4" /> : null}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>

        {!needle ? <Pager page={shownPage} totalPages={totalPages} hrefFor={(target) => hrefFor({ page: target })} className="pt-3" /> : null}

        {me && !myRowShown && !loading ? (
          <YouBar
            me={me}
            ahead={ranked[me.position - 2] ?? null}
            onJump={() => {
              const targetPage = Math.max(1, Math.ceil(me.position / PAGE_SIZE))
              setQuery("")
              router.push(hrefFor({ page: targetPage, focus: true }), { scroll: false })
            }}
          />
        ) : null}
      </section>
    </>
  )
}

function RecordBanner({
  loading,
  record,
  runnerUp,
  label,
}: {
  loading: boolean
  record: Row | null
  runnerUp: Row | null
  label: string
}) {
  if (loading) {
    return <Skeleton className="h-[88px] w-full rounded-lg bg-surface-2" />
  }
  if (!record) {
    return null
  }

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-line-strong bg-surface px-4 py-4 sm:px-5">
      <span className="num text-[40px] font-semibold leading-none text-gold sm:text-[52px]">{formatCount(record.combo_count)}</span>
      <span className="flex min-w-0 flex-col gap-1.5">
        <span className="flex min-w-0 items-center gap-2.5">
          <PlayerAvatar
            size="sm"
            className="size-7"
            playerName={record.player_name}
            playerUuid={record.player_uuid}
            hasRobloxAvatar={record.has_roblox_avatar}
            discordId={record.discord_id}
            discordAvatar={record.discord_avatar}
            discordDiscriminator={record.discord_discriminator}
          />
          <Link href={`/players/${encodeURIComponent(record.player_uuid)}`} className="truncate text-base font-semibold hover:underline hover:underline-offset-4">
            {record.player_name}
          </Link>
          <span className="label-caps shrink-0 bg-gold px-1.5 text-[12px] text-background">Record</span>
        </span>
        <span className="text-[13px] text-subtle-foreground">
          {label} record, set {formatDate(record.date)}
          {runnerUp ? ` · ${formatCount(record.combo_count - runnerUp.combo_count)} ahead of #2` : ""}
        </span>
      </span>
      {record.submission_uuid ? (
        <Button variant="outline" asChild className="sm:ml-auto">
          <Link href={`/submissions/${encodeURIComponent(record.submission_uuid)}`}>Watch</Link>
        </Button>
      ) : null}
    </div>
  )
}

function YouBar({ me, ahead, onJump }: { me: Row; ahead: Row | null; onJump: () => void }) {
  return (
    <aside
      aria-label="Your position"
      className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 flex items-center gap-x-3 rounded-lg border border-primary bg-surface-2 px-3 py-2.5 shadow-[0_16px_40px_rgba(0,0,0,0.6)] sm:gap-x-5 sm:px-4 sm:py-3 md:bottom-4"
    >
      <span className="num w-9 shrink-0 text-[15px] text-muted-foreground sm:w-10">{me.rank}</span>
      <span className="flex min-w-0 flex-1 items-center gap-2.5">
        <PlayerAvatar
          size="sm"
          className="size-7"
          playerName={me.player_name}
          playerUuid={me.player_uuid}
          hasRobloxAvatar={me.has_roblox_avatar}
          discordId={me.discord_id}
          discordAvatar={me.discord_avatar}
          discordDiscriminator={me.discord_discriminator}
        />
        <span className="truncate text-[15px] font-semibold">{me.player_name}</span>
        <span className="label-caps shrink-0 bg-primary px-1.5 text-[12px] text-primary-foreground">You</span>
      </span>
      <span className="hidden text-sm text-muted-foreground sm:inline">
        {ahead ? (
          <>
            <span className="num text-foreground">{formatCount(ahead.combo_count - me.combo_count + 1)}</span> to pass #{ahead.rank}
          </>
        ) : (
          "You hold the record"
        )}
      </span>
      <span className="num text-base font-semibold">{formatCount(me.combo_count)}</span>
      <Button variant="outline" size="sm" onClick={onJump} aria-label="Jump to me" className="max-sm:size-8 max-sm:px-0">
        <LocateFixedIcon className="size-4" />
        <span className="max-sm:hidden">Jump to me</span>
      </Button>
    </aside>
  )
}
