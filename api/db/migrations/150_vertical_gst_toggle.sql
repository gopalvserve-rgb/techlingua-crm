-- 150 — FB-2026-082 (client, 18 Dec 2026, Administration › Fee Invoice Builder):
--
--   "GST is our by default, whether we click it or not … C GST is done, S GST is done, I GST is
--    done … 50,000 is the total amount … now look, here the grand total is 59,000, 18% GST is
--    automatically added. Whether we have turned off the GST — if it is off, then it should not
--    be calculated. When we want, the branch in which we will do GST on; if it is off, then GST
--    should not be calculated. Then please fix it once."
--
-- Every fee invoice raised from an enrolment carried a HARD-CODED `gst_pct: 18` on each line
-- (invoices/invoice.service.ts), and there was no switch anywhere in the product to turn it off.
-- An institute that is not registered, or a vertical that does not bill with tax, had no way to
-- raise an invoice whose total is simply the fee.
--
-- GST is now a property of the VERTICAL — the same place its GSTIN, its legal name and its
-- billing address already live (085), and the same granularity the client asked for ("the branch
-- in which we will do GST on"). Administration › Verticals › Edit.
--
--   · gst_enabled  — FALSE means no CGST / SGST / IGST is computed on this vertical's invoices
--                    and the grand total is the taxable value. Defaults TRUE.
--   · gst_pct      — the rate its invoice lines default to. Defaults 18.
--
-- NOTHING CHANGES FOR ANY EXISTING INVOICE. The defaults are exactly today's behaviour (on, 18%),
-- issued invoices are never recomputed (their numbers are stored on the invoice itself), and no
-- row is rewritten by this migration.

ALTER TABLE vertical ADD COLUMN IF NOT EXISTS gst_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE vertical ADD COLUMN IF NOT EXISTS gst_pct     NUMERIC(6,3) NOT NULL DEFAULT 18
  CHECK (gst_pct >= 0 AND gst_pct <= 100);
