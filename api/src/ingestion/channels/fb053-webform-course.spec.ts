import { courseFromMessage, buildCourseKeyMap, lookupCourse } from '../../courses/course-match';
import { pairsToPayload } from './providers';

/**
 * FB-2026-053 (Md Alam, 7 Dec 2026) and FB-2026-066 (11 Dec, chasing it) — the webform leads
 * from his own website arrive without the COURSE:
 *
 *   "this is the campaign BCL webform, Insta webform … it is coming from here, this is my
 *    personal website, it fills up the form from there, then it is integrated through webhook.
 *    Details are coming today, but THIS COURSE IS NOT COMING … why is this course not coming?
 *    Then display the course here as well."
 *
 * On 11 Dec he found where it does land: "it is in the lead's ACTIVITY — lead capture, program
 * site, English language … Spanish language".
 *
 * The live payloads on his two webform channels (read-only check, 13 Dec) say why — there is no
 * course field in them at all:
 *   {"MOBILE":"+91…","SENDER_NAME":"Kanak","SENDER_EMAIL":"…","QUERY_MESSAGE":"German Language"}
 *   {"MOBILE":"+91…","SENDER_NAME":"Rajeev Giri","SENDER_EMAIL":"…","QUERY_MESSAGE":" | Course: SAP FICO"}
 * QUERY_MESSAGE is the enquiry message, so the course he typed became the lead's note — and its
 * activity row — and nothing else. It is now read back out of the message.
 */
describe('FB-2026-053 / 066 — the course inside the enquiry message', () => {
  it('takes a LABELLED course out of the message (his Insta webform)', () => {
    expect(courseFromMessage(' | Course: SAP S/4HANA FICO')).toBe('SAP S/4HANA FICO');
    expect(courseFromMessage('Course : Advanced Excel With AI')).toBe('Advanced Excel With AI');
    expect(courseFromMessage('Program - German')).toBe('German');
    expect(courseFromMessage('Interested in: Python Programming')).toBe('Python Programming');
  });

  it('takes a message that IS a course name (his BCL webform)', () => {
    expect(courseFromMessage('German Language')).toBe('German Language');
    expect(courseFromMessage('English Language')).toBe('English Language');
    expect(courseFromMessage('Spoken English Classes')).toBe('Spoken English Classes');
    expect(courseFromMessage('Diploma in French Language')).toBe('Diploma in French Language');
  });

  it('leaves a real message alone — it is still just the note', () => {
    expect(courseFromMessage('Please call me in the evening.')).toBeNull();
    expect(courseFromMessage('I want to know the fees and the timings')).toBeNull();
    expect(courseFromMessage('')).toBeNull();
    expect(courseFromMessage(null)).toBeNull();
    // a whole paragraph that happens to end in the word "course" is not a course name
    expect(courseFromMessage('My daughter has finished school and she is looking for a course.')).toBeNull();
  });

  it('the webform payload now carries a course — and the note is untouched', () => {
    const bcl = pairsToPayload(Object.entries({
      MOBILE: '+917290874685', SENDER_NAME: 'Kanak', SENDER_EMAIL: 'guptakanak329@gmail.com', QUERY_MESSAGE: 'German Language',
    }));
    expect(bcl.full_name).toBe('Kanak');
    expect(bcl.course).toBe('German Language');
    expect(bcl.note).toBe('German Language');            // the message is still the message

    const insta = pairsToPayload(Object.entries({
      MOBILE: '+918178736093', SENDER_NAME: 'Rajeev Giri', SENDER_EMAIL: 'tinku.mk123@gmail.com', QUERY_MESSAGE: ' | Course: SAP FICO',
    }));
    expect(insta.course).toBe('SAP FICO');
  });

  it('a form that DOES send a course field still wins — nothing is overridden', () => {
    const p = pairsToPayload(Object.entries({
      name: 'Riya', phone: '+919811234567', course: 'Spanish Language', message: 'German Language',
    }));
    expect(p.course).toBe('Spanish Language');
  });

  it('what it finds goes through the ordinary master lookup — his live course rows', () => {
    // the Course master as it stands on the live system for Vikaspuri (40) › BCL (38) / Insta (39)
    const rows = [
      { id: 55, name: 'French Language', code: 'FRE', meta: { branch_id: 40, vertical_id: 38 } },
      { id: 60, name: 'German Lnguage', code: 'GER', meta: { branch_id: 40, vertical_id: 38 } },   // (his typo)
      { id: 62, name: 'Spanish Language', code: 'SPA', meta: { branch_id: 40, vertical_id: 38 } },
      { id: 86, name: 'SAP S/4HANA FICO', code: 'SAPFI09', meta: { branch_id: 40, vertical_id: 39 } },
    ];
    const bcl = buildCourseKeyMap(rows, 40, 38);
    expect(lookupCourse(bcl, courseFromMessage('Spanish Language'))).toBe(62);
    expect(lookupCourse(bcl, courseFromMessage('French Language'))).toBe(55);
    // "German Language" does not equal the master's "German Lnguage", so it stays unlinked and
    // shows on the lead as "Lead said: German Language" — and links itself once that is corrected
    expect(lookupCourse(bcl, courseFromMessage('German Language'))).toBeNull();
    const insta = buildCourseKeyMap(rows, 40, 39);
    expect(lookupCourse(insta, courseFromMessage(' | Course: SAP S/4HANA FICO'))).toBe(86);
  });
});
