import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { MAINTENANCE_TEXT } from "@/lib/maintenance"
import { isFeatureEnabled } from "@/lib/server/repositories/feature-flag-repository"
import { getMaintenanceSettings } from "@/lib/server/repositories/site-settings-repository"
import { MaintenanceScreen } from "@/components/site/maintenance-screen"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: { absolute: MAINTENANCE_TEXT },
  robots: { index: false },
}

// Every page request is rewritten here by the middleware while maintenance
// mode is on, so the address bar keeps the page the visitor asked for.
// Visited directly while it's off, it just goes home. Owners can open it
// while it's on to see what everyone else sees.
export default async function MaintenancePage() {
  const { env } = await getCloudflareContext({ async: true })
  const db = env.wasans

  const [on, settings] = await Promise.all([
    isFeatureEnabled(db, "maintenance_mode"),
    getMaintenanceSettings(db),
  ])

  if (!on) {
    redirect("/")
  }

  return <MaintenanceScreen message={settings.message} eta={settings.eta} />
}
