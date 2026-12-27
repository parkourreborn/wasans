import "server-only"
import { scoreOnTrial } from "../calc-score"
import { thresholdMap, type TrialName, type TrialTimesRow } from "../trials"
import { getRoleForScore, getRoleIndex, syncDiscordMembersOnScoreChange } from "./notifications"
import { getCountedTrialCount, TRIAL_TIMES_SQL } from "@/lib/server/repositories/trial-repository"
import { validSubmissionSql } from "@/lib/server/trial-lifecycle"
import { refreshAllPbs } from "@/lib/server/pbs"
import { refreshWorldRecords } from "@/lib/server/wrs"
import { checkRankupPrizeCandidates, checkScoreReachedPrizeCandidates } from "@/lib/server/prize-candidate-checker"
import { recordScoreHistory, type ScoreHistoryReason } from "@/lib/server/analytics/score-history"

type BestSubmissionRow = {
  trial_name: TrialName
  time: number
}

type WorldRecordRow = {
  trial_name: TrialName
  time: number
}

type PlayerRow = {
  uuid: string
}

type DiscordUpdateMode = "none" | "changed" | "all"

// D1 caps a single query at 100 bound parameters, and the fallback
// submissions read below binds every uuid plus 3 timestamps, so larger
// player lists are refreshed in chunks of this size.
const MAX_PLAYERS_PER_REFRESH = 90

// Per-player exception to the batch's default historyReason/submission --
// used when one refreshPlayerScores call covers players whose score moved
// for different reasons (e.g. a WR change: the new record holder gets
// "wr_gained" with their own submission_uuid, everyone else gets the
// batch's default "wr_affected").
export type HistoryOverride = { reason: ScoreHistoryReason; submissionUuid?: string | null }

type RefreshPlayerScoreOptions = {
  discordUpdateMode?: DiscordUpdateMode
  historyReason?: ScoreHistoryReason
  historyTrialName?: string | null
  historySubmissionUuid?: string | null
  historyOverrides?: Map<string, HistoryOverride>
}

type PlayerScoreRow = {
  uuid: string
  score: number
  player_name: string
}

type BestSubmissionRowWithPlayer = BestSubmissionRow & {
  player_uuid: string
}

