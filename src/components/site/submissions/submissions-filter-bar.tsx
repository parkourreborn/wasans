"use client"

import { useCallback, useMemo, useState } from "react"
import Link from "next/link"
import { SearchIcon, SlidersHorizontalIcon, TriangleAlertIcon, XIcon } from "lucide-react"
import { apiV2 } from "@/lib/api"
import { cn } from "@/lib/utils"
import { formatCount } from "@/lib/format"
import { useApi } from "@/hooks/use-api"
import { useAuthSession } from "@/components/custom/use-auth-session"
import { PlayerPicker, type PickedPlayer } from "@/components/site/player-picker"
import { TrialCombobox } from "@/components/site/trial-combobox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  useDebouncedQuery,
  type SortOrder,
  type StateFilter,
  type SubmissionFilters,
} from "@/components/site/submissions/use-submission-filters"

type PlayerDetailResponse = { data?: { player?: PickedPlayer | null } }

const states: Array<{ value: StateFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "denied", label: "Denied" },
]

export type ScopeOption = { value: string; label: string }

export function SubmissionsFilterBar({
  kind,
  filters,
  update,
  activeCount,
  clearHref,
  scopeOptions,
  total,
  loading,
}: {
  kind: "trials" | "combos"
  filters: SubmissionFilters
  update: (patch: Partial<SubmissionFilters>) => void
  activeCount: number
  clearHref: string
  scopeOptions: ScopeOption[]
  total: number
  loading: boolean
}) {
  const { user } = useAuthSession()
  // Phones show the search box and a Filters button; the rest opens below.
  const [openOnPhone, setOpenOnPhone] = useState(false)
  const phoneHidden = openOnPhone ? "" : "max-sm:hidden"
  const moreCount = activeCount - (filters.q.trim() ? 1 : 0)
  const commitQuery = useCallback((value: string) => update({ q: value }), [update])
  const [draft, setDraft] = useDebouncedQuery(filters.q, commitQuery)

  // The player in ?player_uuid= is only an id; look up who it is so the
  // picker can show a name and avatar.
  const playerDetail = useApi<PlayerDetailResponse>(
    filters.player ? apiV2(`/players/${encodeURIComponent(filters.player)}`) : null
  )
  const pickedPlayer = useMemo<PickedPlayer | null>(() => {
    if (!filters.player) return null
    const found = playerDetail.data?.data?.player
    if (found && found.uuid === filters.player) return found
    if (user && user.uuid === filters.player) return user
    return { uuid: filters.player, player_name: playerDetail.error ? "Unknown player" : "Loading…", score: 0 }
  }, [filters.player, playerDetail.data, playerDetail.error, user])

  const me: PickedPlayer | null = user
    ? {
        uuid: user.uuid,
        player_name: user.player_name,
        score: Number(user.score),
        discord_id: user.discord_id,
        discord_avatar: user.discord_avatar,
        discord_discriminator: user.discord_discriminator,
        has_roblox_avatar: user.has_roblox_avatar,
      }
    : null

  const trialNames = useMemo(() => scopeOptions.map((option) => option.value), [scopeOptions])
  const searchLabel = kind === "trials" ? "Search by trial or player" : "Search by player"

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_13rem_17rem]">
        <div className="flex min-w-0 gap-2 sm:col-span-2 lg:col-span-1">
        <label className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-line-strong bg-surface px-3 text-subtle-foreground transition-colors focus-within:border-primary">
          <SearchIcon className="size-4 shrink-0" aria-hidden />
          <input
            type="search"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={searchLabel}
            aria-label={searchLabel}
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-subtle-foreground [&::-webkit-search-cancel-button]:hidden"
          />
          {draft ? (
            <button
              type="button"
              onClick={() => {
                setDraft("")
                update({ q: "" })
              }}
              className="-mr-1 flex size-7 cursor-pointer items-center justify-center rounded-md hover:bg-surface-3 hover:text-foreground"
              aria-label="Clear search"
            >
              <XIcon className="size-4" />
            </button>
          ) : null}
        </label>
          <button
            type="button"
            onClick={() => setOpenOnPhone((open) => !open)}
            aria-expanded={openOnPhone}
            className={cn(
              "label-caps flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-lg border px-3 text-[14px] transition-colors sm:hidden",
              openOnPhone ? "border-foreground text-foreground" : "border-line-strong bg-surface text-muted-foreground"
            )}
          >
            <SlidersHorizontalIcon className="size-4" aria-hidden />
            Filters
            {moreCount > 0 ? <span className="num rounded-sm bg-primary px-1.5 text-[12px] text-primary-foreground">{moreCount}</span> : null}
          </button>
        </div>

        {kind === "trials" ? (
          <div className={phoneHidden}>
          <TrialCombobox
            trials={trialNames}
            value={filters.scope}
            onValueChange={(value) => update({ scope: value })}
            anyLabel="All trials"
            placeholder="All trials"
            aria-label="Trial"
            className="bg-surface"
          />
          </div>
        ) : (
          <Select value={filters.scope || "__all"} onValueChange={(value) => update({ scope: value === "__all" ? "" : value })}>
            <SelectTrigger aria-label="Category" className={cn(phoneHidden, "h-10 w-full bg-surface text-[15px] data-[size=default]:h-10")}>
              <SelectValue placeholder="All categories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all">All categories</SelectItem>
              {scopeOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <PlayerPicker
          value={pickedPlayer}
          onChange={(player) => update({ player: player?.uuid ?? "" })}
          placeholder="Any player"
          label="Player"
          me={me}
          clearable
          className={cn("w-full", phoneHidden)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2", phoneHidden)}>
        <div role="radiogroup" aria-label="Status" className="flex h-10 items-center rounded-lg border border-line-strong bg-surface p-1">
          {states.map((state) => {
            const active = filters.state === state.value
            return (
              <button
                key={state.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => update({ state: state.value })}
                className={cn(
                  "label-caps h-full cursor-pointer rounded-md px-3 text-[14px] transition-colors",
                  active ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {state.label}
              </button>
            )
          })}
        </div>

        {kind === "trials" ? (
          <button
            type="button"
            aria-pressed={filters.failed}
            onClick={() => update({ failed: !filters.failed })}
            className={cn(
              "label-caps flex h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-[14px] transition-colors",
              filters.failed
                ? "border-destructive/50 bg-destructive/10 text-destructive"
                : "border-line-strong bg-surface text-muted-foreground hover:border-[#5a5a5a] hover:text-foreground"
            )}
          >
            <TriangleAlertIcon className="size-4" aria-hidden />
            Failed videos
          </button>
        ) : null}

        <Select value={filters.sort} onValueChange={(value) => update({ sort: value as SortOrder })}>
          <SelectTrigger aria-label="Sort" className="h-10 w-36 bg-surface text-[15px] data-[size=default]:h-10">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="newest">Newest first</SelectItem>
            <SelectItem value="oldest">Oldest first</SelectItem>
          </SelectContent>
        </Select>

        </div>

        <div className="ml-auto flex items-center gap-3">
          {activeCount > 0 ? (
            <Link href={clearHref} scroll={false} className="text-sm text-muted-foreground underline decoration-line-strong underline-offset-4 hover:text-foreground">
              Clear filters
            </Link>
          ) : null}
          <p className="label-caps text-[15px] text-subtle-foreground" aria-live="polite">
            {loading ? " " : `${formatCount(total)} ${total === 1 ? "submission" : "submissions"}`}
          </p>
        </div>
      </div>
    </div>
  )
}
