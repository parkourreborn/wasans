import "server-only"
import { trialSlug } from "@/lib/trial-slug"
import { normalizeTrialName, thresholdMap, thresholdProblem, trialNameProblem, type ThresholdMap, type TrialThresholds } from "@/lib/trials"
import { buildAuditLogStatement, type AuditActor } from "@/lib/server/audit"
import { TRIAL_GRACE_PERIOD_SECONDS, type TrialLifecycle } from "@/lib/server/trial-lifecycle"

export type TrialLifecycleRow = TrialLifecycle & {
  name: string
  sort_order: number
  platinum_time: number | null
  bronze_time: number | null
}

export const TRIAL_TIMES_SQL = `SELECT name, platinum_time, bronze_time FROM trials`

// Every trial's platinum and bronze time, for calculateScore.
export async function getTrialThresholds(db: D1Database): Promise<ThresholdMap> {
  const { results } = await db.prepare(TRIAL_TIMES_SQL).all<{ name: string; platinum_time: number | null; bronze_time: number | null }>()
  return thresholdMap(results || [])
}

export async function listTrialNames(db: D1Database): Promise<string[]> {
  const { results } = await db.prepare(`SELECT name FROM trials ORDER BY sort_order ASC, name ASC`).all<{ name: string }>()
  return (results || []).map((row) => row.name)
}

export async function trialExists(db: D1Database, trialName: string): Promise<boolean> {
  return (await db.prepare(`SELECT 1 AS found FROM trials WHERE name = ?`).bind(trialName).first()) !== null
}

export async function getTrialLifecycle(db: D1Database, trialName: string): Promise<TrialLifecycleRow | null> {
  return db.prepare(
    `SELECT name, status, added_at, version, version_changed_at, removed_at, sort_order, platinum_time, bronze_time
     FROM trials
     WHERE name = ?`
  )
    .bind(trialName)
    .first<TrialLifecycleRow>()
}

// How many trials currently participate in the score average — active
// trials past their "just added" grace period, plus removed trials still
// inside their post-removal grace period (if they were counting when
// removed; see trial-lifecycle.ts). Shared by player-scores.ts and
// the WR-change average-score-delta calculation so both agree on the
// denominator.
export async function getCountedTrialCount(db: D1Database, nowSeconds: number): Promise<number> {
  const row = await db.prepare(
    `SELECT COUNT(*) AS count
     FROM trials
     WHERE (status = 'active' AND ? >= added_at + ${TRIAL_GRACE_PERIOD_SECONDS})
        OR (status = 'removed' AND removed_at IS NOT NULL AND removed_at >= added_at + ${TRIAL_GRACE_PERIOD_SECONDS} AND ? < removed_at + ${TRIAL_GRACE_PERIOD_SECONDS})`
  )
    .bind(nowSeconds, nowSeconds)
    .first<{ count: number }>()

  return Number(row?.count ?? 0)
}

export async function listTrialLifecycles(db: D1Database): Promise<TrialLifecycleRow[]> {
  const { results } = await db.prepare(
    `SELECT name, status, added_at, version, version_changed_at, removed_at, sort_order, platinum_time, bronze_time
     FROM trials
     ORDER BY sort_order ASC, name ASC`
  ).all<TrialLifecycleRow>()

  return results || []
}

// Slim public view: the display order, the times scores are built on, and
// status, so removed trials can be labelled as retired. The other lifecycle
// fields stay out.
export type TrialOrderRow = Pick<TrialLifecycleRow, "name" | "sort_order" | "status" | "platinum_time" | "bronze_time">

export async function listPublicTrialOrder(db: D1Database): Promise<TrialOrderRow[]> {
  const { results } = await db.prepare(
    `SELECT name, sort_order, status, platinum_time, bronze_time
     FROM trials
     ORDER BY sort_order ASC, name ASC`
  ).all<TrialOrderRow>()

  return results || []
}

export class TrialLifecycleError extends Error {
  code: "invalid" | "already_exists" | "not_found" | "not_active" | "not_removed" | "not_bumped"

  constructor(message: string, code: TrialLifecycleError["code"]) {
    super(message)
    this.code = code
  }
}

// Adds a trial and starts its "just added" grace clock. Returns the name as
// stored.
export async function createTrial(
  db: D1Database,
  input: { name: string } & TrialThresholds,
  nowSeconds: number
): Promise<string> {
  const name = normalizeTrialName(input.name)
  const problem = trialNameProblem(name) ?? thresholdProblem(input.platinum, input.bronze)
  if (problem) {
    throw new TrialLifecycleError(problem, "invalid")
  }

  // Compared by slug, so "Rust Belt", "rust belt" and "Rust-Belt" are the
  // same trial: they'd share one page.
  const existing = (await listTrialLifecycles(db)).find((trial) => trialSlug(trial.name) === trialSlug(name))
  if (existing) {
    throw new TrialLifecycleError(
      existing.status === "removed"
        ? `"${existing.name}" already exists but is retired. Bring it back instead.`
        : `Trial "${existing.name}" already exists.`,
      "already_exists"
    )
  }

  // New trials are appended to the end of the display order.
  await db.prepare(
    `INSERT INTO trials (name, status, added_at, version, sort_order, platinum_time, bronze_time)
     SELECT ?, 'active', ?, 1, COALESCE(MAX(sort_order), -1) + 1, ?, ? FROM trials`
  )
    .bind(name, nowSeconds, input.platinum, input.bronze)
    .run()

  return name
}

