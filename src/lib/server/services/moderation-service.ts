import "server-only"
import { scoreOnTrial } from "@/lib/calc-score"
import type { ThresholdMap, TrialName } from "@/lib/trials"
import { runOriginalKeys } from "@/lib/wr-archive"
import type { AuthUser } from "@/lib/server/auth"
import { canDeleteTrialSubmission, canModerate, PERMISSION_JUNIOR_MODERATOR } from "@/lib/server/auth"
import { isBotApiRequest } from "@/lib/server/bot-auth"
import { insertAuditLog } from "@/lib/server/audit"
import type { AuditAction } from "@/lib/server/audit"
import { refreshPlayerScore, refreshScoresForTrial, type HistoryOverride } from "@/lib/server/player-scores"
import { refreshPlayerPbs } from "@/lib/server/pbs"
import { listCurrentVersionWrs, refreshWorldRecords, wouldBeAnnouncedWr, type CurrentVersionWrRow } from "@/lib/server/wrs"
import { checkTrialWrPrizeCandidates } from "@/lib/server/prize-candidate-checker"
import { getCountedTrialCount, getTrialThresholds } from "@/lib/server/repositories/trial-repository"
import { averageScoreChangeForWrChange, RANKED_PLAYER_MIN_SCORE } from "@/lib/server/average-score-change"
import {
  deleteBotThread,
  getRankLabel,
  postApprovedRun,
  reportMissingApprovedThread,
  sendDiscordDm,
  updateSubmissionThreadContent,
} from "@/lib/server/notifications"
import {
  deleteSubmissionCascade,
  getPlayerScoreAndPbContext,
  getSubmissionBase,
  getSubmissionDeleteContext,
  getSubmissionWithScore,
  setSubmissionThreadId,
  updateSubmissionByUuid,
} from "@/lib/server/repositories/submission-repository"
import {
  shouldNotifyModeratorOfChange,
  shouldUpdateSubmissionThread,
} from "@/lib/server/ux-rules"
import {
  normalizeModeratorNote,
  normalizeState,
} from "@/lib/server/moderation-normalization"

type ScorePbRow = {
  trial_name: TrialName
  time: number
}

type PreviousWrRow = {
  trial_name: TrialName
  submission_uuid: string
  player_uuid: string
  player_name: string
  time: number
  date: number
  previous_thread_id: string | null
}

type ModeratorLookupResult = {
  user: AuthUser | null
  error: string | null
  debugInfo: string
}

function scoreFromPbs(
  pbs: ScorePbRow[],
  wrs: Map<TrialName, number>,
  trialCount: number,
  thresholds: ThresholdMap,
  wrTrial?: TrialName
) {
  if (trialCount <= 0) {
    return 0
  }

  let total = 0

  for (const pb of pbs) {
    const trial = pb.trial_name
    const time = Number(pb.time)

    if (!Number.isFinite(time) || time <= 0) {
      continue
    }

    if (wrTrial && trial === wrTrial) {
      total += 1
      continue
    }

    const wr = wrs.get(trial)

    if (!wr || !Number.isFinite(wr)) {
      continue
    }

    total += scoreOnTrial(thresholds, trial, wr, time) ?? 0
  }

  return Number((total / Math.max(trialCount, 1)).toFixed(3))
}

function withSubmittedPb(pbs: ScorePbRow[], trialName: string, time: number) {
  const rowsByTrial = new Map<TrialName, ScorePbRow>()

  for (const pb of pbs) {
    rowsByTrial.set(pb.trial_name, { trial_name: pb.trial_name, time: Number(pb.time) })
  }

  const trial = trialName as TrialName
  rowsByTrial.set(trial, { trial_name: trial, time })

  return [...rowsByTrial.values()]
}

function normalizeDiscordId(value: unknown) {
  if (typeof value !== "string") {
    return null
  }

  const discordId = value.trim()
  return discordId.length > 0 ? discordId : null
}

