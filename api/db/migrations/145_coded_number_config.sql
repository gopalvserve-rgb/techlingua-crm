-- 145 — FB-2026-037 (client, re-opened 6 Dec 2026).
--
-- He was told on 6 Dec that Student ID, Roll Number and Enrolment Number are NOT on the
-- Administration › Settings › Numbering series screen — they are built from his own master codes
-- as <CODE>-<YEAR>-<NNN> — and was offered them there as a request of its own. He answered:
--     "YES i want this i dont want year in any series so make it editable"
--
-- So the three CODE-based identifiers get the one thing `number_series` rows have always had: a row
-- on that screen. The code itself still comes from the master (course / vertical / centre) — that is
-- the whole point of the format and he has not asked to change it. What is configurable is
-- EVERYTHING ELSE the format decides:
--   · include_year — whether <YEAR> appears at all. OFF gives DCH016-001 instead of DCH016-2026-001.
--   · padding      — how many digits the serial carries (3 today: 001).
--
-- DEFAULTS KEEP TODAY'S BEHAVIOUR EXACTLY (include_year = true, padding = 3). Nothing changes until
-- he switches it off on the screen: numbers already issued are never touched, and the 028
-- calendar_sync rule is respected — there is no second place to edit this.
--
-- The COUNTER: `coded_number_seq` is keyed (org, scope, code, YEAR), so dropping the year from the
-- printed number without changing the counter would restart at 001 every January and mint a number
-- that looks like one already given out. With the year off, allocation therefore uses the reserved
-- year bucket 0 — one counter per (scope, code) for ever — and seeds it above the highest serial
-- that code has ever issued in any year. Nothing to backfill here: the service seeds lazily, so an
-- org that never turns the year off never grows a single row.

CREATE TABLE IF NOT EXISTS coded_number_config (
  org_id       BIGINT      NOT NULL,
  scope        VARCHAR(20) NOT NULL,   -- 'student' | 'roll' | 'enrolment'
  include_year BOOLEAN     NOT NULL DEFAULT TRUE,
  padding      INT         NOT NULL DEFAULT 3,
  updated_by   BIGINT      NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, scope),
  CONSTRAINT coded_number_config_scope_chk CHECK (scope IN ('student', 'roll', 'enrolment')),
  CONSTRAINT coded_number_config_padding_chk CHECK (padding BETWEEN 0 AND 12)
);
