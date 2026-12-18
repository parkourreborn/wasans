import { validationError } from "@/lib/server/http"
import { insertAuditLog } from "@/lib/server/audit"
import { parseMaintenanceSettings } from "@/lib/maintenance"
import { setMaintenanceSettings } from "@/lib/server/repositories/site-settings-repository"
import { jsonOk, requireV2Owner, withV2Context } from "@/lib/server/v2/http"

// The maintenance page's optional message and expected-back time. Turning
// maintenance mode itself on and off is the maintenance_mode switch
// (/v2/admin/flags/maintenance_mode).
export const PATCH = withV2Context(async (ctx) => {
  const user = await requireV2Owner(ctx)

  const body = await ctx.request.json().catch(() => null)
  const settings = parseMaintenanceSettings(body)
  if ("error" in settings) {
    return validationError(settings.error, ctx.requestId)
  }

  await setMaintenanceSettings(ctx.db, settings, user.player_name)

  await insertAuditLog(ctx.db, "maintenance_settings_changed", "site_setting", "maintenance", {
    actor: user,
    details: { message: settings.message, eta: settings.eta },
  })

  return jsonOk({ maintenance: settings }, { requestId: ctx.requestId })
})
