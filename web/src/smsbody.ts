/**
 * FB-2026-046 (client, 6 Dec 2026) — "you have set a variable, CBN, callback number …
 * this number is not working … this one is taking the BODY form."
 *
 * What he found: his ACTIVE "BCL New Lead" template has the call-back number written into the
 * DLT-APPROVED TEXT itself — "For any assistance, call +91 9911537041 or visit …" — and only two
 * {#var#} markers. So that SMS can never follow Vertical › Call-back number for leads: the number
 * is part of the wording DLT approved, and DLT rejects any deviation from it, so nothing in the
 * CRM may change it. On the screen it looked exactly like "BCL Lead Assigned", which DOES carry a
 * {#cbn#} marker and does follow the field. Nothing told him the two behave differently.
 *
 * (Checked on the live rows the same day: the marker resolution itself is correct — on a real BCL
 * lead the {#cbn#} marker renders +919911537041, the vertical's call-back number, and the
 * counsellor marker renders that counsellor's own contact number.)
 *
 * So these helpers simply say out loud what a body will do: which numbers are frozen in the
 * approved text, and which markers have nothing chosen to fill them.
 */

/**
 * Phone numbers typed into the approved text itself. An Indian mobile, alone or with its 91
 * country code, written as the DLT portal shows it ("+91 9911537041", "9911537041").
 * A DLT template id, a pincode or a price is not a phone number and is not reported.
 */
export function frozenNumbersIn(body: string): string[] {
  const out: string[] = [];
  // any run that could be a written-out phone number: digits, spaces and dashes, long enough
  for (const raw of String(body ?? '').match(/\+?\d[\d\s-]{7,}\d/g) ?? []) {
    const digits = raw.replace(/\D/g, '');
    const ten = digits.length === 10 ? digits
      : digits.length === 12 && digits.startsWith('91') ? digits.slice(2)
        : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : null;
    if (ten && /^[6-9]\d{9}$/.test(ten)) out.push(raw.trim());
  }
  return out;
}

/** The 1-based positions of markers with no field chosen — the engine renders those blank. */
export function unfilledMarkers(kinds: readonly string[], mapping: readonly string[]): number[] {
  return kinds
    .map((_, i) => (String(mapping[i] ?? '').trim() ? 0 : i + 1))
    .filter((n) => n > 0);
}

/** Does this body have a marker meant for a call-back number? */
export function hasCallbackMarker(kinds: readonly string[]): boolean {
  return kinds.includes('cbn');
}