export async function resolveModeratorUser(
  request: Request,
  env: CloudflareEnv,
  sessionUser: AuthUser | null,
  discordId: unknown,
  requestId: string = "unknown"
): Promise<ModeratorLookupResult> {
  const resolvedDiscordId = normalizeDiscordId(discordId)

  // If session user is already a moderator, return them
  if (canModerate(sessionUser)) {
    console.log(`[${requestId}] Moderator verified via session user: ${sessionUser?.uuid}`)
    return {
      user: sessionUser,
      error: null,
      debugInfo: "Session user has moderator permissions"
    }
  }

  // Check if this is a valid bot API request
  if (!isBotApiRequest(request, env)) {
    console.log(`[${requestId}] Not a bot API request and session user cannot moderate`)
    // Must be a denial, not `{ user: sessionUser, error: null }`. Callers
    // gate on `error || !user`, so handing back a signed-in member with no
    // error read as "authorized" and let any logged-in player run moderator
    // actions.
    return {
      user: null,
      error: "Moderator permission is required",
      debugInfo: "Not a bot API request"
    }
  }

  console.log(`[${requestId}] Bot API request detected`)

  // For bot API requests, Discord ID is required
  if (!resolvedDiscordId) {
    const error = "No Discord ID provided for bot API request"
    console.error(`[${requestId}] ${error}`)
    return {
      user: null,
      error,
      debugInfo: "Discord ID is required for bot API requests"
    }
  }

  console.log(`[${requestId}] Resolving Discord ID: ${resolvedDiscordId}`)

  // Look up the Discord account
  const account = await env.wasans.prepare(
    `SELECT player_uuid
     FROM oauth_accounts
     WHERE provider = 'discord' AND provider_account_id = ?
     ORDER BY updated_at DESC
     LIMIT 1`
  )
    .bind(resolvedDiscordId)
    .first<{ player_uuid: string }>()

  if (!account?.player_uuid) {
    const error = `Discord ID ${resolvedDiscordId} is not linked to any account`
    console.error(`[${requestId}] ${error}`)
    return {
      user: null,
      error,
      debugInfo: "OAuth account not found"
    }
  }

  console.log(`[${requestId}] Found player UUID: ${account.player_uuid}`)

  // Fetch moderator details
  const moderator = await env.wasans.prepare(
    `SELECT players.uuid,
            COALESCE(oauth_accounts.provider_account_id, players.player_id) AS player_id,
            players.player_name,
            players.score,
            players.permission,
            COALESCE(players.account_status, 'active') AS account_status
     FROM players
     LEFT JOIN oauth_accounts
       ON oauth_accounts.player_uuid = players.uuid
       AND oauth_accounts.provider = 'discord'
     WHERE players.uuid = ?
     ORDER BY oauth_accounts.updated_at DESC
     LIMIT 1`
  )
    .bind(account.player_uuid)
    .first<AuthUser & { account_status: string }>()

  if (!moderator) {
    const error = `Player account for Discord ID ${resolvedDiscordId} not found`
    console.error(`[${requestId}] ${error}`)
    return {
      user: null,
      error,
      debugInfo: "Player record not found"
    }
  }

  console.log(`[${requestId}] Found player: ${moderator.player_name} (uuid: ${moderator.uuid}, permission: ${moderator.permission}, status: ${moderator.account_status})`)

  // Check account status
  if (moderator.account_status !== "active") {
    const error = `Account is deactivated (status: ${moderator.account_status})`
    console.error(`[${requestId}] ${error}`)
    return {
      user: null,
      error,
      debugInfo: `Account status is '${moderator.account_status}', not 'active'`
    }
  }

  // Check permission level. Trial moderation requires a general moderator
  // (or owner) — combo-only moderators do not pass canModerate.
  if (!canModerate(moderator)) {
    const error = `User does not have moderator permissions (permission level: ${moderator.permission}, required: >= ${PERMISSION_JUNIOR_MODERATOR})`
    console.error(`[${requestId}] ${error}`)
    return {
      user: null,
      error,
      debugInfo: `Permission level is ${moderator.permission}, need >= ${PERMISSION_JUNIOR_MODERATOR}`
    }
  }

  console.log(`[${requestId}] Moderator verified: ${moderator.player_name}`)
  return {
    user: moderator,
    error: null,
    debugInfo: "Moderator verified successfully"
  }
}