export async function refreshPlayerScores(
  db: D1Database,
  playerUuids: string[],
  options: RefreshPlayerScoreOptions = {}
) {
    const discordUpdateMode = options.discordUpdateMode ?? "changed"
  const historyReason = options.historyReason ?? "manual_refresh"
  const historyTrialName = options.historyTrialName ?? null
  const historySubmissionUuid = options.historySubmissionUuid ?? null
  const historyOverrides = options.historyOverrides

  const uniquePlayerUuids = [...new Set(playerUuids.filter(Boolean))]

  if (!uniquePlayerUuids.length) {
    return [] as Array<{ uuid: string; score: number; oldScore: number }>
  }

  if (uniquePlayerUuids.length > MAX_PLAYERS_PER_REFRESH) {
    const refreshedPlayers: Array<{ uuid: string; score: number; oldScore: number }> = []
    for (let i = 0; i < uniquePlayerUuids.length; i += MAX_PLAYERS_PER_REFRESH) {
      refreshedPlayers.push(...await refreshPlayerScores(db, uniquePlayerUuids.slice(i, i + MAX_PLAYERS_PER_REFRESH), options))
    }
    return refreshedPlayers
  }

  const now = Math.floor(Date.now() / 1000)
  const placeholders = uniquePlayerUuids.map(() => "?").join(",")
  const fallbackValidSql = validSubmissionSql("submissions", "t")
  // The 5 raw reads below are independent of each other, so they go in one
  // D1 batch round trip; trialCount goes through trial-repository's own
  // query, so it's fired concurrently alongside the batch instead.
  const [[wrResult, pbsResult, fallbackResult, currentScoresResult, timesResult], trialCount] = await Promise.all([
    db.batch([
      db.prepare(`SELECT trial_name, time FROM wrs`),
      db.prepare(`SELECT player_uuid, trial_name, time FROM pbs WHERE player_uuid IN (${placeholders})`).bind(...uniquePlayerUuids),
      db.prepare(
        `SELECT submissions.player_uuid AS player_uuid, submissions.trial_name AS trial_name, MIN(submissions.time) as time
         FROM submissions
         JOIN trials AS t ON t.name = submissions.trial_name
         WHERE submissions.player_uuid IN (${placeholders})
           AND submissions.state = 'approved'
           AND ${fallbackValidSql}
         GROUP BY submissions.player_uuid, submissions.trial_name`
      ).bind(...uniquePlayerUuids, now, now, now),
      db.prepare(`SELECT uuid, score, player_name FROM players WHERE uuid IN (${placeholders})`).bind(...uniquePlayerUuids),
      db.prepare(TRIAL_TIMES_SQL),
    ]),
    getCountedTrialCount(db, now),
  ])

  const wrRows = (wrResult.results || []) as WorldRecordRow[]
  const pbsRows = (pbsResult.results || []) as BestSubmissionRowWithPlayer[]
  const fallbackRows = (fallbackResult.results || []) as BestSubmissionRowWithPlayer[]
  const currentScoresRows = (currentScoresResult.results || []) as PlayerScoreRow[]

  const wrs = new Map(wrRows.map((row) => [row.trial_name, Number(row.time)]))
  const thresholds = thresholdMap((timesResult.results || []) as TrialTimesRow[])
  const pbsByPlayer = new Map<string, BestSubmissionRow[]>()
  const fallbackByPlayer = new Map<string, BestSubmissionRow[]>()
  const currentScoresByPlayer = new Map(currentScoresRows.map((row) => [row.uuid, Number(row.score)]))
  const playerNamesByUuid = new Map(currentScoresRows.map((row) => [row.uuid, row.player_name]))

  for (const row of pbsRows || []) {
    const existing = pbsByPlayer.get(row.player_uuid) ?? []
    existing.push({ trial_name: row.trial_name, time: Number(row.time) })
    pbsByPlayer.set(row.player_uuid, existing)
  }

  for (const row of fallbackRows || []) {
    const existing = fallbackByPlayer.get(row.player_uuid) ?? []
    existing.push({ trial_name: row.trial_name, time: Number(row.time) })
    fallbackByPlayer.set(row.player_uuid, existing)
  }

  const updates = [] as Array<ReturnType<D1Database["prepare"]>>
  const refreshedPlayers: Array<{ uuid: string; score: number; oldScore: number }> = []
  const discordUpdates: Array<{ playerUuid: string; oldScore: number }> = []
  const scoreChanges: Array<{ playerUuid: string; playerName: string; oldScore: number; newScore: number }> = []

  for (const playerUuid of uniquePlayerUuids) {
    const bestRows = pbsByPlayer.get(playerUuid) ?? fallbackByPlayer.get(playerUuid) ?? []
    let total = 0

    if (trialCount > 0) {
      for (const best of bestRows) {
        const wr = wrs.get(best.trial_name)
        const time = Number(best.time)

        if (!wr || !Number.isFinite(wr) || !Number.isFinite(time) || time <= 0) {
          continue
        }

        total += scoreOnTrial(thresholds, best.trial_name, wr, time) ?? 0
      }
    }

    const oldScore = currentScoresByPlayer.get(playerUuid) ?? 0
    const score = Number((total / Math.max(trialCount, 1)).toFixed(3))
    updates.push(db.prepare(`UPDATE players SET score = ? WHERE uuid = ?`).bind(score, playerUuid))
    refreshedPlayers.push({ uuid: playerUuid, score, oldScore })
    if (score !== oldScore) {
      scoreChanges.push({
        playerUuid,
        playerName: playerNamesByUuid.get(playerUuid) ?? "",
        oldScore,
        newScore: score,
      })
    }

    if (trialCount === 0) {
      currentScoresByPlayer.set(playerUuid, 0)
    }

    if (discordUpdateMode === "all" || (discordUpdateMode === "changed" && oldScore !== score)) {
      discordUpdates.push({ playerUuid, oldScore })
    }
  }

  if (updates.length > 0) {
    await db.batch(updates)
  }

  if (scoreChanges.length > 0) {
    await recordScoreHistory(
      db,
      scoreChanges.map(({ playerUuid, newScore }) => {
        const override = historyOverrides?.get(playerUuid)
        return {
          playerUuid,
          score: newScore,
          reason: override?.reason ?? historyReason,
          trialName: historyTrialName,
          submissionUuid: override?.submissionUuid ?? historySubmissionUuid,
        }
      }),
      historyReason
    )
  }

  // Runs for every score change this function makes, regardless of
  // discordUpdateMode -- unlike syncDiscordMembersOnScoreChange below (which
  // only runs when Discord sync isn't explicitly opted out of), prize
  // detection must never depend on that unrelated toggle.
  if (scoreChanges.length > 0) {
    await Promise.all(
      scoreChanges.map(async ({ playerUuid, playerName, oldScore, newScore }) => {
        await checkScoreReachedPrizeCandidates(db, { playerUuid, playerName, oldScore, newScore })

        const oldRoleId = getRoleForScore(oldScore)
        const newRoleId = getRoleForScore(newScore)
        const isPromotion = Boolean(
          oldRoleId && newRoleId && oldRoleId !== newRoleId && getRoleIndex(newRoleId) > getRoleIndex(oldRoleId)
        )
        await checkRankupPrizeCandidates(db, { playerUuid, playerName, isPromotion, newRoleId })
      })
    )
  }

  if (discordUpdates.length > 0) {
    await syncDiscordMembersOnScoreChange(discordUpdates)
  }

  return refreshedPlayers
}

