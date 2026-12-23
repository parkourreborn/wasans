import { jsonError } from "@/lib/server/http"
import { getWorldRecordByTrial } from "@/lib/server/repositories/records-repository"
import { trialExists } from "@/lib/server/repositories/trial-repository"
import { cacheKey, readThroughCache } from "@/lib/server/v2/cache"
import { jsonOk, withV2Params } from "@/lib/server/v2/http"

export const GET = withV2Params<{ trial: string }>(async (ctx, { trial }) => {
  const trialName = trial.trim()
  if (!(await trialExists(ctx.db, trialName))) {
    return jsonError("Invalid trial", 400, { code: "validation_error", requestId: ctx.requestId })
  }

  const key = await cacheKey(ctx.cache, "records", "world", trialName)
  const { value: record } = await readThroughCache(ctx.cache, key, 60, () =>
    getWorldRecordByTrial(ctx.db, trialName)
  )

  return jsonOk({ record: record || null }, { requestId: ctx.requestId })
})
