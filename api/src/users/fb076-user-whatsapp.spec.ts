import { BadRequestException } from '@nestjs/common';
import { UsersService } from './users.service';
import { CHANNELS } from '../notifications/notifier.service';

/**
 * FB-2026-076 (Md Alam, 16 Dec 2026, Administration › Notification Settings):
 *
 *   "the email of WhatsApp will also be sent — so where will we set the email of WhatsApp? how
 *    will we set it? assign user … academic admin, academic coordinator, accountant, branch
 *    manager — where will we set their email? where will we set their WhatsApp number? … I feel
 *    that whenever we create a user, then the WhatsApp number there … it will be a base, it will
 *    be easy … here there is an email, contact number for the leads — it will go in this space,
 *    you will have to make it in the same section."
 *
 * A user record carried one number, the login mobile, and that is where every staff WhatsApp
 * alert went. It now carries a WhatsApp number of its own (migration 149), beside the FB-2026-004
 * contact number, and the WhatsApp channel prefers it.
 *
 * NOT in here, and not built: the per-event SMS text and the vertical-wise SENDER WhatsApp /
 * email he asks for later in the same recording. Both decide what actually leaves the system and
 * from which number — they are with the owner.
 */
describe('FB-2026-076 (ii) — a WhatsApp number on the user record', () => {
  it('is optional, trimmed, and checked the same way the contact number is', () => {
    expect(UsersService.whatsappPhone('')).toBeNull();
    expect(UsersService.whatsappPhone(null)).toBeNull();
    expect(UsersService.whatsappPhone('  +91 98100 00011 ')).toBe('+91 98100 00011');
    expect(() => UsersService.whatsappPhone('12345')).toThrow(BadRequestException);
    expect(() => UsersService.whatsappPhone('9810000011000000')).toThrow(BadRequestException);
  });

  describe('the WhatsApp channel sends to it, and falls back to the login mobile', () => {
    const wa = CHANNELS.find((c) => c.key === 'whatsapp')!;
    const sms = CHANNELS.find((c) => c.key === 'sms')!;
    const email = CHANNELS.find((c) => c.key === 'email')!;
    const ctx = (row: unknown) => {
      const queue = jest.fn(async () => undefined);
      return {
        queue,
        ctx: { db: { one: jest.fn(async () => row) }, orgId: 1, messaging: { queue } } as never,
      };
    };
    const msg = { userId: 7, type: 'system' as const, title: 'New Lead' };

    it('uses whatsapp_phone when the user has one', async () => {
      const { queue, ctx: c } = ctx({ email: 'a@b.in', mobile: '+919810000011', wa: '+919899999999', name: 'Arman' });
      await wa.send(msg, c);
      expect(queue).toHaveBeenCalledWith(expect.objectContaining({ channel: 'whatsapp', to: '+919899999999' }));
    });

    it('falls back to the login mobile while it is empty — nothing changes for anyone today', async () => {
      const { queue, ctx: c } = ctx({ email: 'a@b.in', mobile: '+919810000011', wa: null, name: 'Arman' });
      await wa.send(msg, c);
      expect(queue).toHaveBeenCalledWith(expect.objectContaining({ to: '+919810000011' }));
    });

    it('does not divert SMS or email to it', async () => {
      const row = { email: 'a@b.in', mobile: '+919810000011', wa: '+919899999999', name: 'Arman' };
      const s = ctx(row); await sms.send(msg, s.ctx);
      expect(s.queue).toHaveBeenCalledWith(expect.objectContaining({ channel: 'sms', to: '+919810000011' }));
      const e = ctx(row); await email.send(msg, e.ctx);
      expect(e.queue).toHaveBeenCalledWith(expect.objectContaining({ channel: 'email', to: 'a@b.in' }));
    });

    it('a user with no number at all is simply not reachable, not an error', async () => {
      const { queue, ctx: c } = ctx({ email: null, mobile: null, wa: null, name: 'Arman' });
      await expect(wa.send(msg, c)).resolves.toBeUndefined();
      expect(queue).not.toHaveBeenCalled();
    });

    it('reads the column that exists — whatsapp_phone on "user" (DEF-S6-01 class)', async () => {
      const one: jest.Mock = jest.fn(async () => ({ email: null, mobile: '+919810000011', wa: null, name: 'Arman' }));
      await wa.send(msg, { db: { one }, orgId: 1, messaging: { queue: jest.fn() } } as never);
      const sql = String(one.mock.calls[0]![0]);
      expect(sql).toContain('whatsapp_phone AS wa');
      expect(sql).toContain('phone AS mobile');
      expect(sql).not.toMatch(/,\s*mobile\b/);          // never a bare `mobile` column
      expect(sql).not.toMatch(/SELECT\s+mobile\b/);
    });
  });
});
