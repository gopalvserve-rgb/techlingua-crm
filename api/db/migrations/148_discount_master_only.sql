-- 148 — ONE place for discount limits and their approval: the Discount Master.
--
-- Gopal, 16 Dec 2026 (screenshots of Administration › Finance Settings and the Enrolment
-- approvals card): "remove this — only Discount Master would apply everywhere, also Discount
-- Master should apply for enrolment", and "remove this also, put approval in Discount Master,
-- everything should be linked with Discount Master".
--
-- Until now three things limited a discount, and they disagreed:
--   · Finance Settings (finance_setting, mig 045) — a hard 20% org-wide block on quotations,
--     invoices and Add level; finance.override skipped it.
--   · the Discount Master (mig 093) — per branch / vertical / course / level, over the limit
--     held pending for discount.approve holders; used by enrolment, convert and Add enrolment.
--   · the Enrolment approvals step "Discount above threshold" (app_setting, mig 029) — 25%,
--     Branch Manager.
-- From now on only the Discount Master limits a discount, everywhere, and each rule names who
-- may approve going above it.
--
-- Decisions Gopal took (16 Dec):
--   (1) the Finance Settings 20% org-wide limit MOVES into the Discount Master as an
--       "all branches" rule, so no branch loses its limit the moment the old setting stops;
--   (2) the approvers are set PER RULE. NULL = the default list (Branch Manager, Academic
--       Admin, Organization Admin); Super Admin can always approve.
--
-- Nothing is deleted. finance_setting keeps its rows (no longer read); the approval_request
-- rows of the old discount step stay, and the one still pending can still be decided from the
-- Enrolment approvals queue — only NEW enrolments stop being sent there.

-- 1 ------------------------------------------------------------ approvers per rule
ALTER TABLE discount_master ADD COLUMN IF NOT EXISTS approver_roles TEXT[] NULL;
COMMENT ON COLUMN discount_master.approver_roles IS
  'Role names that may approve a discount above this rule. NULL = Branch Manager, Academic Admin, Organization Admin. Super Admin always may.';

-- 2 ------------------------------------- the Finance Settings limits → Discount Master
-- Org-wide row → an "all branches" rule; a per-vertical row → a rule for that vertical.
-- Only rows that actually set a discount limit, and only where the Discount Master has no
-- live rule for exactly that scope already.
INSERT INTO discount_master (org_id, name, branch_id, vertical_id, course_id, course_level_id,
                             max_percent, max_amount_minor, active)
SELECT fs.org_id,
       CASE WHEN fs.vertical_id IS NULL THEN 'All branches (moved from Finance Settings)'
            ELSE COALESCE(v.name, 'Vertical ' || fs.vertical_id) || ' (moved from Finance Settings)' END,
       v.branch_id, fs.vertical_id, NULL, NULL,
       fs.discount_max_pct, fs.discount_max_minor, TRUE
  FROM finance_setting fs
  LEFT JOIN vertical v ON v.id = fs.vertical_id
 WHERE (fs.discount_max_pct IS NOT NULL OR fs.discount_max_minor IS NOT NULL)
   AND NOT EXISTS (
         SELECT 1 FROM discount_master dm
          WHERE dm.org_id = fs.org_id AND dm.deleted_at IS NULL AND dm.active
            AND dm.course_id IS NULL AND dm.course_level_id IS NULL
            AND dm.vertical_id IS NOT DISTINCT FROM fs.vertical_id
            AND (fs.vertical_id IS NOT NULL OR dm.branch_id IS NULL));

-- 3 ------------------------------- the "Discount above threshold" approval step goes
-- Keep every other step (closure) exactly as it is.
UPDATE app_setting
   SET value = jsonb_set(value, '{steps}',
         COALESCE((SELECT jsonb_agg(s) FROM jsonb_array_elements(value->'steps') s WHERE s->>'key' <> 'discount'),
                  '[]'::jsonb))
 WHERE key = 'enrolment_approvals'
   AND value ? 'steps'
   AND EXISTS (SELECT 1 FROM jsonb_array_elements(value->'steps') s WHERE s->>'key' = 'discount');
