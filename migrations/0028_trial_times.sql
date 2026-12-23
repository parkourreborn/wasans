-- Moves every trial's platinum and bronze time out of the code
-- (src/lib/trials.ts) and into the trials table, so trials can be added and
-- their times changed on /admin/trials without a deploy.
-- Only adds two columns and fills them in; no existing column or row is
-- touched. The values are the ones the code had when this was written.
--
-- Run this BEFORE deploying the code that goes with it (the site that is
-- live now ignores the new columns, the new one can't score without them):
--   wrangler d1 execute wasans --remote --file=migrations/0028_trial_times.sql
-- Running it twice is safe: the second run stops at the first ALTER, so it
-- can't put old times back over ones changed since.

ALTER TABLE trials ADD COLUMN platinum_time REAL;
ALTER TABLE trials ADD COLUMN bronze_time REAL;

UPDATE trials SET platinum_time = 10.5, bronze_time = 25 WHERE name = 'Crystal';
UPDATE trials SET platinum_time = 12.5, bronze_time = 70 WHERE name = 'Genesis';
UPDATE trials SET platinum_time = 12.5, bronze_time = 30 WHERE name = 'Glass';
UPDATE trials SET platinum_time = 10.75, bronze_time = 25 WHERE name = 'Riser';
UPDATE trials SET platinum_time = 18, bronze_time = 40 WHERE name = 'Solar';
UPDATE trials SET platinum_time = 10.5, bronze_time = 24 WHERE name = 'Vestibule';
UPDATE trials SET platinum_time = 20, bronze_time = 250 WHERE name = 'Cardinal';
UPDATE trials SET platinum_time = 12, bronze_time = 25 WHERE name = 'Celsius';
UPDATE trials SET platinum_time = 14, bronze_time = 35 WHERE name = 'Circulation';
UPDATE trials SET platinum_time = 16.5, bronze_time = 32 WHERE name = 'Flow';
UPDATE trials SET platinum_time = 12.5, bronze_time = 35 WHERE name = 'Martyr';
UPDATE trials SET platinum_time = 25, bronze_time = 40 WHERE name = 'Neon Bold';
UPDATE trials SET platinum_time = 16.5, bronze_time = 40 WHERE name = 'Sawdust';
UPDATE trials SET platinum_time = 12, bronze_time = 25 WHERE name = 'Ascension';
UPDATE trials SET platinum_time = 32.5, bronze_time = 90 WHERE name = 'Concrete Canyon';
UPDATE trials SET platinum_time = 17, bronze_time = 30 WHERE name = 'Faith';
UPDATE trials SET platinum_time = 8.25, bronze_time = 15 WHERE name = 'Gale';
UPDATE trials SET platinum_time = 17, bronze_time = 35 WHERE name = 'Grip';
UPDATE trials SET platinum_time = 14, bronze_time = 25 WHERE name = 'Thread';
UPDATE trials SET platinum_time = 21.5, bronze_time = 32 WHERE name = 'Turbine';
UPDATE trials SET platinum_time = 13, bronze_time = 30 WHERE name = 'Needle';
UPDATE trials SET platinum_time = 23, bronze_time = 35 WHERE name = 'Umbrel';
UPDATE trials SET platinum_time = 19.5, bronze_time = 50 WHERE name = 'Depot';
UPDATE trials SET platinum_time = 13.5, bronze_time = 30 WHERE name = 'Flame';
UPDATE trials SET platinum_time = 17.5, bronze_time = 29 WHERE name = 'Ironsing';
UPDATE trials SET platinum_time = 14.5, bronze_time = 27 WHERE name = 'Monoxide';
UPDATE trials SET platinum_time = 18.5, bronze_time = 35 WHERE name = 'Rust Belt';
UPDATE trials SET platinum_time = 13, bronze_time = 22 WHERE name = 'Wisp';
