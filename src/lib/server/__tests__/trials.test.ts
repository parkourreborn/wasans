import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import calculateScore, { scoreOnTrial } from "@/lib/calc-score"
import { normalizeTrialName, thresholdMap, thresholdProblem, trialNameProblem } from "@/lib/trials"

const read = (path: string) => readFileSync(new URL(`../../../../${path}`, import.meta.url), "utf8")

test("trials without both times are left unscored", () => {
  const thresholds = thresholdMap([
    { name: "Faith", platinum_time: 17, bronze_time: 30 },
    { name: "Unset", platinum_time: null, bronze_time: null },
    { name: "Half", platinum_time: 12, bronze_time: null },
    { name: "Backwards", platinum_time: 30, bronze_time: 17 },
  ])
  assert.deepEqual([...thresholds.keys()], ["Faith"])
  assert.equal(scoreOnTrial(thresholds, "Unset", 10, 12), null)
  assert.equal(scoreOnTrial(thresholds, "Faith", 14, 17), calculateScore(14, 17, { platinum: 17, bronze: 30 }))
})

test("platinum and bronze score 0.3 and 0, and equal times never give NaN", () => {
  const times = { platinum: 17, bronze: 30 }
  assert.ok(Math.abs(calculateScore(14, 17, times) - 0.3) < 1e-9)
  assert.equal(calculateScore(14, 30, times), 0)
  assert.equal(calculateScore(17, 17, times), 1)
})

test("platinum and bronze times are checked before they're saved", () => {
  assert.equal(thresholdProblem(8.25, 15), null)
  assert.equal(thresholdProblem(12.345, 25.001), null)
  assert.ok(thresholdProblem(15, 15))
  assert.ok(thresholdProblem(20, 15))
  assert.ok(thresholdProblem(0, 15))
  assert.ok(thresholdProblem(null, 15))
  assert.ok(thresholdProblem(12.3456, 15))
  assert.ok(thresholdProblem(12, Infinity))
})

test("trial names are tidied and kept to plain characters", () => {
  assert.equal(normalizeTrialName("  Rust   Belt "), "Rust Belt")
  for (const name of ["Rust Belt", "Trial 2", "King's Row", "A-1"]) assert.equal(trialNameProblem(name), null, name)
  for (const name of ["", "A", "../admin", "a/b", "50%", "-Dash", "x".repeat(41)]) assert.ok(trialNameProblem(name), name)
})

test("the trial times migration sets the same times as schema.sql, for every trial", () => {
  const migration = new Map(
    [...read("migrations/0028_trial_times.sql").matchAll(/platinum_time = ([\d.]+), bronze_time = ([\d.]+) WHERE name = '([^']+)';/g)].map(
      ([, platinum, bronze, name]) => [name, `${platinum}/${bronze}`]
    )
  )
  const schema = new Map(
    [...read("schema.sql").matchAll(/\('([^']+)', 'active', .* 1, \d+, ([\d.]+), ([\d.]+)\)/g)].map(
      ([, name, platinum, bronze]) => [name, `${platinum}/${bronze}`]
    )
  )
  assert.equal(migration.size, 28)
  assert.deepEqual([...migration].sort(), [...schema].sort())
})
