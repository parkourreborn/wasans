import { HISTORY_START } from "@/lib/history-start"
import type { ThresholdMap } from "@/lib/trials"
import { tierForScore } from "@/lib/tiers"

// Shapes the profile reads, and what it works out from them.

export type ProfilePb = {
  trial_name: string
  time: number
  submission_uuid: string
  date: number
  rank?: number
  holders?: number
  video_status?: "processing" | "ready" | "failed" | null
}

export type ProfileComboPb = { category_slug: string; combo_count: number; submission_uuid: string; date: number }
export type ProfilePrize = { prize_uuid: string; title: string; awarded_at: number }

export type ProfilePlayer = {
  uuid: string
  player_name: string
  score: number
  rank: number
  position?: number
  permission: number
  date_joined: number
  // 1 for a player with no account, just a name: records imported from the
  // old WR Drive and nothing else.
  placeholder?: number
  discord_id?: string | null
  discord_avatar?: string | null
  discord_discriminator?: string | null
  has_roblox_avatar?: number | null
  pbs?: ProfilePb[]
  combo_pbs?: ProfileComboPb[]
  prizes?: ProfilePrize[]
}

export type ScoreEvent = {
  score: number
  reason: "pb" | "wr_gained" | "wr_affected" | "trial_lifecycle" | "trial_times_changed" | "manual_refresh" | "backfill"
  recorded_at: number
  trial_name: string | null
  submission_uuid: string | null
}

export type RankSnapshot = { rank: number; score: number; snapshot_date: string }

export type ProfileAnalytics = {
  score_history?: ScoreEvent[]
  rank_history?: RankSnapshot[]
  last_pb_at?: number | null
  peak_rank?: { rank: number; date: string } | null
}

// from_drive: the old WR Drive vouches for it (imported from there, or
// matched to a file there; see wr-import-service.ts).
export type HistoryEntry = {
  uuid: string
  trial_name: string
  player_uuid: string
  player_name: string
  time: number
  date: number
  from_drive?: number | boolean
}

export type Medal = "wr" | "platinum" | "bronze" | "none" | "unplayed"

export const MEDALS: Record<Medal, { label: string; fill: string; ring?: string; order: number }> = {
  wr: { label: "WR", fill: "var(--gold)", order: 0 },
  platinum: { label: "Platinum", fill: "var(--tier-platinum)", order: 1 },
  bronze: { label: "Bronze", fill: "var(--bronze)", order: 2 },
  none: { label: "No medal", fill: "#707070", order: 3 },
  unplayed: { label: "Not played", fill: "transparent", ring: "inset 0 0 0 1px #3a3a3a", order: 4 },
}

export function medalFor(thresholds: ThresholdMap, trial: string, time: number | null, holdsWr: boolean): Medal {
  if (time === null) return "unplayed"
  if (holdsWr) return "wr"
  const times = thresholds.get(trial)
  if (times && time <= times.platinum) return "platinum"
  if (times && time <= times.bronze) return "bronze"
  return "none"
}

export type RecordHeld = { trial: string; time: number; since: number; submission_uuid: string }
export type RecordLost = { trial: string; time: number; set: number; held: number; takenBy: string; takenByUuid: string }