// Changes a trial's platinum and bronze times. The old ones are kept in the
// audit log, written in the same transaction so a change can never go
// unrecorded. Returns whether anything changed; scores are the caller's job.
export async function updateTrialThresholds(
  db: D1Database,
  trialName: string,
  next: TrialThresholds,
  actor: AuditActor
): Promise<boolean> {
  const problem = thresholdProblem(next.platinum, next.bronze)
  if (problem) {
    throw new TrialLifecycleError(problem, "invalid")
  }

  const existing = await getTrialLifecycle(db, trialName)
  if (!existing) {
    throw new TrialLifecycleError(`Trial "${trialName}" was not found.`, "not_found")
  }
  if (existing.platinum_time === next.platinum && existing.bronze_time === next.bronze) {
    return false
  }

  await db.batch([
    db.prepare(`UPDATE trials SET platinum_time = ?, bronze_time = ? WHERE name = ?`).bind(next.platinum, next.bronze, trialName),
    buildAuditLogStatement(db, "trial_times_changed", "trial", trialName, {
      actor,
      details: {
        trial_name: trialName,
        old_platinum: existing.platinum_time,
        new_platinum: next.platinum,
        old_bronze: existing.bronze_time,
        new_bronze: next.bronze,
      },
    }),
  ])
  return true
}

export async function retireTrial(db: D1Database, trialName: string, nowSeconds: number) {
  const existing = await getTrialLifecycle(db, trialName)
  if (!existing) {
    throw new TrialLifecycleError(`Trial "${trialName}" was not found.`, "not_found")
  }
  if (existing.status !== "active") {
    throw new TrialLifecycleError(`Trial "${trialName}" is not active.`, "not_active")
  }

  await db.prepare(`UPDATE trials SET status = 'removed', removed_at = ? WHERE name = ?`)
    .bind(nowSeconds, trialName)
    .run()
}

// Reverses retireTrial exactly: restores status/removed_at to what they
// were before the trial was retired, as if it never happened.
export async function unretireTrial(db: D1Database, trialName: string) {
  const existing = await getTrialLifecycle(db, trialName)
  if (!existing) {
    throw new TrialLifecycleError(`Trial "${trialName}" was not found.`, "not_found")
  }
  if (existing.status !== "removed") {
    throw new TrialLifecycleError(`Trial "${trialName}" is not retired.`, "not_removed")
  }

  await db.prepare(`UPDATE trials SET status = 'active', removed_at = NULL WHERE name = ?`)
    .bind(trialName)
    .run()
}

export async function bumpTrialVersion(db: D1Database, trialName: string, nowSeconds: number) {
  const existing = await getTrialLifecycle(db, trialName)
  if (!existing) {
    throw new TrialLifecycleError(`Trial "${trialName}" was not found.`, "not_found")
  }
  if (existing.status !== "active") {
    throw new TrialLifecycleError(`Trial "${trialName}" is not active.`, "not_active")
  }

  await db.prepare(`UPDATE trials SET version = version + 1, version_changed_at = ? WHERE name = ?`)
    .bind(nowSeconds, trialName)
    .run()
}

// Reverses bumpTrialVersion exactly: decrements the version, restores
// version_changed_at to when the *previous* bump happened (or null if this
// was the only one), and re-stamps any submissions recorded under the
// bumped-away version back down to the restored version, so they're valid
// current-version times again rather than being orphaned above the trial's
// current version.
export async function unbumpTrialVersion(db: D1Database, trialName: string) {
  const existing = await getTrialLifecycle(db, trialName)
  if (!existing) {
    throw new TrialLifecycleError(`Trial "${trialName}" was not found.`, "not_found")
  }
  if (existing.status !== "active") {
    throw new TrialLifecycleError(`Trial "${trialName}" is not active.`, "not_active")
  }
  if (existing.version <= 1) {
    throw new TrialLifecycleError(`Trial "${trialName}" hasn't been marked changed.`, "not_bumped")
  }

  const newVersion = existing.version - 1

  const previousBump = await db.prepare(
    `SELECT created_at FROM audit_logs
     WHERE action = 'trial_version_bumped' AND entity_type = 'trial' AND entity_uuid = ?
     ORDER BY created_at DESC, id DESC
     LIMIT 1 OFFSET 1`
  )
    .bind(trialName)
    .first<{ created_at: number }>()

  const newVersionChangedAt = previousBump?.created_at ?? null

  await db.batch([
    db.prepare(`UPDATE trials SET version = ?, version_changed_at = ? WHERE name = ?`)
      .bind(newVersion, newVersionChangedAt, trialName),
    db.prepare(`UPDATE submissions SET trial_version = ? WHERE trial_name = ? AND trial_version = ?`)
      .bind(newVersion, trialName, existing.version),
  ])
}

// Bulk-assigns sort_order to match the given order (index = new sort_order).
// Unknown names are silently ignored by the UPDATE's WHERE clause rather
// than throwing, since this is only ever called with the admin's own
// current (active-only) trial list — retired trials are excluded from
// reordering, so their sort_order is left untouched.
export async function reorderTrials(db: D1Database, orderedNames: string[]) {
  const statements = orderedNames.map((name, index) =>
    db.prepare(`UPDATE trials SET sort_order = ? WHERE name = ?`).bind(index, name)
  )

  if (statements.length) {
    await db.batch(statements)
  }
}
