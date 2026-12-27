import { jsonError } from "@/lib/server/http"
import { secretsMatch } from "@/lib/constant-time"
import { rebuildAllScores } from "@/lib/server/player-scores"
import { bumpCacheGeneration } from "@/lib/server/v2/cache"
import { jsonOk, withV2Context } from "@/lib/server/v2/http"

// Called once a day by a small standalone Cloudflare Cron Trigger worker
// (see cron-worker/ at the repo root) — not by users or the site itself.
// Re-derives every WR, PB and score unconditionally rather than trying to
// precisely detect "did a grace boundary just cross", so it's idempotent and
// self-healing if a run is ever missed.
function isAuthorizedSweepRequest(request: Request, env: CloudflareEnv) {
  const authorization = request.headers.get("authorization")
  const provided = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length).trim() : ""
  return secretsMatch(provided, String(env.CRON_SECRET || ""))
}

export const POST = withV2Context(async (ctx) => {
  if (!isAuthorizedSweepRequest(ctx.request, ctx.env)) {
    return jsonError("Unauthorized", 401, { code: "unauthorized", requestId: ctx.requestId })
  }

  await rebuildAllScores(ctx.db, { discordUpdateMode: "changed", historyReason: "trial_lifecycle" })
  await bumpCacheGeneration(ctx.cache)

  return jsonOk({ ok: true }, { requestId: ctx.requestId })
})
