/**
 * CONVERT TO STUDENT — the shared modal used by the lead sheet AND the leads list (⋮).
 *
 * It is IDEMPOTENT by design: on open it asks the API whether this lead is already a
 * student and, if so, shows the existing record instead of offering to make a second one.
 * Converting POSTs /students/convert, which creates the student from the lead and moves
 * the lead to its pipeline's WON stage (server-side). A leaf module — imports nothing that
 * imports it — so both the sheet and the list can use it without an import cycle.
 */
import { useEffect, useState } from 'react';
import { api } from './api';
import { Ic } from './icons';
import { toast, useRef_ } from './refdata';
import { MasterQuickAdd } from './forms';
import { enrolDiscount, fmtINR, EnrolDiscountType } from './money';

interface ExistingStudent { id: number; student_no: string; customer_no?: string | null; full_name: string; status: string }

type LevelDiscType = 'amount' | 'percent';
/** A convert row's course selection, with an optional per-level discount (dev/110). */
interface ConvRow {
  vertical_id: string; course_id: string; course_type: string; fee: string; disc_type: EnrolDiscountType; disc_value: string;
  levels: string[]; disc_scope: 'overall' | 'level'; level_disc: Record<string, { type: LevelDiscType; value: string }>;
  /** client 11 Nov 2026 — Training Mode master name */
  training_mode?: string;
}
const newRow = (o: Partial<ConvRow> = {}): ConvRow =>
  ({ vertical_id: '', course_id: '', course_type: '', fee: '', disc_type: 'none', disc_value: '', levels: [], disc_scope: 'overall', level_disc: {}, ...o });