// Pulls the numbers the average-score-change line needs out of D1 and hands
// them to averageScoreChangeForWrChange. Only ranked players — those above
// the platinum cut-off — make it into the PB list; the helper then narrows
// that down again to the ones whose score the new WR actually moved.
async function calculateAverageScoreChangeForWrChange(
  db: D1Database,
  trialName: string,
  oldWr: number | null,
  newWr: number
) {
  const now = Math.floor(Date.now() / 1000)

  const [trialCount, allThresholds, pbResult] = await Promise.all([
    getCountedTrialCount(db, now),
    getTrialThresholds(db),
    db.prepare(
      `SELECT pbs.time AS time
       FROM pbs
       JOIN players ON players.uuid = pbs.player_uuid
       WHERE pbs.trial_name = ?
         AND players.score > ?`
    )
      .bind(trialName, RANKED_PLAYER_MIN_SCORE)
      .all<{ time: number }>(),
  ])

  const thresholds = allThresholds.get(trialName)
  if (!thresholds) return 0

  return averageScoreChangeForWrChange({
    thresholds,
    oldWr,
    newWr,
    trialCount,
    rankedPbTimes: (pbResult.results || []).map((row) => Number(row.time)),
  })
}

// Thrown before anything is changed when a moderation would make a WR and
// the request didn't say whether to ping the WR role (wr_ping).
export class WrPingChoiceRequiredError extends Error {
  constructor() {
    super("This run would be the world record. Choose whether to send a WR ping.")
  }
}

