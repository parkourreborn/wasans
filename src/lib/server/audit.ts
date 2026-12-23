import type { AuthUser } from "./auth"

export type AuditActor = Pick<AuthUser, "uuid" | "player_name">

export type AuditAction =
  | "submission_created"
  | "submission_updated"
  | "submission_approved"
  | "submission_denied"
  | "submission_deleted"
  | "wr_created"
  | "wr_deleted"
  | "wr_changed"
  | "trial_created"
  | "trial_retired"
  | "trial_unretired"
  | "trial_version_bumped"
  | "trial_version_unbumped"
  | "trial_reordered"
  | "trial_times_changed"
  | "feature_flag_changed"
  | "maintenance_settings_changed"
  | "player_permission_changed"
  | "player_submission_banned"
  | "player_submission_unbanned"
  | "auth_refresh_failed"
  | "site_error"
  | "combo_submission_created"
  | "combo_submission_updated"
  | "combo_submission_approved"
  | "combo_submission_denied"
  | "combo_submission_deleted"
  | "combo_category_created"
  | "combo_category_updated"
  | "announcement_created"
  | "announcement_deleted"
  | "prize_created"
  | "prize_closed"
  | "prize_deadline_extended"
  | "prize_winner_added"
  | "prize_winner_removed"
  | "prize_winner_claimed"
  | "prize_candidate_confirmed"
  | "prize_candidate_rejected"
  | "giveaway_created"
  | "giveaway_closed"
  | "giveaway_deadline_extended"
  | "giveaway_drawn"
  | "giveaway_rerolled"
  | "giveaway_winner_claimed"
  | "wr_compilation_started"
  | "submission_original_downloaded"
  | "submission_version_changed"
  | "game_version_added"
  | "game_version_removed"
  | "game_version_made_current"
  | "video_backfill_started"
  // Maintenance tools on the admin Site page; also how it shows "last run".
  | "scores_recalculated"
  | "analytics_backfilled"
  | "duplicates_removed"
  | "wr_originals_archived"
  // The old WR Drive import (/admin/site/wr-imports).
  | "wr_drive_scanned"
  | "wr_imported"
  | "wr_import_matched"
  | "wr_import_skipped"
  | "wr_imports_reprocessed"
  | "placeholder_runs_moved"

// Split out from insertAuditLog so callers writing several audit rows at
// once (e.g. the deduplicate sweep) can send them as one db.batch() instead
// of one round trip per row.
export function buildAuditLogStatement(
  db: D1Database,
  action: AuditAction,
  entityType: string,
  entityUuid: string | null,
  options?: {
    actor?: AuditActor | null
    targetType?: string | null
    targetUuid?: string | null
    details?: unknown
  }
) {
  const actorUuid = options?.actor?.uuid ?? null
  const actorName = options?.actor?.player_name ?? null
  const details = options?.details == null ? null : JSON.stringify(options.details)
  const createdAt = Math.floor(Date.now() / 1000)

  return db.prepare(
    `INSERT INTO audit_logs (
      created_at,
      actor_uuid,
      actor_name,
      action,
      entity_type,
      entity_uuid,
      target_type,
      target_uuid,
      details
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(createdAt, actorUuid, actorName, action, entityType, entityUuid, options?.targetType ?? null, options?.targetUuid ?? null, details)
}

export async function insertAuditLog(
  db: D1Database,
  action: AuditAction,
  entityType: string,
  entityUuid: string | null,
  options?: {
    actor?: AuditActor | null
    targetType?: string | null
    targetUuid?: string | null
    details?: unknown
  }
) {
  await buildAuditLogStatement(db, action, entityType, entityUuid, options).run()
}

type SiteErrorLogInput = {
  source: "client" | "client_console" | "server" | "server_console"
  message: string
  name?: string | null
  stack?: string | null
  path?: string | null
  method?: string | null
  userAgent?: string | null
  details?: Record<string, unknown>
  actor?: AuditActor | null
}

function limitText(value: unknown, maxLength: number) {
  if (typeof value !== "string") {
    return null
  }

  return value.length > maxLength ? `${value.slice(0, maxLength)}...` : value
}

function serializeErrorDetails(input: SiteErrorLogInput) {
  return {
    severity: "error",
    source: input.source,
    message: limitText(input.message, 1000) || "Unknown error",
    name: limitText(input.name, 200),
    stack: limitText(input.stack, 8000),
    path: limitText(input.path, 1000),
    method: limitText(input.method, 20),
    userAgent: limitText(input.userAgent, 500),
    ...(input.details || {}),
  }
}

export function errorToLogInput(
  error: unknown,
  source: SiteErrorLogInput["source"],
  details?: Omit<SiteErrorLogInput, "source" | "message" | "name" | "stack" | "details"> & {
    details?: Record<string, unknown>
  }
): SiteErrorLogInput {
  if (error instanceof Error) {
    return {
      source,
      message: error.message,
      name: error.name,
      stack: error.stack,
      ...details,
    }
  }

  return {
    source,
    message: typeof error === "string" ? error : JSON.stringify(error),
    ...details,
  }
}

export async function insertSiteErrorLog(db: D1Database, input: SiteErrorLogInput) {
  await insertAuditLog(db, "site_error", "site_error", null, {
    actor: input.actor,
    details: serializeErrorDetails(input),
  })
}