export function ConvertStudentModal({ leadId, leadName, onDone, onClose, onOpenJourney }: {
  leadId: number; leadName?: string; onDone?: () => void; onClose: () => void;
  onOpenJourney?: (studentId: number, studentNo?: string, name?: string) => void;
}) {
  const ref = useRef_();
  const [loading, setLoading] = useState(true);
  const [existing, setExisting] = useState<ExistingStudent | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [lead, setLead] = useState<any>(null);
  // Multi-course rows: each is a {vertical → course (→ levels, fee, discount)} selection. Item 1 +
  // batch 2: a course WITH levels lets you pick one or more; the fee auto-sums from them.
  const [rows, setRows] = useState<ConvRow[]>([]);
  const [rowLevels, setRowLevels] = useState<Record<number, any[]>>({}); // row index -> the course's master levels
  const [result, setResult] = useState<any>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [byLead, ld] = await Promise.all([
          api.get<{ student: ExistingStudent | null }>(`/students/by-lead/${leadId}`).catch(() => ({ student: null })),
          api.get<any>(`/leads/${leadId}`).catch(() => null),
        ]);
        if (!live) return;
        setExisting(byLead?.student ?? null);
        setLead(ld);
        // seed one row from the lead's own vertical + course (editable / removable).
        const v = ld?.vertical_id ? String(ld.vertical_id) : '';
        const cid = ld?.course_id ? String(ld.course_id) : '';
        const course = cid ? (ref.courses ?? []).find((c: any) => Number(c.id) === Number(cid)) : null;
        const fee = course ? String((course.meta as any)?.fee ?? '') : '';
        setRows([newRow({ vertical_id: v, course_id: cid, fee })]);
        if (cid) fetchLevels(0, cid);
      } catch (e) { if (live) setErr((e as Error).message); }
      finally { if (live) setLoading(false); }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadId]);

  const branchId = lead?.branch_id ? Number(lead.branch_id) : null;
  const verticals = (ref.verticals ?? []).filter((v: any) => branchId == null || Number(v.branch_id) === branchId);
  const coursesFor = (vid: string) => (ref.courses ?? []).filter((c: any) =>
    !vid || String((c.meta as any)?.vertical_id ?? '') === String(vid));

  const setRow = (i: number, patch: Partial<ConvRow>) =>
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const addRow = () => setRows((rs) => [...rs, newRow()]);
  const removeRow = (i: number) => setRows((rs) => rs.filter((_, idx) => idx !== i));
  // Fetch a course's levels (batch 2). A course WITH levels drives its fee from the selection.
  const fetchLevels = (i: number, cid: string) => {
    api.get<any[]>(`/courses/${cid}/levels`).then((ls) => setRowLevels((m) => ({ ...m, [i]: ls ?? [] }))).catch(() => setRowLevels((m) => ({ ...m, [i]: [] })));
  };
  // Choosing a course prefills the fee from the Course master (editable) + loads its levels.
  const chooseCourse = (i: number, cid: string) => {
    const course = (ref.courses ?? []).find((c: any) => Number(c.id) === Number(cid));
    setRow(i, { course_id: cid, fee: course ? String((course.meta as any)?.fee ?? '') : '',
      course_type: course ? String((course.meta as any)?.course_type ?? '') : '', levels: [] });
    setRowLevels((m) => ({ ...m, [i]: [] }));
    if (cid) fetchLevels(i, cid);
  };
  // The selected level objects of a row (course_level_id + fee), and their summed fee (paise).
  const selLevelObjs = (i: number) => (rowLevels[i] ?? []).filter((l: any) => (rows[i]?.levels ?? []).includes(String(l.code)));
  const rowGrossMinor = (i: number) => {
    const sel = selLevelObjs(i);
    if (sel.length) return sel.reduce((s: number, l: any) => s + Number(l.fee_minor || 0), 0);
    return Math.round(Number(rows[i]?.fee || 0) * 100);
  };
  const toggleLevel = (i: number, code: string, on: boolean) =>
    setRow(i, { levels: on ? [...(rows[i]?.levels ?? []), code] : (rows[i]?.levels ?? []).filter((c) => c !== code) });
  const setLevelDisc = (i: number, code: string, patch: Partial<{ type: LevelDiscType; value: string }>) => {
    const cur = rows[i]?.level_disc?.[code] ?? { type: 'amount' as LevelDiscType, value: '' };
    setRow(i, { level_disc: { ...(rows[i]?.level_disc ?? {}), [code]: { ...cur, ...patch } } });
  };
  // Per-level discount (paise), from the row's per-level {type,value}, clamped to the level fee.
  const perLevelDiscMinor = (i: number, l: any) => {
    const ld = rows[i]?.level_disc?.[String(l.code)];
    const t: LevelDiscType = ld?.type || 'amount';
    const raw = t === 'percent' ? Number(ld?.value || 0) : Math.round(Number(ld?.value || 0) * 100);
    const { discount_minor } = enrolDiscount(Number(l.fee_minor || 0), t, raw);
    return discount_minor;
  };
  // A row's discount + net. Level scope sums per-level discounts; overall uses the row discount.
  const rowMoney = (i: number) => {
    const gross = rowGrossMinor(i); const r = rows[i];
    if (selLevelObjs(i).length && r.disc_scope === 'level') {
      const disc = selLevelObjs(i).reduce((s: number, l: any) => s + perLevelDiscMinor(i, l), 0);
      return { gross, discount_minor: disc, net_minor: gross - disc };
    }
    const val = r.disc_type === 'percent' ? Number(r.disc_value || 0) : Math.round(Number(r.disc_value || 0) * 100);
    const { discount_minor, net_minor } = enrolDiscount(gross, r.disc_type, val);
    return { gross, discount_minor, net_minor };
  };

  // Training Mode: what the user picked, else the lead's own, else the course's default mode.
  const rowMode = (r: ConvRow): string => {
    if (r.training_mode !== undefined) return r.training_mode;
    const lm = lead?.custom?.training_mode ?? lead?.training_mode;
    if (lm) return String(lm);
    const c = (ref.courses as any[]).find((x) => String(x.id) === String(r.course_id));
    return String((c?.meta as any)?.mode ?? '');
  };
  const validRows = rows.filter((r) => r.course_id);
  const convert = async () => {
    setErr(''); setBusy(true);
    try {
      const courses = validRows.map((r) => {
        const idx = rows.indexOf(r);
        const sel = selLevelObjs(idx);
        const gross = rowGrossMinor(idx);
        const levelScope = sel.length > 0 && r.disc_scope === 'level';
        return {
          vertical_id: r.vertical_id ? Number(r.vertical_id) : undefined,
          course_id: Number(r.course_id),
          course_type: r.course_type || undefined,
          training_mode: rowMode(r) || undefined,
          fee_minor: gross || (r.fee !== '' ? Math.round(Number(r.fee) * 100) : undefined),
          discount_type: r.disc_type,
          discount_value: r.disc_type === 'percent' ? Number(r.disc_value || 0)
            : r.disc_type === 'amount' ? Math.round(Number(r.disc_value || 0) * 100) : 0,
          // batch 2 + dev/110: a level-course sends its selected levels[]; the discount is either
          // OVERALL (on the summed total) or LEVEL-wise (each level carries its own type/value). ONE
          // enrolment covers them, Total = Σ level fees. A no-level course omits levels.
          ...(sel.length ? {
            levels: sel.map((l: any) => ({
              course_level_id: Number(l.id), code: String(l.code), fee_minor: Number(l.fee_minor || 0),
              ...(levelScope ? { discount_type: (r.level_disc?.[String(l.code)]?.type || 'amount'), discount_value: Number(r.level_disc?.[String(l.code)]?.value || 0) } : {}),
            })),
            discount_scope: levelScope ? 'level' : 'overall',
          } : {}),
        };
      });
      const r = await api.post<any>('/students/convert', { lead_id: leadId, courses });
      if (r?.already) {
        toast(`Already a student (${r.customer_no ?? r.student_no ?? ''})`);
        onDone?.(); onClose(); return;
      }
      setResult(r);
      const held = (r?.enrolments ?? []).filter((e: any) => e.status === 'pending_approval').length;
      toast(held
        ? `Converted to student ${r?.customer_no ?? r?.student_no ?? ''}. ${held} enrolment(s) wait for approval in Enrolment Approvals.`
        : `Converted to student ${r?.customer_no ?? r?.student_no ?? ''} — ${(r?.enrolments?.length ?? 0)} course enrollment(s) created, lead marked WON`);
      onDone?.();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const money = (m: number) => '₹' + (Number(m ?? 0) / 100).toLocaleString('en-IN');

  return (
    <div className="add-scrim" style={{ zIndex: 320 }}>
      <div className="add-modal" style={{ width: result ? 560 : 820, maxWidth: '96vw' }}>
        <div className="ah">
          <h3><Ic k="students" />Convert to Student</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody" style={{ fontSize: 13 }}>
          {loading ? (
            <div className="empty-note">Checking…</div>
          ) : result ? (
            <div data-testid="convert-result">
              <div className="notice" style={{ marginBottom: 10 }}>
                <Ic k="check" />
                <div><b>{leadName || 'Lead'}</b> converted to student{' '}
                  <b className="mono">{result.customer_no ?? result.student_no}</b>. The lead is marked <b>WON</b>.</div>
              </div>
              <b style={{ fontSize: 12 }}>Course enrollments created — Admission Journey started</b>
              <div style={{ marginTop: 6 }}>
                {(result.enrolments ?? []).map((e: any) => (
                  <div key={e.id} className="notice" style={{ marginBottom: 6, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                    <Ic k="grid" />
                    <div>
                      <div><b>{e.course_name}</b>{e.course_type ? <> · <span className="ttag">{e.course_type}</span></> : null} · <span className="mono">{e.enrolment_no}</span> · {money(e.net_fee_minor)}</div>
                      {e.status === 'pending_approval' ? (
                        <div className="sub" style={{ fontSize: 12, color: 'var(--amber)' }} data-testid="convert-pending">
                          <b>Waiting for approval</b> ({(e.pending_steps ?? []).join(', ')}). An approver decides in Performance &amp; Conversion › Enrolment Approvals.
                        </div>
                      ) : (
                        <div className="sub" style={{ fontSize: 12 }}>
                          Admission stage: <b>Course Selected</b> — awaiting Payment → Invoice → Approval → Confirmation → Admit
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {(!result.enrolments || result.enrolments.length === 0) && (
                  <div className="empty-note">No extra course selected — the student was linked to its existing enrolment (if any).</div>
                )}
              </div>
            </div>
          ) : existing ? (
            <div className="notice">
              <Ic k="check" />
              <div><b>{existing.full_name}</b> is already a student
                {' '}(<b className="mono">{existing.customer_no ?? existing.student_no}</b>, {existing.status}).
                A lead converts to a student once.</div>
            </div>
          ) : (
            <div>
              <div style={{ marginBottom: 10 }}>
                Convert <b>{leadName || 'this lead'}</b> to a student. The student carries the lead's
                name, phone, email, branch{lead?.branch_name ? <> (<b>{lead.branch_name}</b>)</> : null} and Lead Counsellor.
                Pick <b>one or more courses</b> — each becomes a separate course enrollment, and you can mix
                <b> different verticals</b>.
              </div>
              <b style={{ fontSize: 12 }}>Courses to enroll</b>
              {/* client 31 Oct (9): one card per course with full-width, labelled fields. The old
                  6-column table squeezed the selects to "BCL_\" and "— Cou" in a 620px dialog. */}
              {rows.map((r, i) => {
                const m = rowMoney(i);
                const perLevel = selLevelObjs(i).length > 0 && r.disc_scope === 'level';
                return (
                  <div key={i} className="card" style={{ padding: 12, marginTop: 8 }} data-testid={`conv-row-${i}`}>
                    <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}>
                      <b style={{ fontSize: 12 }}>Course {i + 1}</b>
                      {rows.length > 1 && (
                        <button className="btn sm" style={{ marginLeft: 'auto' }} title="Remove this course" onClick={() => removeRow(i)}><Ic k="x" />Remove</button>
                      )}
                    </div>
                    <div className="form-grid">
                      <div className="fld">
                        <label htmlFor={`conv-v-${i}`}>Vertical</label>
                        <select id={`conv-v-${i}`} className="ainp" data-testid={`conv-vertical-${i}`} value={r.vertical_id}
                          onChange={(e) => setRow(i, { vertical_id: e.target.value, course_id: '', fee: '' })}>
                          <option value="">— Choose vertical —</option>
                          {verticals.map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}
                        </select>
                      </div>
                      <div className="fld">
                        <label htmlFor={`conv-c-${i}`}>Course <span className="star">*</span></label>
                        <MasterQuickAdd type="course" onAdded={(row) => chooseCourse(i, String(row.id))} />
                        <select id={`conv-c-${i}`} className="ainp" data-testid={`conv-course-${i}`} value={r.course_id}
                          onChange={(e) => chooseCourse(i, e.target.value)}>
                          <option value="">{coursesFor(r.vertical_id).length ? '— Choose course —' : '— No course in this vertical yet —'}</option>
                          {coursesFor(r.vertical_id).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      </div>
                      {/* dev/143 (item 6) — Course Type on the enrolment (course_type master #186);
                          defaults from the picked course, editable, persisted on the enrolment. */}
                      <div className="fld">
                        <label htmlFor={`conv-ct-${i}`}>Course type</label>
                        <select id={`conv-ct-${i}`} className="ainp" data-testid={`conv-coursetype-${i}`}
                          value={r.course_type} onChange={(e) => setRow(i, { course_type: e.target.value })}>
                          <option value="">— Course type —</option>
                          {(ref.courseTypes ?? []).map((ct: any) => <option key={ct.id} value={ct.id}>{ct.name}</option>)}
                        </select>
                      </div>
                      {/* client 11 Nov 2026 — Training Mode (Training Mode master) per course */}
                      <div className="fld">
                        <label htmlFor={`conv-tm-${i}`}>Training mode</label>
                        <select id={`conv-tm-${i}`} className="ainp" data-testid={`conv-trainingmode-${i}`}
                          value={rowMode(r)} onChange={(e) => setRow(i, { training_mode: e.target.value })}>
                          <option value="">—</option>
                          {((ref as any).trainings ?? []).map((m: any) => <option key={m.id} value={m.name}>{m.name}</option>)}
                          {rowMode(r) && !((ref as any).trainings ?? []).some((m: any) => m.name === rowMode(r)) ? <option value={rowMode(r)}>{rowMode(r)}</option> : null}
                        </select>
                      </div>
                      <div className="fld">
                        <label htmlFor={`conv-f-${i}`}>Fee (₹)</label>
                        <input id={`conv-f-${i}`} className="ainp" type="number" value={selLevelObjs(i).length ? String(rowGrossMinor(i) / 100) : r.fee}
                          disabled={selLevelObjs(i).length > 0}
                          onChange={(e) => setRow(i, { fee: e.target.value })} placeholder="0" data-testid={`conv-fee-${i}`} />
                        {selLevelObjs(i).length > 0 && <div className="fhint">Sum of the selected levels.</div>}
                      </div>
                      {(rowLevels[i] ?? []).length > 0 && (
                        <div className="fld span2" data-testid={`conv-levels-${i}`}>
                          <label>Levels (select one or more)</label>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            {(rowLevels[i] ?? []).map((l: any) => {
                              const code = String(l.code); const on = (r.levels ?? []).includes(code);
                              return (
                                <label key={code} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, flexWrap: 'wrap' }} data-testid={`conv-level-${i}-${code}`}>
                                  <input type="checkbox" checked={on} onChange={(e) => toggleLevel(i, code, e.target.checked)} data-testid={`conv-level-cb-${i}-${code}`} />
                                  <b>{code}</b>{l.label && l.label !== code ? <span className="sub">{l.label}</span> : null}
                                  <span className="mono" style={{ marginLeft: 'auto' }}>{fmtINR(Number(l.fee_minor || 0))}</span>
                                  {perLevel && on && (
                                    <>
                                      <select className="ainp" style={{ width: 60 }} value={r.level_disc?.[code]?.type || 'amount'}
                                        onChange={(e) => setLevelDisc(i, code, { type: e.target.value as LevelDiscType })} data-testid={`conv-level-disctype-${i}-${code}`}>
                                        <option value="amount">₹</option>
                                        <option value="percent">%</option>
                                      </select>
                                      <input className="ainp" type="number" style={{ width: 90 }} value={r.level_disc?.[code]?.value || ''}
                                        placeholder={(r.level_disc?.[code]?.type || 'amount') === 'percent' ? '%' : '₹'}
                                        onChange={(e) => setLevelDisc(i, code, { value: e.target.value })} data-testid={`conv-level-disc-${i}-${code}`} />
                                      <span className="sub" data-testid={`conv-level-net-${i}-${code}`}>Net {fmtINR(Number(l.fee_minor || 0) - perLevelDiscMinor(i, l))}</span>
                                    </>
                                  )}
                                </label>
                              );
                            })}
                            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginTop: 2 }}>
                              <input type="checkbox" checked={r.disc_scope === 'level'} onChange={(e) => setRow(i, { disc_scope: e.target.checked ? 'level' : 'overall' })} data-testid={`conv-level-scope-${i}`} />
                              <span className="sub">Discount per level (otherwise one discount on the total)</span>
                            </label>
                          </div>
                        </div>
                      )}
                      <div className="fld">
                        <label htmlFor={`conv-dt-${i}`}>Discount</label>
                        {perLevel ? (
                          <span className="sub" style={{ fontSize: 12 }} data-testid={`conv-disc-perlevel-${i}`}>Set per level above</span>
                        ) : (
                          <div style={{ display: 'flex', gap: 6 }}>
                            <select id={`conv-dt-${i}`} className="ainp" style={{ width: 110 }} value={r.disc_type}
                              onChange={(e) => setRow(i, { disc_type: e.target.value as EnrolDiscountType, disc_value: '' })} data-testid={`conv-disc-type-${i}`}>
                              <option value="none">None</option>
                              <option value="amount">₹ Amount</option>
                              <option value="percent">% Percent</option>
                            </select>
                            <input className="ainp" type="number" value={r.disc_value} disabled={r.disc_type === 'none'} aria-label="Discount value"
                              onChange={(e) => setRow(i, { disc_value: e.target.value })} placeholder="0" data-testid={`conv-disc-value-${i}`} />
                          </div>
                        )}
                      </div>
                      <div className="fld">
                        <label>Net fee</label>
                        <div className="ainp mono" style={{ display: 'flex', alignItems: 'center' }} data-testid={`conv-net-${i}`}
                          title={`Total ${fmtINR(m.gross)} · Discount ${fmtINR(m.discount_minor)}`}>
                          {fmtINR(m.net_minor)}{m.discount_minor > 0 ? <span className="sub" style={{ marginLeft: 8 }}>after {fmtINR(m.discount_minor)} off</span> : null}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
              <button className="btn" style={{ marginTop: 8 }} data-testid="conv-add-course" onClick={addRow}>
                <Ic k="plus" />Add another course
              </button>
            </div>
          )}
          {err && <div className="form-err" style={{ marginTop: 8 }}>{err}</div>}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>{(existing || result) ? 'Close' : 'Cancel'}</button>
          {!loading && !existing && !result && (
            <button className="btn primary" data-testid="convert-submit" disabled={busy || validRows.length === 0} onClick={convert}>
              <Ic k="students" />{busy ? 'Converting…' : `Convert${validRows.length ? ` (${validRows.length} course${validRows.length === 1 ? '' : 's'})` : ''}`}
            </button>
          )}
          {result && onOpenJourney && (
            <button className="btn primary" data-testid="open-journey" onClick={() => { onOpenJourney(Number(result.id), result.student_no, leadName); onClose(); }}>
              <Ic k="grid" />Open Admission Journey
            </button>
          )}
          {existing && onOpenJourney && (
            <button className="btn primary" onClick={() => { onOpenJourney(Number(existing.id), existing.student_no, existing.full_name); onClose(); }}>
              <Ic k="grid" />Open Admission Journey
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * BULK CONVERT TO STUDENTS — the Leads-list multi-select action.
 *
 * Confirms how many leads will be converted, then POSTs /students/bulk-convert { ids }.
 * The server reuses the SAME single-convert per lead (own transaction each) so mapping,
 * dedupe, scope and the lead-WIN side effect are identical to the one-at-a-time path;
 * each lead carries its OWN branch/vertical/course/owner (no shared picker needed). One
 * bad lead never rolls back the others. On completion it shows a per-lead summary
 * (converted / skipped "already converted" / failed with reason).
 */
interface BulkConvertResult {
  converted: Array<{ lead_id: number; student_id: number; student_no: string }>;
  skipped: Array<{ lead_id: number; reason: string; student_id?: number }>;
  failed: Array<{ lead_id: number; error: string }>;
  counts: { requested: number; converted: number; skipped: number; failed: number };
}

export function BulkConvertStudentsModal({ ids, onDone, onClose }: {
  ids: number[]; onDone?: () => void; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState<BulkConvertResult | null>(null);

  const run = async () => {
    setErr(''); setBusy(true);
    try {
      const r = await api.post<BulkConvertResult>('/students/bulk-convert', { ids });
      setResult(r);
      const c = r?.counts;
      toast(`Converted ${c?.converted ?? 0} of ${c?.requested ?? ids.length} — `
        + `${c?.skipped ?? 0} skipped, ${c?.failed ?? 0} failed`, (c?.failed ?? 0) > 0);
      onDone?.();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim" style={{ zIndex: 320 }}>
      <div className="add-modal" style={{ width: 480 }}>
        <div className="ah">
          <h3><Ic k="students" />Convert to students</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody" style={{ fontSize: 13 }}>
          {!result ? (
            <div>
              Convert the <b>{ids.length}</b> selected lead{ids.length === 1 ? '' : 's'} to
              students? Each becomes a student record from its own lead (name, phone, email,
              branch, vertical, course, Lead Counsellor) and its lead is marked <b>WON</b>. Leads already
              converted are skipped (no duplicate student). Enrolments, if any, are linked.
            </div>
          ) : (
            <div data-testid="bulk-convert-result">
              <div className="notice" style={{ marginBottom: 10 }}>
                <Ic k="check" />
                <div><b>{result.counts.converted}</b> converted ·
                  {' '}<b>{result.counts.skipped}</b> skipped ·
                  {' '}<b>{result.counts.failed}</b> failed
                  {' '}(of {result.counts.requested}).</div>
              </div>
              {result.skipped.length > 0 && (
                <div style={{ marginBottom: 8 }}>
                  <b style={{ fontSize: 12 }}>Skipped</b>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {result.skipped.map((s) => (
                      <li key={s.lead_id}>Lead #{s.lead_id} — {s.reason}</li>
                    ))}
                  </ul>
                </div>
              )}
              {result.failed.length > 0 && (
                <div style={{ marginBottom: 8 }}>
                  <b style={{ fontSize: 12, color: 'var(--red)' }}>Failed</b>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {result.failed.map((f) => (
                      <li key={f.lead_id}>Lead #{f.lead_id} — {f.error}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          {err && <div className="form-err" style={{ marginTop: 8 }}>{err}</div>}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>{result ? 'Close' : 'Cancel'}</button>
          {!result && (
            <button className="btn primary" disabled={busy} onClick={run}>
              <Ic k="students" />{busy ? 'Converting…' : `Convert ${ids.length} to students`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
