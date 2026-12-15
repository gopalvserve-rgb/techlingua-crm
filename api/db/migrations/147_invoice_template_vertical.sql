-- 147 — FB-2026-034 (f), client re-opened 14 Dec 2026: "what about the fee invoice? complete the
-- fee invoice builder".
--
-- His point (e) was one "create new template" that makes templates BRANCH-WISE AND VERTICAL-WISE,
-- and (f) is "then the same thing for the fee INVOICE, not only the receipt". The document builder
-- (137) has had branch / vertical / course scope since it was built; the fee-invoice builder (131)
-- never got past the BRANCH. So an institute running two verticals out of one branch — which is
-- exactly how Vikaspuri runs British College of Language and Insta Infotech — could not give each
-- vertical its own invoice design: the branch template was the finest it could cut, and whichever
-- vertical was billed, the same header printed. That is the same complaint as FB-2026-068 (a),
-- one screen along.
--
-- So: a vertical level on the invoice template, between the branch and nothing.
--   · NULL vertical  = the template applies to the whole branch (every template today)
--   · a vertical     = it applies to that vertical only, and beats the branch template for it
-- Resolution at issue time is most-specific-first: vertical › branch › organisation.
--
-- Nothing is backfilled. Every existing template keeps vertical_id NULL, which means exactly what
-- it meant before this migration, so no invoice already issued and no template already published
-- changes what it prints.

ALTER TABLE invoice_template
  ADD COLUMN IF NOT EXISTS vertical_id BIGINT NULL REFERENCES vertical(id);

-- one DEFAULT per scope — the scope now has a vertical in it (was: org + branch only)
DROP INDEX IF EXISTS uq_invoice_template_default;
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_template_default
  ON invoice_template (org_id, COALESCE(branch_id, 0), COALESCE(vertical_id, 0))
  WHERE is_default AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_invoice_template_scope
  ON invoice_template (branch_id, vertical_id) WHERE deleted_at IS NULL;
