import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { REBUILD_ALL_PBS_SQL, REBUILD_ALL_WRS_SQL, TRIAL_GRACE_PERIOD_SECONDS } from "../trial-lifecycle"

// Loaded this way because @types/node here predates node:sqlite.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite")

const CHANGED_AT = 100_000_000
const GRACE_END = CHANGED_AT + TRIAL_GRACE_PERIOD_SECONDS

// "both" ran Faith before and after it changed, "old" only before.
function setup() {
  const db = new DatabaseSync(":memory:")
  db.exec(`
    CREATE TABLE trials (name TEXT PRIMARY KEY, status TEXT, added_at INTEGER, version INTEGER, version_changed_at INTEGER, removed_at INTEGER);
    CREATE TABLE submissions (uuid TEXT PRIMARY KEY, player_uuid TEXT, trial_name TEXT, player_name TEXT, time REAL, date INTEGER, trial_version INTEGER, state TEXT, imported INTEGER DEFAULT 0);
    CREATE TABLE pbs (player_uuid TEXT, trial_name TEXT, submission_uuid TEXT, player_name TEXT, time REAL, date INTEGER, PRIMARY KEY (player_uuid, trial_name));
    CREATE TABLE wrs (trial_name TEXT PRIMARY KEY, submission_uuid TEXT, player_uuid TEXT, player_name TEXT, time REAL, date INTEGER);
    INSERT INTO trials VALUES ('Faith', 'active', 0, 2, ${CHANGED_AT}, NULL), ('Glass', 'active', 0, 1, NULL, NULL);
    INSERT INTO submissions VALUES
      ('old-wr', 'old', 'Faith', 'old', 10, 1, 1, 'approved', 0),
      ('both-v1', 'both', 'Faith', 'both', 11, 2, 1, 'approved', 0),
      ('both-v2', 'both', 'Faith', 'both', 15, 3, 2, 'approved', 0),
      ('both-v2-denied', 'both', 'Faith', 'both', 9, 3, 2, 'denied', 0),
      ('imported', 'both', 'Faith', 'both', 8, 3, 2, 'approved', 1),
      ('old-glass', 'old', 'Glass', 'old', 12, 5, 1, 'approved', 0),
      ('both-glass', 'both', 'Glass', 'both', 12, 4, 1, 'approved', 0);
  `)
  return (now: number) => {
    db.exec("DELETE FROM pbs; DELETE FROM wrs")
    db.prepare(REBUILD_ALL_PBS_SQL).run(now, now, now)
    db.prepare(REBUILD_ALL_WRS_SQL).run(now, now, now)
    const uuids = (table: string) =>
      db.prepare(`SELECT submission_uuid AS uuid FROM ${table} ORDER BY 1`).all().map((row: { uuid: string }) => row.uuid)
    return { pbs: uuids("pbs"), wrs: uuids("wrs") }
  }
}

test("old-version runs hold PBs and records until the grace period ends, then drop out", () => {
  const rebuild = setup()
  assert.deepEqual(rebuild(GRACE_END - 1), {
    pbs: ["both-glass", "both-v1", "old-glass", "old-wr"],
    wrs: ["both-glass", "old-wr"],
  })
  assert.deepEqual(rebuild(GRACE_END), {
    pbs: ["both-glass", "both-v2", "old-glass"],
    wrs: ["both-glass", "both-v2"],
  })
})
