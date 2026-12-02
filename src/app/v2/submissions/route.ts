import { jsonError, parsePagination } from "@/lib/server/http"
import { listSubmissions } from "@/lib/server/repositories/submission-repository"
import { isFeatureEnabled } from "@/lib/server/repositories/feature-flag-repository"
import { getSubmissionBan } from "@/lib/server/repositories/submission-ban-repository"
import { createSubmissions } from "@/lib/server/services/submission-write-service"
import { isMissingRequiredRobloxLink, robloxLinkRequiredMessage } from "@/lib/server/services/linked-accounts-service"
import { enforcePublicReadLimit, enforceRateLimit, getRateLimitKey } from "@/lib/server/services/rate-limit-service"
import {
  buildRequestHash,
  lookupIdempotentResponse,
  readIdempotencyKey,
  readIdempotencyKeyFromBody,
  storeIdempotentResponse,
} from "@/lib/server/services/idempotency-service"
import { getSubmissionErrorMessage, getSubmissionErrorStatus } from "@/lib/submission-errors"
import { formatSubmissionBanMessage } from "@/lib/submission-bans"
import { bumpCacheGeneration, cacheKey, readThroughCache } from "@/lib/server/v2/cache"
import { jsonOk, withV2Context } from "@/lib/server/v2/http"
import { trials as knownTrials } from "@/lib/trials"

const knownTrialNames = new Set<string>(knownTrials)
const isKnownTrial = (name: string) => knownTrialNames.has(name)

export const GET = withV2Context(async (ctx) => {
  const limited = await enforcePublicReadLimit(ctx.db, ctx.request, "v2:submissions:list", {
    actorUuid: ctx.auth?.uuid,
    requestId: ctx.requestId,
  })
  if (limited) return limited

  const url = new URL(ctx.request.url)
  const { page, limit, offset } = parsePagination(url, { page: 1, limit: 50, maxLimit: 100 })
  const state = url.searchParams.get("state")
  const playerUuid = url.searchParams.get("player_uuid")
  const videoStatus = url.searchParams.get("video_status")
  const trial = url.searchParams.get("trial")?.trim() || null
  const search = String(url.searchParams.get("search") || "").trim().toLowerCase()
  const trialSearch = String(url.searchParams.get("trial_search") || "").trim().toLowerCase()
  const order = url.searchParams.get("order") === "asc" ? "asc" : "desc"

  const query = () =>
    listSubmissions(ctx.db, { limit, offset, state, playerUuid, videoStatus, trial, search: search || undefined, trialSearch: trialSearch || undefined, order })

  // Free-text search skips the KV cache: each distinct term is a near-certain
  // cache miss, so caching one is a KV write for an entry rarely read twice —
  // the amplification lever in F-02. The bounded filters (state / player /
  // video_status / trial / page) are still cached.
  // A trial filter is cached only for trials the site knows about, so a
  // made-up name can't be used to write cache entries either.
  const value = (search || trialSearch || (trial && !isKnownTrial(trial)))
    ? await query()
    : (await readThroughCache(
        ctx.cache,
        await cacheKey(ctx.cache, "submissions", "list", page, limit, state || "-", playerUuid || "-", videoStatus || "-", trial || "-", "-", "-", order),
        60,
        query
      )).value

  return jsonOk(value.results, { meta: { page, limit, count: value.total }, requestId: ctx.requestId })
})

export const POST = withV2Context(async (ctx) => {
  if (!ctx.auth) {
    return jsonError("Authentication required", 401, { code: "unauthorized", requestId: ctx.requestId })
  }

  if (!(await isFeatureEnabled(ctx.db, "submissions_enabled"))) {
    return jsonError("Submissions are currently disabled", 403, { code: "forbidden", requestId: ctx.requestId })
  }

  // Checked before the body is read (and again before an upload URL is
  // handed out, see /v2/uploads) so a banned player never uploads a video
  // we would only throw away.
  const submissionBan = await getSubmissionBan(ctx.db, ctx.auth.uuid)
  if (submissionBan) {
    return jsonError(formatSubmissionBanMessage(submissionBan.reason), 403, {
      code: "forbidden",
      requestId: ctx.requestId,
      details: { banned_at: submissionBan.banned_at },
    })
  }

  if (await isMissingRequiredRobloxLink(ctx.db, ctx.auth.uuid)) {
    return jsonError(robloxLinkRequiredMessage, 403, {
      code: "forbidden",
      requestId: ctx.requestId,
      details: { reason: "roblox_link_required" },
    })
  }

  const writeRate = await enforceRateLimit(ctx.db, getRateLimitKey(ctx.request, "v2:submissions:create", ctx.auth.uuid), {
    limit: 20,
    windowSeconds: 60,
  })

  if (!writeRate.allowed) {
    return jsonError("Rate limit exceeded", 429, {
      code: "rate_limited",
      requestId: ctx.requestId,
      details: { retry_after: writeRate.retryAfter },
      headers: { "retry-after": String(writeRate.retryAfter) },
    })
  }

  // JSON only: videos go straight to R2 (see /v2/uploads), so nothing
  // large passes through this Worker any more.
  const body = (await ctx.request.json().catch(() => null)) as { submissions?: unknown; idempotency_key?: unknown } | null
  if (!body || !Array.isArray(body.submissions)) {
    return jsonError("Submission payload is invalid", 400, { code: "validation_error", requestId: ctx.requestId })
  }

  const rawSubmissions = JSON.stringify(body.submissions)
  const providedIdempotencyKey = readIdempotencyKey(ctx.request) || readIdempotencyKeyFromBody(body.idempotency_key)
  const idempotencyKey = providedIdempotencyKey
    || await buildRequestHash("v2:submissions.create:auto-key", ctx.auth.uuid, rawSubmissions)

  const requestHash = await buildRequestHash("v2:submissions.create", ctx.auth.uuid, rawSubmissions)
  const idempotentResult = await lookupIdempotentResponse(ctx.db, {
    scope: "v2:submissions.create",
    idempotencyKey,
    actorUuid: ctx.auth.uuid,
    requestHash,
  })

  if ("conflict" in idempotentResult && idempotentResult.conflict) {
    return jsonError("idempotency-key was already used with a different payload", 409, { code: "conflict", requestId: ctx.requestId })
  }

  if ("hit" in idempotentResult && idempotentResult.hit) {
    return jsonOk(JSON.parse(idempotentResult.responseJson), {
      status: idempotentResult.statusCode,
      requestId: ctx.requestId,
      headers: { "idempotent-replayed": "true" },
    })
  }

  try {
    const results = await createSubmissions(ctx.db, ctx.env, { uuid: ctx.auth.uuid }, body.submissions)
    const payload = { results }

    await storeIdempotentResponse(ctx.db, {
      scope: "v2:submissions.create",
      idempotencyKey,
      actorUuid: ctx.auth.uuid,
      requestHash,
      responseJson: JSON.stringify(payload),
      statusCode: 201,
      ttlSeconds: 60 * 60,
    })

    await bumpCacheGeneration(ctx.cache)

    return jsonOk(payload, { status: 201, requestId: ctx.requestId })
  } catch (error) {
    const message = getSubmissionErrorMessage(error instanceof Error ? error.message : null, "Unable to create submission")
    const status = getSubmissionErrorStatus(message)
    return jsonError(message, status, {
      code: status === 404 ? "not_found" : status === 401 ? "unauthorized" : status === 409 ? "conflict" : status === 429 ? "rate_limited" : status === 500 ? "internal_error" : "validation_error",
      requestId: ctx.requestId,
    })
  }
})