export async function refreshPlayerScore(
  db: D1Database,
  playerUuid: string,
  options: RefreshPlayerScoreOptions = {}
) {
  const refreshedPlayers = await refreshPlayerScores(db, [playerUuid], options)
  const refreshedPlayer = refreshedPlayers[0]

  return refreshedPlayer?.score ?? 0
}

// Rebuilds records, PBs and then every player's score, in that order since
// scores are read from the other two. Covers every player, not just those
// with a PB left: someone whose only run on a trial stopped counting has no
// PB there any more, but still has to lose its points. Discord is synced once
// at the end, so the bot gets the whole run as /v3/batch calls instead of one
// call per refresh chunk.
export async function rebuildAllScores(
  db: D1Database,
  options: { discordUpdateMode: Exclude<DiscordUpdateMode, "none">; historyReason?: ScoreHistoryReason }
) {
  await refreshWorldRecords(db)
  await refreshAllPbs(db)

  const { results } = await db.prepare(`SELECT uuid FROM players`).all<PlayerRow>()
  const refreshedPlayers = await refreshPlayerScores(db, (results || []).map((player) => player.uuid), {
    discordUpdateMode: "none",
    historyReason: options.historyReason,
  })

  await syncDiscordMembersOnScoreChange(
    refreshedPlayers
      .filter(({ score, oldScore }) => options.discordUpdateMode === "all" || score !== oldScore)
      .map(({ uuid, oldScore }) => ({ playerUuid: uuid, oldScore }))
  )
}

// Refreshes scores only for players who actually have a current PB on this
// trial — the complete set affected by a WR change on it — in one batched
// refreshPlayerScores call, instead of recomputing every player on the site
// (rebuildAllScores) or looping one-refresh-per-player.
export async function refreshScoresForTrial(
  db: D1Database,
  trialName: string,
  options: RefreshPlayerScoreOptions = {}
) {
  const { results } = await db.prepare(
    `SELECT DISTINCT player_uuid
     FROM pbs
     WHERE trial_name = ?`
  )
    .bind(trialName)
    .all<{ player_uuid: string }>()

  const playerUuids = (results || []).map((row) => row.player_uuid)
  if (!playerUuids.length) {
    return
  }

  // Every caller already knows which trial triggered this batch -- default
  // historyTrialName to it so call sites don't have to repeat themselves.
  await refreshPlayerScores(db, playerUuids, { ...options, historyTrialName: options.historyTrialName ?? trialName })
}
