import { NotificationEventService } from './notification-event.service';

/**
 * FB-2026-005 (b) (Md Alam, 24 Nov 2026, chased 3 Dec) — "that whatever template I have to send,
 * that template will be shown here … that template should also be shown here."
 *
 * Notification Events listed only `message_template` rows, while SMS actually goes out on the
 * DLT-approved templates in `sms_template` (fire() prefers them — the gateway will not deliver
 * anything else). The list query now carries every DLT template registered for the event, ON or
 * OFF, so the screen can show what really goes out and what is switched off.
 */
describe('Notification Events — the DLT SMS templates come back with the event', () => {
  let sql = '';
  const svc = new NotificationEventService(
    {
      one: async () => ({ id: '1' }),
      query: async (q: string) => { sql = q; return []; },
    } as any,
    {} as any, {} as any,
  );

  beforeAll(async () => { await svc.list(); });

  it('aggregates sms_template rows onto each event', () => {
    expect(sql).toContain('FROM sms_template st');
    expect(sql).toContain('AS sms_dlt');
  });

  it('carries each one as a name WITH its on/off state (the old string dropped the state)', () => {
    expect(sql).toContain("json_build_object('id', st.id, 'name', st.name, 'active', st.is_active)");
    expect(sql).not.toContain('string_agg(st.name');
  });

  it('INACTIVE templates come back too — "switched off" is the answer to "why is nothing sent"', () => {
    const sub = sql.slice(sql.indexOf('FROM sms_template st'), sql.indexOf('AS sms_dlt'));
    expect(sub).toContain('st.deleted_at IS NULL');
    expect(sub).not.toContain('st.is_active\n');          // no `AND st.is_active` filter
    expect(sub).not.toMatch(/AND\s+st\.is_active/);
  });

  it('a deleted template is still excluded', () => {
    expect(sql).toMatch(/FROM sms_template st[\s\S]*st\.deleted_at IS NULL/);
  });

  it('the first-lead special case is kept: new_lead_created also matches lead_created', () => {
    expect(sql).toContain("ARRAY['new_lead_created','lead_created']");
  });

  it('Email and WhatsApp still resolve their names from message_template', () => {
    expect(sql).toContain('LEFT JOIN message_template te ON te.id = c.email_template_id');
    expect(sql).toContain('LEFT JOIN message_template tw ON tw.id = c.whatsapp_template_id');
  });
});
