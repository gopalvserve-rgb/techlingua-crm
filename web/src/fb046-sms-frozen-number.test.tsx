/**
 * FB-2026-046 — "this number is not working … this one is taking the BODY form."
 *
 * The bodies below are the live ones (probed on the server, 23 Dec 2026): "BCL New Lead" and
 * "Insta New Lead" carry the call-back number inside the DLT-approved wording, while
 * "BCL Lead Assigned" carries a {#cbn#} marker instead. The screen has to tell them apart.
 */
import { describe, it, expect } from 'vitest';
import { frozenNumbersIn, unfilledMarkers, hasCallbackMarker } from './smsbody';

const BCL_NEW_LEAD =
  'Dear {#var#}, Thank you for your interest in British College of Language. "Approved Training '
  + 'Partner of Medhavi Skills University". We have received your enquiry for {#var#} Course. Our '
  + 'expert will contact you shortly. For any assistance, call +91 9911537041 or visit '
  + 'www.britishcollegeoflanguage.com.';

const BCL_LEAD_ASSIGNED =
  'Dear {#var#}, Thank you for your interest in BCL. Your enquiry for {#var#} Course has been '
  + 'assigned to our Admission Counsellor {#var#}. Our counsellor will contact you shortly. For '
  + 'any assistance, call {#cbn#} or visit www.britishcollegeoflanguage.com.';

const INSTA_NEW_LEAD =
  'Dear {#var#}, thank you for your enquiry for {#var#}. Call +91 8920150908 for any help.';

describe('FB-2026-046 — a number frozen in the DLT-approved text', () => {
  it('finds the number baked into BCL New Lead', () => {
    expect(frozenNumbersIn(BCL_NEW_LEAD)).toEqual(['+91 9911537041']);
  });

  it('finds the number baked into Insta New Lead', () => {
    expect(frozenNumbersIn(INSTA_NEW_LEAD)).toEqual(['+91 8920150908']);
  });

  it('says nothing about a body that uses the {#cbn#} marker instead', () => {
    expect(frozenNumbersIn(BCL_LEAD_ASSIGNED)).toEqual([]);
    expect(hasCallbackMarker(['var', 'var', 'var', 'cbn'])).toBe(true);
  });

  it('a template with a frozen number and no cbn marker is the trap he hit', () => {
    expect(frozenNumbersIn(BCL_NEW_LEAD).length).toBeGreaterThan(0);
    expect(hasCallbackMarker(['var', 'var'])).toBe(false);
  });

  it('reads a bare ten-digit mobile, a 0-prefixed one and a dashed one', () => {
    expect(frozenNumbersIn('call 9911537041 now')).toEqual(['9911537041']);
    expect(frozenNumbersIn('call 09911537041')).toEqual(['09911537041']);
    expect(frozenNumbersIn('call 99115-37041')).toEqual(['99115-37041']);
    expect(frozenNumbersIn('call 91 9911537041')).toEqual(['91 9911537041']);
  });

  it('reads more than one', () => {
    expect(frozenNumbersIn('call 9911537041 or 8506067041')).toHaveLength(2);
  });

  it('does NOT call a DLT template id a phone number', () => {
    expect(frozenNumbersIn('templateid 1777179080420391440')).toEqual([]);
  });

  it('does NOT call a pincode, a price or a year a phone number', () => {
    expect(frozenNumbersIn('A-11 2nd Floor Vikaspuri New Delhi 110018')).toEqual([]);
    expect(frozenNumbersIn('Pay Rs 25000 before 2026')).toEqual([]);
    expect(frozenNumbersIn('Your OTP is 482913')).toEqual([]);
  });

  it('does not treat a landline-looking 11-digit run as a mobile', () => {
    expect(frozenNumbersIn('call 01123456789')).toEqual([]);
  });

  it('is quiet on an empty or marker-only body', () => {
    expect(frozenNumbersIn('')).toEqual([]);
    expect(frozenNumbersIn('Dear {#var#}, your OTP is {#num#}')).toEqual([]);
  });
});

describe('FB-2026-046 — a marker with nothing chosen to fill it', () => {
  it('names the 1-based position of each unfilled marker', () => {
    expect(unfilledMarkers(['var', 'var', 'cbn'], ['name'])).toEqual([2, 3]);
    expect(unfilledMarkers(['var', 'var', 'cbn'], ['name', '', 'callback'])).toEqual([2]);
  });

  it('is empty when every marker has a field', () => {
    expect(unfilledMarkers(['var', 'var', 'var', 'cbn'], ['name', 'course', 'counsellor', 'callback'])).toEqual([]);
  });

  it('is empty when the body has no markers', () => {
    expect(unfilledMarkers([], ['name'])).toEqual([]);
  });
});
