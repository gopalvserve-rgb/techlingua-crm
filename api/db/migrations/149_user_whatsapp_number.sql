-- 149 — FB-2026-076 (client, 16 Dec 2026, Administration › Notification Settings):
--
--   "the email of WhatsApp will also be sent — so where will we set the email of WhatsApp? …
--    assign user, academic admin, academic coordinator, accountant, branch manager — where will we
--    set their WhatsApp number? … whenever we create a user, then the WhatsApp number there … it
--    will be a base, it will be easy … here there is an email, contact number for the leads, it
--    will go in this space, you will have to make it in the same section."
--
-- Staff WhatsApp alerts were sent to the user's LOGIN mobile (`user.phone`), which is the only
-- number a user record carried for them. A user can now have a separate WhatsApp number
-- (Users › Edit user › WhatsApp Number, beside Contact Number for Leads); the WhatsApp channel
-- uses it and falls back to the login mobile when it is empty, so nothing changes for anyone
-- until it is filled in.
--
-- Nothing is sent by this migration: the WhatsApp channel is still governed by the notification
-- matrix exactly as before.

ALTER TABLE "user" ADD COLUMN IF NOT EXISTS whatsapp_phone VARCHAR(24) NULL;
