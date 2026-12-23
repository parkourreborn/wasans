import { jsonError, validationError } from "@/lib/server/http"
import { insertAuditLog } from "@/lib/server/audit"
import { listAdminTrials } from "@/lib/server/repositories/admin-repository"
import { TrialLifecycleError, createTrial } from "@/lib/server/repositories/trial-repository"
import { bumpCacheGeneration } from "@/lib/server/v2/cache"
import { jsonOk, requireV2Moderator, requireV2Owner, withV2Context } from "@/lib/server/v2/http"

export const GET = withV2Context(async (ctx) => {
  await requireV2Moderator(ctx)

  const results = await listAdminTrials(ctx.db)
  return jsonOk(results, { requestId: ctx.requestId })
})

// Changing trials moves every score, so only owners can (moderators can
// still read the list above).
export const POST = withV2Context(async (ctx) => {
  const user = await requireV2Owner(ctx)

  const body = await ctx.request.json().catch(() => null) as { name?: unknown; platinum?: unknown; bronze?: unknown } | null
  if (typeof body?.name !== "string") {
    return validationError("name is required", ctx.requestId)
  }
  const { platinum, bronze } = body
  if (typeof platinum !== "number" || typeof bronze !== "number") {
    return validationError("platinum and bronze times are required", ctx.requestId)
  }

  let name: string
  try {
    name = await createTrial(ctx.db, { name: body.name, platinum, bronze }, Math.floor(Date.now() / 1000))
  } catch (error) {
    if (error instanceof TrialLifecycleError) {
      return jsonError(error.message, error.code === "invalid" ? 400 : 409, {
        code: error.code === "invalid" ? "validation_error" : "conflict",
        requestId: ctx.requestId,
      })
    }
    throw error
  }

  await insertAuditLog(ctx.db, "trial_created", "trial", name, {
    actor: user,
    details: { trial_name: name, platinum, bronze },
  })

  await bumpCacheGeneration(ctx.cache)

  return jsonOk({ ok: true }, { status: 201, requestId: ctx.requestId })
})
