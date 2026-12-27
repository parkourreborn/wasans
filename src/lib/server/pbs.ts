import "server-only"
import { REBUILD_ALL_PBS_SQL, validSubmissionSql } from "@/lib/server/trial-lifecycle"

const validSql = validSubmissionSql("submissions", "t")

export async function refreshPlayerPb(db: D1Database, playerUuid: string, trialName: string) {
  const now = Math.floor(Date.now() / 1000)

  await db.batch([
    db.prepare(`DELETE FROM pbs WHERE player_uuid = ? AND trial_name = ?`).bind(playerUuid, trialName),
    db.prepare(
      `INSERT INTO pbs (player_uuid, trial_name, submission_uuid, player_name, time, date)
       SELECT submissions.player_uuid, submissions.trial_name, submissions.uuid, submissions.player_name, submissions.time, submissions.date
       FROM submissions
       JOIN trials AS t ON t.name = submissions.trial_name
       WHERE submissions.player_uuid = ?
         AND submissions.trial_name = ?
         AND submissions.state = 'approved'
         AND ${validSql}
       ORDER BY submissions.time ASC, submissions.date ASC, submissions.uuid ASC
       LIMIT 1`
    ).bind(playerUuid, trialName, now, now, now),
  ])
}

export async function refreshPlayerPbs(db: D1Database, playerUuid: string) {
  const now = Math.floor(Date.now() / 1000)

  await db.batch([
    db.prepare(`DELETE FROM pbs WHERE player_uuid = ?`).bind(playerUuid),
    db.prepare(
      `INSERT INTO pbs (player_uuid, trial_name, submission_uuid, player_name, time, date)
       SELECT player_uuid, trial_name, uuid, player_name, time, date
       FROM (
         SELECT submissions.player_uuid, submissions.trial_name, submissions.uuid, submissions.player_name,
                submissions.time, submissions.date,
                ROW_NUMBER() OVER (
                  PARTITION BY submissions.trial_name
                  ORDER BY submissions.time ASC, submissions.date ASC, submissions.uuid ASC
                ) AS rn
         FROM submissions
         JOIN trials AS t ON t.name = submissions.trial_name
         WHERE submissions.player_uuid = ?
           AND submissions.state = 'approved'
           AND ${validSql}
       )
       WHERE rn = 1`
    ).bind(playerUuid, now, now, now),
  ])
}

// Rebuilds the whole pbs table, dropping PBs whose run no longer counts
// (such as an old version's, once a changed trial's grace period is over).
export async function refreshAllPbs(db: D1Database) {
  const now = Math.floor(Date.now() / 1000)

  await db.batch([
    db.prepare(`DELETE FROM pbs`),
    db.prepare(REBUILD_ALL_PBS_SQL).bind(now, now, now),
  ])
}
