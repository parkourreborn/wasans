import "server-only"

import type { MaintenanceSettings } from "@/lib/maintenance"

const MESSAGE_KEY = "maintenance_message"
const ETA_KEY = "maintenance_eta"

// Reads as empty (no message, no time) if the rows, or the table before its
// migration has been applied, are missing: the maintenance page still
// shows its headline.
export async function getMaintenanceSettings(db: D1Database): Promise<MaintenanceSettings> {
  try {
    const { results } = await db.prepare(
      `SELECT key, value FROM site_settings WHERE key IN (?, ?)`
    )
      .bind(MESSAGE_KEY, ETA_KEY)
      .all<{ key: string; value: string | null }>()

    const value = (key: string) => results?.find((row) => row.key === key)?.value ?? null
    const eta = Number(value(ETA_KEY))

    return {
      message: value(MESSAGE_KEY) || null,
      eta: Number.isInteger(eta) && eta > 0 ? eta : null,
    }
  } catch {
    return { message: null, eta: null }
  }
}

export async function setMaintenanceSettings(db: D1Database, settings: MaintenanceSettings, updatedBy: string) {
  const now = Math.floor(Date.now() / 1000)
  const upsert = db.prepare(
    `INSERT INTO site_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  )

  await db.batch([
    upsert.bind(MESSAGE_KEY, settings.message, now, updatedBy),
    upsert.bind(ETA_KEY, settings.eta === null ? null : String(settings.eta), now, updatedBy),
  ])
}