// Walks every trial's chain of records: the player's entries that are still
// the record, and the ones somebody later beat. Records beaten before the
// profile's history starts are left out, unless the old WR Drive vouches
// for them: those always count. A run of the player's own records back to
// back is one hold, timed from the first of them.
export function recordsFor(history: readonly HistoryEntry[], playerUuid: string, currentWrUuids: ReadonlySet<string>) {
  const byTrial = new Map<string, HistoryEntry[]>()
  for (const entry of history) {
    const list = byTrial.get(entry.trial_name) ?? []
    list.push(entry)
    byTrial.set(entry.trial_name, list)
  }
  const held: RecordHeld[] = []
  const lost: RecordLost[] = []
  let selfBeaten = 0
  // Records from the old WR Drive that nothing came after (say, on a trial
  // with no records on the site since): not held, as they never count, but
  // records all the same.
  let unfollowed = 0
  for (const [trial, chain] of byTrial) {
    chain.forEach((entry, index) => {
      if (entry.player_uuid !== playerUuid) return
      const next = chain[index + 1]
      let start = index
      while (start > 0 && chain[start - 1].player_uuid === playerUuid) start -= 1
      const since = chain[start].date
      if (!next) {
        if (currentWrUuids.has(entry.uuid)) held.push({ trial, time: Number(entry.time), since, submission_uuid: entry.uuid })
        else if (entry.from_drive) unfollowed += 1
        return
      }
      if (next.date < HISTORY_START && !entry.from_drive) return
      // Beating your own record isn't losing it.
      if (next.player_uuid === playerUuid) {
        selfBeaten += 1
        return
      }
      lost.push({ trial, time: Number(entry.time), set: since, held: next.date - since, takenBy: next.player_name, takenByUuid: next.player_uuid })
    })
  }
  held.sort((a, b) => b.since - a.since)
  lost.sort((a, b) => b.set + b.held - (a.set + a.held))
  return { held, lost, allTime: held.length + lost.length + selfBeaten + unfollowed }
}

export type ActivityEvent = {
  kind: "pb" | "wr" | "lost" | "tier" | "affected" | "trial"
  at: number
  trial: string | null
  submission_uuid: string | null
  text: string
  delta: number | null
}

// The activity feed: PBs and records from the score history, records lost
// from the record chains, and tier changes where the score crossed a line.
export function activityFor(events: readonly ScoreEvent[], lost: readonly RecordLost[]): ActivityEvent[] {
  const feed: ActivityEvent[] = []
  let previous: number | null = null
  for (const event of events) {
    const score = Number(event.score)
    const delta = previous === null ? null : score - previous
    if (event.reason === "pb" && event.trial_name) {
      feed.push({ kind: "pb", at: event.recorded_at, trial: event.trial_name, submission_uuid: event.submission_uuid, text: "New PB on", delta })
    } else if (event.reason === "wr_gained" && event.trial_name) {
      feed.push({ kind: "wr", at: event.recorded_at, trial: event.trial_name, submission_uuid: event.submission_uuid, text: "Took the world record on", delta })
    } else if (event.reason === "wr_affected" && event.trial_name && delta !== null && Math.abs(delta) >= 0.001) {
      feed.push({ kind: "affected", at: event.recorded_at, trial: event.trial_name, submission_uuid: null, text: "A new world record changed the score on", delta })
    } else if (event.reason === "trial_times_changed" && event.trial_name && delta !== null && Math.abs(delta) >= 0.001) {
      feed.push({ kind: "trial", at: event.recorded_at, trial: event.trial_name, submission_uuid: null, text: "New platinum or bronze time on", delta })
    } else if (event.reason === "trial_lifecycle" && delta !== null && Math.abs(delta) >= 0.001) {
      feed.push({ kind: "trial", at: event.recorded_at, trial: event.trial_name, submission_uuid: null, text: event.trial_name ? "Trial list changed:" : "The trial list changed", delta })
    }
    if (previous !== null) {
      const before = tierForScore(previous)
      const after = tierForScore(score)
      if (after.min > before.min) {
        feed.push({ kind: "tier", at: event.recorded_at, trial: null, submission_uuid: null, text: `Reached ${after.name}`, delta: null })
      }
    }
    previous = score
  }
  // Like the rest of the feed, from the start of the profile's history:
  // records from the old WR Drive lost long before stay in Records.
  for (const record of lost) {
    if (record.set + record.held < HISTORY_START) continue
    feed.push({ kind: "lost", at: record.set + record.held, trial: record.trial, submission_uuid: null, text: `${record.takenBy} took the record on`, delta: null })
  }
  return feed.sort((a, b) => b.at - a.at)
}

export function median(values: number[]) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2)
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })

// "today", "yesterday", "3 days ago", then the date.
export function formatAgo(unixSeconds: number | null | undefined, now: number, formatDate: (value: number) => string) {
  if (!unixSeconds) return "—"
  const days = Math.floor((now - unixSeconds) / 86400)
  if (days < 1) return "today"
  if (days < 30) return relative.format(-days, "day")
  return formatDate(unixSeconds)
}
