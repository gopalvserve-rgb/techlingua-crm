-- 146 — FB-2026-038 (client, re-opened 7 Dec 2026).
--
-- He was shown the exam fee on the row on 7 Dec (FB-2026-047) and answered:
--     "then how to collect exam fee there are no any option to collect exam fee, if we collect
--      exam fee 10000 it deducts partial from planed installment so make option to collect
--      seprat exam fee."
--
-- He is right twice over:
--   1. A receipt is applied to the enrolment's INSTALMENT schedule (oldest-due first), so money
--      taken for the exam fee was eating the course-fee instalments — the plan then said a
--      instalment was paid when the student had only paid the exam board.
--   2. `FeeService.collect` capped a payment at `net_fee_minor - paid`, i.e. the COURSE fee only,
--      while every screen's Due is `net + exam - paid`. So once the course fee was fully paid the
--      exam fee could not be collected at all: the desk was told "already paid in full" with
--      ₹10,000 still showing as due.
--
-- So a receipt now says WHAT it is for. `purpose` is the whole change:
--   · 'course_fee' (the default, and what every existing receipt is) — capped at the course fee
--     outstanding and applied to the instalment schedule exactly as before.
--   · 'exam_fee' — capped at the exam fee outstanding and NOT applied to any instalment.
--
-- Nothing is backfilled or recomputed: every receipt ever issued was against the course fee, which
-- is what the default says, so no printed receipt and no balance changes meaning. The total due is
-- still (net + exam) - sum(all receipts); this only decides which of the two halves a payment pays
-- and whether an instalment is credited.

ALTER TABLE fee_receipt
  ADD COLUMN IF NOT EXISTS purpose VARCHAR(16) NOT NULL DEFAULT 'course_fee';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fee_receipt_purpose_chk') THEN
    ALTER TABLE fee_receipt
      ADD CONSTRAINT fee_receipt_purpose_chk CHECK (purpose IN ('course_fee', 'exam_fee'));
  END IF;
END $$;

-- The exam-fee outstanding is read per enrolment on every collect (inside the row lock) and on
-- every enrolment list, so the split sum gets an index to stand on.
CREATE INDEX IF NOT EXISTS fee_receipt_enrolment_purpose_idx
  ON fee_receipt (enrolment_id, purpose) WHERE deleted_at IS NULL;
