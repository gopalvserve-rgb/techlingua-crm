-- 151 — FB-2026-089 (b) (client, 25 Dec 2026, the second half of his recording):
--
--   "Clicking on a create invoice, without any window or pop-up opening in the backend, it
--    automatically creates invoices in its backend … which is a bit odd. Suppose we have given an
--    additional field in invoices. At the time of creation, we have to put something in that
--    additional field … where will we put the additional field? Where will we put the custom
--    field? We are not able to put it. If we click here, then the window will be opened properly
--    … then what will be the additional field? It will be editable here … after that, below
--    invoices, make a place in the right bottom, where the issue or the option of the submit is.
--    So submit it. So this invoice has been generated."
--
-- Asked on 25 Dec whether the window should open every time or only when the template has an
-- additional field switched on, he answered on 25 Dec 12:09 UTC:
--   "yes everytime wheather there is nothing to type."
--
-- The Fee Invoice Builder's "Additional details (custom fields)" section has always been part of
-- the DESIGN: a label and a fixed value, the same on every invoice that template prints. What he
-- wants is to type that value for THIS invoice, at the moment it is created — "there is a
-- commitment with that client or some services or whatever. We need to write something in the
-- additional field."
--
-- So the typed values belong to the invoice, not to the template:
--
--   custom_values — JSONB object, { "<field label>": "<what was typed>" }. Written once when the
--                   invoice is created from the Create Invoice window, and printed in place of
--                   the template's fixed value for the fields whose labels match. NULL (the
--                   default) means nothing was typed and the template's own value prints, so
--                   every invoice already issued is unchanged.
--
-- An ISSUED invoice is a frozen tax document: nothing here lets one be edited afterwards. The
-- column is only ever written on the INSERT that creates the draft.

ALTER TABLE gst_invoice ADD COLUMN IF NOT EXISTS custom_values JSONB NULL;

COMMENT ON COLUMN gst_invoice.custom_values IS
  'FB-2026-089(b): per-invoice values for the template''s Additional Details custom fields, typed in the Create Invoice window. { label: value }. NULL = use the template''s own values.';
