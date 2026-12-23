// Trials live in the database: their names, order, status and score
// thresholds are all set on /admin/trials. Nothing here lists them. Server
// code reads them through trial-repository.ts, and the browser through
// useTrialOrder (from /v2/trials).

export type TrialName = string

// The two times, in seconds, a trial's score is built on: 0 at bronze, 0.3
// at platinum (see calc-score.ts).
export type TrialThresholds = { platinum: number; bronze: number }

export type ThresholdMap = ReadonlyMap<string, TrialThresholds>

export type TrialTimesRow = { name: string; platinum_time?: number | null; bronze_time?: number | null }

// Trials without both times are left out, so they read as "no score".
export function thresholdMap(rows: readonly TrialTimesRow[]): ThresholdMap {
  const map = new Map<string, TrialThresholds>()
  for (const row of rows) {
    const platinum = Number(row.platinum_time)
    const bronze = Number(row.bronze_time)
    if (platinum > 0 && bronze > platinum) map.set(row.name, { platinum, bronze })
  }
  return map
}

const MAX_THRESHOLD_SECONDS = 3600

function hasThreeDecimals(value: number) {
  return Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-6
}

// What's wrong with a platinum and bronze time, or null when they're fine.
// The admin form and the API both use it.
export function thresholdProblem(platinum: unknown, bronze: unknown): string | null {
  for (const [label, value] of [["Platinum", platinum], ["Bronze", bronze]] as const) {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return `${label} needs a time above 0.`
    if (value > MAX_THRESHOLD_SECONDS) return `${label} can be at most ${MAX_THRESHOLD_SECONDS} seconds.`
    if (!hasThreeDecimals(value)) return `${label} can have at most three decimals.`
  }
  // The score formula divides by the gap between them.
  if ((platinum as number) >= (bronze as number)) return "Platinum has to be faster than bronze."
  return null
}

export const MAX_TRIAL_NAME_LENGTH = 40

export function normalizeTrialName(value: string) {
  return value.trim().replace(/\s+/g, " ")
}

// Names end up in links and file names, and can't be changed later, so they
// stick to plain characters.
export function trialNameProblem(name: string): string | null {
  if (name.length < 2) return "Enter the trial's name."
  if (name.length > MAX_TRIAL_NAME_LENGTH) return `Names can be at most ${MAX_TRIAL_NAME_LENGTH} characters.`
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9 '.&-]*[A-Za-z0-9])$/.test(name)) {
    return "Use letters, numbers, spaces, and ' . & - inside the name."
  }
  return null
}
