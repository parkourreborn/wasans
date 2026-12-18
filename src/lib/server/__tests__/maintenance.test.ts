import test from "node:test"
import assert from "node:assert/strict"
import {
  MAINTENANCE_MESSAGE_MAX_LENGTH,
  isMaintenanceExempt,
  parseMaintenanceSettings,
  serviceKeyFromRequest,
} from "@/lib/maintenance"

test("sign-in, video callbacks, health and the page itself stay open during maintenance", () => {
  for (const path of [
    "/v2/auth/discord/start",
    "/v2/auth/refresh",
    "/v2/auth/me",
    "/v2/internal/submission-videos/abc",
    "/v2/health",
    "/maintenance",
    "/images/logo-mark.png",
    "/icon.png",
  ]) {
    assert.equal(isMaintenanceExempt(path), true, path)
  }
})

test("pages and the public API are frozen during maintenance", () => {
  for (const path of ["/", "/leaderboard", "/admin/site", "/v2/trials", "/v2/submissions", "/v2/admin/flags/maintenance_mode", "/v2/healthz", "/maintenance/x", "/v2/authx"]) {
    assert.equal(isMaintenanceExempt(path), false, path)
  }
})

test("service keys are read from a bearer token or the bot's key headers", () => {
  assert.equal(serviceKeyFromRequest(new Headers({ authorization: "Bearer abc " })), "abc")
  assert.equal(serviceKeyFromRequest(new Headers({ "x-api-key": "k1" })), "k1")
  assert.equal(serviceKeyFromRequest(new Headers({ "x-bot-api-key": "k2" })), "k2")
  assert.equal(serviceKeyFromRequest(new Headers({ authorization: "Basic abc" })), null)
  assert.equal(serviceKeyFromRequest(new Headers()), null)
})

test("maintenance settings are cleaned and checked", () => {
  assert.deepEqual(parseMaintenanceSettings({ message: "  Moving   servers \n", eta: 1_800_000_000 }), { message: "Moving servers", eta: 1_800_000_000 })
  assert.deepEqual(parseMaintenanceSettings({ message: "   ", eta: null }), { message: null, eta: null })
  assert.deepEqual(parseMaintenanceSettings({ message: null, eta: null }), { message: null, eta: null })
  assert.ok("error" in parseMaintenanceSettings({ message: "x".repeat(MAINTENANCE_MESSAGE_MAX_LENGTH + 1), eta: null }))
  assert.ok("error" in parseMaintenanceSettings({ message: 5, eta: null }))
  assert.ok("error" in parseMaintenanceSettings({ message: null, eta: "tomorrow" }))
  assert.ok("error" in parseMaintenanceSettings({ message: null, eta: 1.5 }))
  assert.ok("error" in parseMaintenanceSettings({ message: null }))
  assert.ok("error" in parseMaintenanceSettings(null))
})
