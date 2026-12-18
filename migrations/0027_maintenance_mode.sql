-- Maintenance mode: a switch on the admin Site page that freezes the whole
-- site. Everyone but owners gets the maintenance page, and the public API
-- answers 503 (see src/middleware.ts). The switch is a feature flag; the
-- optional message and expected-back time shown on the page live in
-- site_settings, which is plain key/value text for settings that aren't
-- on/off.
-- Run (after 0026_placeholder_players.sql):
--   wrangler d1 execute wasans --remote --file=migrations/0027_maintenance_mode.sql

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);

INSERT OR IGNORE INTO feature_flags (key, enabled, updated_at) VALUES
  ('maintenance_mode', 0, CAST(strftime('%s', 'now') AS INTEGER));
