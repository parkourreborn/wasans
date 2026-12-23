import { listPublicTrialOrder } from "@/lib/server/repositories/trial-repository"
import { cacheKey, readThroughCache } from "@/lib/server/v2/cache"
import { jsonOk, withV2Context } from "@/lib/server/v2/http"

// Public, unauthenticated: every trial in the admin-configured order, with
// the platinum and bronze times scores are built on. The whole site and the
// Discord bot read trials from here.
export const GET = withV2Context(async (ctx) => {
  const key = await cacheKey(ctx.cache, "trials", "list")
  const { value } = await readThroughCache(ctx.cache, key, 60, () => listPublicTrialOrder(ctx.db))

  return jsonOk(value, { requestId: ctx.requestId })
})