export async function patchSubmission(
  context: { env: CloudflareEnv; ctx: ExecutionContext; uuid: string; user: AuthUser }
  ,
  payload: {
    state?: unknown
    moderator_note?: unknown
    time?: unknown
    wr_ping?: unknown
  } | null
) {
  const { env, ctx, uuid, user } = context

  // Never rely on the route having gated this: approving a run, rewriting a
  // time, or editing a moderator note are moderator-only actions, and this
  // is the single function all of them funnel through.
  if (!canModerate(user)) {
    throw new Error("Moderator permission is required")
  }

  const state = normalizeState(payload?.state)
  const moderatorNote = normalizeModeratorNote(payload?.moderator_note)
  const rawTime = payload?.time
  const time = typeof rawTime === "string" && /^[0-9]+(\.[0-9]{1,3})?$/.test(rawTime.trim())
    ? Number(rawTime.trim())
    : typeof rawTime === "number" && Number.isFinite(rawTime)
    ? rawTime
    : null

  if (!state && time === null && moderatorNote === null) {
    throw new Error("State, time, or moderator note must be provided")
  }

  if (time !== null && time <= 0) {
    throw new Error("Time must be a positive number")
  }

  const submission = await getSubmissionBase(env.wasans, uuid)
  if (!submission) {
    throw new Error("Submission was not found")
  }

  const previousState = normalizeState(submission.state) || submission.state

  // A run can't be approved on a video nobody has been able to watch yet.
  if (state === "approved" && previousState !== "approved" && submission.video_status && submission.video_status !== "ready") {
    throw new Error(
      submission.video_status === "processing"
        ? "This submission's video is still processing"
        : "This submission's video failed to process, so it can't be approved"
    )
  }

  // A run becoming the WR (approving it, or a time edit that makes an
  // approved non-WR run the WR) is announced in Discord, and the moderator
  // decides whether that pings the WR role. Correcting the current WR's
  // time, notes and denials announce nothing.
  const wrPing = typeof payload?.wr_ping === "boolean" ? payload.wr_ping : null
  const canMakeWr = (state ?? previousState) === "approved" && (
    previousState !== "approved"
    || (time !== null && time !== submission.time && !(await wouldBeAnnouncedWr(env.wasans, uuid, Number(submission.time))))
  )
  if (canMakeWr && wrPing === null && await wouldBeAnnouncedWr(env.wasans, uuid, time ?? Number(submission.time))) {
    throw new WrPingChoiceRequiredError()
  }
  const sendWrPing = canMakeWr && wrPing === true

  const updates: Array<{ field: "state" | "moderator_note" | "time" | "moderator_username" | "reviewed_at"; value: string | number | null }> = []

  if (state) {
    updates.push({ field: "state", value: state })
  }

  // The original is deleted 7 days after this, unless the run is ever a WR
  // (see wr-archive-service.ts). Back to pending, the clock stops.
  if (state && state !== previousState) {
    updates.push({ field: "reviewed_at", value: state === "pending" ? null : Math.floor(Date.now() / 1000) })
  }

  if (moderatorNote !== null) {
    updates.push({ field: "moderator_note", value: moderatorNote })
  }

  if (time !== null) {
    updates.push({ field: "time", value: time })
  }

  if (updates.length > 0) {
    updates.push({ field: "moderator_username", value: user.player_name })
  }

  await updateSubmissionByUuid(env.wasans, uuid, updates)

  const auditDetails: Record<string, unknown> = { trial_name: submission.trial_name }
  let auditAction: AuditAction = "submission_updated"

  if (state && state !== previousState) {
    auditDetails.old_state = previousState
    auditDetails.new_state = state
    if (state === "approved") {
      auditAction = "submission_approved"
    } else if (state === "denied") {
      auditAction = "submission_denied"
    }
  }

  if (moderatorNote !== null) {
    auditDetails.moderator_note = moderatorNote
  }

  if (time !== null && time !== submission.time) {
    auditDetails.old_time = submission.time
    auditDetails.new_time = time
  }

  await insertAuditLog(env.wasans, auditAction, "submission", uuid, {
    actor: user,
    details: auditDetails,
  })

  const { player: oldPlayer, pb: oldPb } = await getPlayerScoreAndPbContext(env.wasans, submission.player_uuid, submission.trial_name)

  const newModeratorNote = moderatorNote !== null ? moderatorNote : submission.moderator_note
  const noteChanged = submission.moderator_note !== newModeratorNote
  const stateChanged = state !== null && state !== previousState
  const timeChanged = time !== null && time !== submission.time

  ctx.waitUntil((async () => {
    try {
      const db = env.wasans

      // previousWr + oldPb (and, when relevant, previousPb) are independent
      // reads keyed off values already known here, so they're sent as one D1
      // batch round trip instead of separate awaits; trialCount goes through
      // trial-repository's own query/constants, so it's fired concurrently
      // alongside the batch rather than folded into it.
      const wrAndPbStatements = [
        db.prepare(
          `SELECT w.trial_name, w.submission_uuid, w.player_uuid, w.player_name, w.time, w.date, s.thread_id AS previous_thread_id
          FROM wrs w
          LEFT JOIN submissions s ON s.uuid = w.submission_uuid`
        ),
        db.prepare(`SELECT trial_name, time FROM pbs WHERE player_uuid = ?`).bind(submission.player_uuid),
      ]

      if (previousState === "approved") {
        wrAndPbStatements.push(
          db.prepare(
            `SELECT time FROM submissions
             WHERE player_uuid = ?
               AND trial_name = ?
               AND state = 'approved'
               AND imported = 0
               AND uuid != ?
             ORDER BY time ASC, date ASC, uuid ASC
             LIMIT 1`
          ).bind(submission.player_uuid, submission.trial_name, submission.uuid)
        )
      }

      const [[previousWrResult, oldPbResult, previousPbResult], trialCount, thresholds] = await Promise.all([
        db.batch(wrAndPbStatements),
        getCountedTrialCount(db, Math.floor(Date.now() / 1000)),
        getTrialThresholds(db),
      ])

      const previousWrRows = (previousWrResult.results || []) as PreviousWrRow[]
      const oldPbRows = (oldPbResult.results || []) as ScorePbRow[]
      const previousWrRow = previousWrRows.find((row) => row.trial_name === submission.trial_name) ?? null
      const beforeWrTimes = new Map<TrialName, number>(previousWrRows.map((row) => [row.trial_name, Number(row.time)] as const))
      const beforeScore = scoreFromPbs(oldPbRows, beforeWrTimes, trialCount, thresholds)

      const previousPbRow = (previousPbResult?.results?.[0] as { time: number } | undefined) ?? null

      const newState = state ?? previousState
      const wasApproved = previousState === "approved"
      const isApproved = newState === "approved"
      const scoreRecalculationNeeded = (stateChanged || timeChanged) && (wasApproved || isApproved)

      await refreshWorldRecords(db, submission.trial_name, user)

      const wrRow = await db.prepare(
        `SELECT w.submission_uuid, w.player_uuid, w.player_name, w.trial_name, w.time, w.date, s.thread_id AS previous_thread_id
         FROM wrs w
         LEFT JOIN submissions s ON s.uuid = w.submission_uuid
         WHERE w.trial_name = ?`
      )
        .bind(submission.trial_name)
        .first<PreviousWrRow | null>()

      const wasWr = previousWrRow?.submission_uuid === submission.uuid
      const isCurrentWr = wrRow?.submission_uuid === submission.uuid
      const shouldRefreshEveryone = scoreRecalculationNeeded && (wasWr || isCurrentWr)

      const updatedSubmission = await getSubmissionWithScore(db, uuid)
      if (!updatedSubmission) {
        return
      }

      const submissionIsWr = wrRow?.submission_uuid === uuid

      // While a changed trial is in its grace period the official WR can
      // still be an old-version time. The fastest run on the new version is
      // announced as a WR anyway, against the new-version WR it beat, and
      // quietly becomes the official WR once the grace period ends.
      let versionWr: { row: CurrentVersionWrRow; replaced: CurrentVersionWrRow | null } | null = null
      if (!submissionIsWr && isApproved) {
        const [fastest, replaced] = await listCurrentVersionWrs(db, submission.trial_name)
        if (fastest?.submission_uuid === uuid) {
          versionWr = { row: fastest, replaced: replaced ?? null }
        }
      }
      const announceAsWr = submissionIsWr || versionWr !== null
      const wrHolder = submissionIsWr ? wrRow : versionWr?.row

      if (announceAsWr && wrHolder) {
        await checkTrialWrPrizeCandidates(db, {
          trialName: submission.trial_name,
          playerUuid: wrHolder.player_uuid,
          playerName: wrHolder.player_name,
          submissionUuid: uuid,
          time: Number(wrHolder.time),
        })
      }

      const afterWrTimes = new Map(beforeWrTimes)
      if (wrRow) {
        afterWrTimes.set(wrRow.trial_name, Number(wrRow.time))
      }

      const oldPlayerScore = oldPlayer?.score !== undefined ? Number(oldPlayer.score) : undefined
      const updatedTime = Number(updatedSubmission.time)
      const playerScoreBefore = scoreRecalculationNeeded ? beforeScore : oldPlayerScore
      const newPlayerScore = scoreRecalculationNeeded && isApproved
        ? scoreFromPbs(
            withSubmittedPb(oldPbRows, updatedSubmission.trial_name, updatedTime),
            afterWrTimes,
            trialCount,
            thresholds,
            submissionIsWr ? (updatedSubmission.trial_name as TrialName) : undefined
          )
        : Number(updatedSubmission.player_score)
      const finalModeratorNote = newModeratorNote ?? submission.moderator_note
      const scoreChanged = typeof playerScoreBefore === "number" && newPlayerScore !== playerScoreBefore
      const oldRankName = typeof playerScoreBefore === "number" ? getRankLabel(playerScoreBefore) : null
      const newRankName = getRankLabel(newPlayerScore)
      const rankChanged = oldRankName !== null && newRankName !== null && oldRankName !== newRankName

      const notificationPlayerId = oldPlayer?.discord_id ?? null

      if (shouldNotifyModeratorOfChange({
        oldPlayerId: notificationPlayerId,
        stateChanged,
        noteChanged,
        scoreChanged,
        rankChanged,
      })) {
        let content = `Your submission https://wasans.tully.sh/submissions/${uuid} has been moderated by ${user.player_name}`

        if (stateChanged) {
          content += `\n\nState\n${previousState} -> ${newState}`
        }

        if (noteChanged) {
          const oldNote = submission.moderator_note ?? "N/A"
          const updatedNote = finalModeratorNote ?? "N/A"
          content += `\n\nModerator note\n${oldNote} -> ${updatedNote}`
        }

        if (scoreChanged) {
          content += `\n\nScore\n*${playerScoreBefore?.toFixed(3)}* -> *${newPlayerScore.toFixed(3)}*`
        }

        if (rankChanged) {
          const rankDirection = newPlayerScore > (playerScoreBefore ?? 0) ? "ranked up" : "ranked down"
          content += `\n\nRank\n${oldRankName} -> ${newRankName} (${rankDirection})`
        }

        if (notificationPlayerId) {
          await sendDiscordDm(notificationPlayerId, content).catch((error) => {
            console.error("Failed to send submission moderation DM:", error)
          })
        }
      }

      const hasExistingThread = Boolean(submission.thread_id)
      const shouldUpdateThread = shouldUpdateSubmissionThread({
        hasExistingThread,
        stateChanged,
        timeChanged,
        noteChanged,
      })
      const shouldCreateThread = !hasExistingThread && (
        announceAsWr
        || (newState === "approved" && previousState !== "approved")
      )

      // Computed once, up front — before any score refresh / Discord
      // username sync runs below — and reused for both the "update an
      // existing thread" and "create a new thread" paths, rather than
      // recomputing it a second time after scores have already moved.
      let averageScoreChange: number | undefined
      if (submissionIsWr && wrRow && (shouldUpdateThread || shouldCreateThread)) {
        const oldWr = previousWrRow?.time ?? null
        averageScoreChange = await calculateAverageScoreChangeForWrChange(db, submission.trial_name, oldWr, wrRow.time).catch(() => undefined)
      }

      if (shouldUpdateThread && submission.thread_id) {
        const previousToShow = versionWr
          ? versionWr.replaced
          : previousWrRow?.submission_uuid === uuid ? wrRow : previousWrRow
        const previousWrThreadId = previousToShow?.previous_thread_id ?? undefined
        const updateOldTime = previousPbRow?.time ?? oldPb?.time

        await updateSubmissionThreadContent(submission.thread_id, {
          submission_uuid: updatedSubmission.uuid,
          player_uuid: updatedSubmission.player_uuid,
          player_name: updatedSubmission.player_name,
          trial_name: updatedSubmission.trial_name,
          time: Number(updatedSubmission.time),
          player_score: newPlayerScore,
          oldPlayerScore: playerScoreBefore,
          oldTime: updateOldTime,
          discordUserId: oldPlayer?.discord_id ?? undefined,
          averageScoreChange,
          is_wr: announceAsWr,
          announce_wr: canMakeWr,
          send_wr_ping: sendWrPing,
          previous_wr_submission_uuid: previousToShow?.submission_uuid,
          previous_wr_time: previousToShow?.time,
          previous_wr_player_name: previousToShow?.player_name,
          previous_wr_thread_id: previousWrThreadId,
          new_state: newState,
          moderator_note: updatedSubmission.moderator_note,
        }).catch(() => false)
      }

      if (scoreRecalculationNeeded) {
        await refreshPlayerPbs(db, submission.player_uuid)
        if (shouldRefreshEveryone) {
          // Whoever currently holds the trial's WR (which may or may not be
          // this submission -- a moderator edit/denial can demote it in
          // favor of an existing submission) gets tagged "wr_gained"; every
          // other player refreshed here just had their relative score moved
          // by someone else's WR change, tagged "wr_affected".
          const overrides: Map<string, HistoryOverride> | undefined = wrRow
            ? new Map([[wrRow.player_uuid, { reason: "wr_gained", submissionUuid: wrRow.submission_uuid }]])
            : undefined
          await refreshScoresForTrial(db, submission.trial_name, {
            discordUpdateMode: "all",
            historyReason: "wr_affected",
            historyOverrides: overrides,
          })
        } else if (wasApproved || isApproved) {
          await refreshPlayerScore(db, submission.player_uuid, {
            historyReason: "pb",
            historyTrialName: submission.trial_name,
            historySubmissionUuid: updatedSubmission.uuid,
          })
        }
      }

      if (!shouldCreateThread || !wrRow) {
        return
      }

      const replacedWr = versionWr ? versionWr.replaced : previousWrRow
      const approvedRun = {
        submission_uuid: updatedSubmission.uuid,
        player_uuid: updatedSubmission.player_uuid,
        player_name: updatedSubmission.player_name,
        trial_name: updatedSubmission.trial_name,
        time: Number(updatedSubmission.time),
        player_score: newPlayerScore,
        oldPlayerScore: playerScoreBefore,
        oldTime: oldPb?.time,
        discordUserId: oldPlayer?.discord_id ?? undefined,
        averageScoreChange,
        is_wr: announceAsWr,
        announce_wr: canMakeWr,
        send_wr_ping: sendWrPing,
        previous_wr_submission_uuid: replacedWr?.submission_uuid,
        previous_wr_time: replacedWr?.time,
        previous_wr_player_name: replacedWr?.player_name,
        previous_wr_thread_id: replacedWr?.previous_thread_id ?? undefined,
      }

      if (!approvedRun.discordUserId) {
        // No Discord identity to post a thread for (Google-only player) --
        // expected, not a bot failure, so skip silently rather than raising
        // reportMissingApprovedThread's "manual thread creation required" alarm.
        return
      }

      const { threadId } = await postApprovedRun(approvedRun)
      if (threadId) {
        await setSubmissionThreadId(db, updatedSubmission.uuid, threadId)
      } else {
        reportMissingApprovedThread(approvedRun)
      }
    } catch (error) {
      console.error("Background submission post-processing failed:", error)
    }
  })())

  return getSubmissionWithScore(env.wasans, uuid)
}

