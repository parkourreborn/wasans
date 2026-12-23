import { jsonError, validationError } from "@/lib/server/http"
import { refreshScoresForTrial } from "@/lib/server/player-scores"
import { TrialLifecycleError, updateTrialThresholds } from "@/lib/server/repositories/trial-repository"
import { bumpCacheGeneration } from "@/lib/server/v2/cache"
import { jsonOk, requireV2Owner, withV2Params } from "@/lib/server/v2/http"

// Changes a trial's platinum and bronze times, and every score they move.
export const PATCH = withV2Params<{ name: string }>(async (ctx, { name }) => {
  const user = await requireV2Owner(ctx)
  const trialName = decodeURIComponent(name)

  const body = await ctx.request.json().catch(() => null) as { platinum?: unknown; bronze?: unknown } | null
  if (typeof body?.platinum !== "number" || typeof body.bronze !== "number") {
    return validationError("platinum and bronze times are required", ctx.requestId)
  }

  let changed: boolean
  try {
    changed = await updateTrialThresholds(ctx.db, trialName, { platinum: body.platinum, bronze: body.bronze }, user)
  } catch (error) {
    if (error instanceof TrialLifecycleError) {
      return error.code === "not_found"
        ? jsonError(error.message, 404, { code: "not_found", requestId: ctx.requestId })
        : validationError(error.message, ctx.requestId)
    }
    throw error
  }

  // The new times are saved by now, so a failure here mustn't look like they
  // weren't. Saving the same times again retries it, and the daily sweep
  // recalculates every trial's scores anyway.
  let scoresRefreshed = true
  try {
    await refreshScoresForTrial(ctx.db, trialName, { discordUpdateMode: "changed", historyReason: "trial_times_changed" })
  } catch (error) {
    console.error(`Failed to refresh scores after changing ${trialName}'s times:`, error)
    scoresRefreshed = false
  }

  await bumpCacheGeneration(ctx.cache)

  return jsonOk({ ok: true, changed, scores_refreshed: scoresRefreshed }, { requestId: ctx.requestId })
})