export async function deleteSubmission(
  env: CloudflareEnv,
  ctx: ExecutionContext,
  uuid: string,
  user: AuthUser
) {
  const submission = await getSubmissionDeleteContext(env.wasans, uuid)
  if (!submission) {
    throw new Error("Submission was not found")
  }

  if (submission.player_uuid !== user.uuid && !canDeleteTrialSubmission(user)) {
    throw new Error("You can only delete your own submissions")
  }

  await insertAuditLog(env.wasans, "submission_deleted", "submission", uuid, {
    actor: user,
    details: {
      trial_name: submission.trial_name,
    },
  })

  if (submission.thread_id) {
    ctx.waitUntil((async () => {
      await deleteBotThread(submission.thread_id as string, submission.uuid).catch(() => null)
    })())
  }

  await deleteSubmissionCascade(env.wasans, uuid)

  if (env.SUBMISSION_VIDEOS) {
    ctx.waitUntil(env.SUBMISSION_VIDEOS.delete([`scores/${uuid}.mp4`, `scores/${uuid}-preview.jpg`]))
  }
  if (env.UPLOADS) {
    ctx.waitUntil(env.UPLOADS.delete(runOriginalKeys(uuid, submission.original_key)))
  }

  const isWr = submission.wr_trial !== null
  const wrTrialName = submission.wr_trial

  ctx.waitUntil((async () => {
    try {
      await refreshPlayerPbs(env.wasans, submission.player_uuid)
      if (isWr && wrTrialName) {
        await refreshWorldRecords(env.wasans, wrTrialName, user)

        // Deleting the WR submission can promote a different player to new
        // WR holder -- refreshWorldRecords doesn't return that row, so it's
        // re-read here to fire a trial_wr prize check for them too.
        const newWr = await env.wasans.prepare(
          `SELECT submission_uuid, player_uuid, player_name, time FROM wrs WHERE trial_name = ?`
        ).bind(wrTrialName).first<{ submission_uuid: string; player_uuid: string; player_name: string; time: number }>()

        if (newWr && newWr.submission_uuid !== uuid) {
          await checkTrialWrPrizeCandidates(env.wasans, {
            trialName: wrTrialName,
            playerUuid: newWr.player_uuid,
            playerName: newWr.player_name,
            submissionUuid: newWr.submission_uuid,
            time: Number(newWr.time),
          })
        }

        // Only players with a PB on the affected trial can have had their
        // score change, so only refresh those instead of every player.
        // Whoever now holds the trial's WR (possibly nobody) gets tagged
        // "wr_gained"; everyone else refreshed here gets "wr_affected".
        const overrides: Map<string, HistoryOverride> | undefined = newWr
          ? new Map([[newWr.player_uuid, { reason: "wr_gained", submissionUuid: newWr.submission_uuid }]])
          : undefined
        await refreshScoresForTrial(env.wasans, wrTrialName, {
          discordUpdateMode: "all",
          historyReason: "wr_affected",
          historyOverrides: overrides,
        })
      } else {
        // For non-WR deletions, only refresh the deleting player's score --
        // no submission_uuid to link to since the triggering submission was
        // just deleted.
        await refreshPlayerScore(env.wasans, submission.player_uuid, {
          historyReason: "pb",
          historyTrialName: submission.trial_name,
        })
      }
    } catch (error) {
      console.error("Background submission delete post-processing failed:", error)
    }
  })())
}
