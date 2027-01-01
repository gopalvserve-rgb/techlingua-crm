/**
 * LIST-AUDIT — the automated equivalent of "check every module for the full list treatment".
 *
 * WHY THIS EXISTS. Multi-select filters were added to Leads but silently NOT to Campaigns and
 * other module lists, despite the standing rule "full list treatment on EVERY list". This test
 * makes that omission a BUILD FAILURE: every registered list screen must render a multi-select
 * filter control (FilterMulti / EnumMulti / a shared ScopeFilters / useBatches picker) plus, where
 * applicable, Export, a Column chooser, Refresh and a Bulk action bar. Add a new list → add it
 * here; drop multi-select from a list → this test goes red.
 *
 * It scans the component's SOURCE (brace-matched slice) for the wiring tokens, so it needs no DOM,
 * no providers and no network mocks — it can never silently pass because a mock hid a missing
 * control.
 */
import { describe, it, expect } from 'vitest';

// Load every module source as a raw string via Vite (no node:fs — keeps the production
// `tsc --noEmit` build green, since it typechecks test files too).
const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> }).glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
// The five controls and the source tokens that prove each is wired.
const TOKENS = {
  multiFilter: /FilterMulti|EnumMulti|ScopeFilters|useBatches/,
  export: /onExport|list-export/,
  refresh: /onRefresh|list-refresh/,
  colChooser: /listKey=|\bfill\b/,       // TableCard column chooser: explicit listKey, or fill+title
  bulkDelete: /useBulkDelete|BulkBar/,
} as const;
type Ctrl = keyof typeof TOKENS;
const ALL: Ctrl[] = ['multiFilter', 'export', 'refresh', 'colChooser', 'bulkDelete'];

/** Brace-match a top-level `function Name(...) { ... }` so nested arrows don't truncate the slice. */
function sliceComponent(src: string, name: string): string | null {
  const m = new RegExp(`(?:export\\s+)?function\\s+${name}\\s*\\(`).exec(src);
  if (!m) return null;
  const open = src.indexOf('{', m.index + m[0].length);
  if (open < 0) return null;
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { if (--depth === 0) return src.slice(m.index, j + 1); }
  }
  return src.slice(m.index);
}

const read = (f: string): string => {
  const src = RAW[`./${f}`];
  if (src == null) throw new Error(`source not found for ${f}`);
  return src;
};

// Capability profiles — the controls each list is EXPECTED to render. A list where a control is
// genuinely N/A (a top-level list with no parent to filter by; a derived/log list you cannot
// bulk-delete) declares a reduced profile, documented per entry — never a silent omission.
const FULL: Ctrl[] = ALL;
const NO_BULK: Ctrl[] = ['multiFilter', 'export', 'refresh', 'colChooser'];  // batch-scoped / derived-from-students
const NO_MULTIFILTER: Ctrl[] = ['export', 'refresh', 'colChooser', 'bulkDelete']; // top-level (search+status only)
const DERIVED: Ctrl[] = ['multiFilter', 'export', 'refresh'];  // computed suggestions / attempt log
const LOG: Ctrl[] = ['export', 'refresh', 'colChooser'];       // audit / error / follow-up feed

// EVERY registered list screen in the app (CRM + ERP). Keep this exhaustive.
const LISTS: Array<{ name: string; file: string; req: Ctrl[] }> = [
  // ---- CRM hierarchy + core ----
  { name: 'LeadsAll', file: 'dyn.tsx', req: NO_BULK },       // Leads has its own bulk action bar (transfer/reassign/pause)
  { name: 'Campaigns', file: 'dyn.tsx', req: FULL },         // client's explicit example
  { name: 'Verticals', file: 'dyn.tsx', req: FULL },
  { name: 'Pipelines', file: 'dyn.tsx', req: FULL },
  { name: 'Sources', file: 'dyn.tsx', req: FULL },
  { name: 'Courses', file: 'dyn.tsx', req: FULL },
  { name: 'Users', file: 'dyn.tsx', req: FULL },
  { name: 'Branches', file: 'dyn.tsx', req: NO_MULTIFILTER },
  { name: 'StudentsList', file: 'dyn.tsx', req: FULL },
  { name: 'BatchesList', file: 'dyn.tsx', req: NO_BULK },
  { name: 'Followups', file: 'dyn.tsx', req: NO_BULK }, // client UAT Aug 2026 — now full multi-select filter treatment like Leads
  { name: 'Audit', file: 'dyn.tsx', req: LOG },
  { name: 'ErrorLogs', file: 'dyn.tsx', req: LOG },
  // ---- Performance & Conversion · Quotations (FB-2026-103, 1 Jan 2027) ----
  // It was missing from this list entirely, which is why it could sit on the generic
  // auto-filter with no serial column, no tick boxes and no row actions and nothing went red.
  { name: 'Quotations', file: 'sprint5.tsx', req: FULL },
  // ---- Finance · GST Invoices (Phase 3) ----
  { name: 'InvoicesScreen', file: 'invoices.tsx', req: FULL },
  // ---- Finance · Discount Master (dev/103) ----
  { name: 'DiscountMaster', file: 'discountmaster.tsx', req: FULL },
  // ---- Finance · Payment Plans + Fee Dues (Phase 3 Batch 2) ----
  { name: 'PaymentPlansScreen', file: 'paymentplans.tsx', req: FULL },
  // ---- Finance · Online Payments (Phase 3 Batch 3 — Razorpay) ----
  { name: 'PaymentsScreen', file: 'payments.tsx', req: FULL },
  // FeeDues is a DERIVED, read-only ageing VIEW — a "due" is cleared by collecting the
  // payment, never deleted — so it carries every control EXCEPT bulk-delete (declared).
  { name: 'FeeDuesScreen', file: 'paymentplans.tsx', req: NO_BULK },
  // ---- Finance · Refunds (Phase 3 Batch 4) ----
  { name: 'RefundsScreen', file: 'refunds.tsx', req: FULL },
  // Collection Reports is a grouped, read-only REPORT — you cannot bulk-delete a group —
  // so it carries every control EXCEPT bulk-delete (declared).
  { name: 'CollectionReportsScreen', file: 'revenue.tsx', req: NO_BULK },
  // ---- ERP · Operations ----
  { name: 'CatalogScreen', file: 'operations.tsx', req: FULL },
  { name: 'VendorsScreen', file: 'operations.tsx', req: FULL },
  { name: 'InventoryScreen', file: 'operations.tsx', req: FULL },
  { name: 'AssetsScreen', file: 'operations.tsx', req: FULL },
  { name: 'ProcurementScreen', file: 'operations.tsx', req: FULL },
  // ---- ERP · HR ----
  { name: 'EmployeeDirectoryScreen', file: 'hr.tsx', req: FULL },
  { name: 'StaffAttendanceScreen', file: 'hr.tsx', req: FULL },
  { name: 'LeavesScreen', file: 'hr.tsx', req: FULL },
  // ---- ERP · Learning ----
  { name: 'StudyMaterialScreen', file: 'learning.tsx', req: FULL },
  { name: 'CourseContentScreen', file: 'academics-content.tsx', req: FULL },
  { name: 'SyllabusScreen', file: 'academics-content.tsx', req: FULL },
  // ---- Students & Academics · Placement Support (client #14) ----
  { name: 'PlacementsScreen', file: 'placements.tsx', req: FULL },
  { name: 'CertificatesScreen', file: 'learning.tsx', req: FULL },
  { name: 'ReportCardsScreen', file: 'learning.tsx', req: FULL },
  // ---- ERP · Admissions ----
  { name: 'AdmissionsScreen', file: 'admissions.tsx', req: FULL },
  // ---- ERP · Academics (batch-scoped views) ----
  { name: 'AttendanceScreen', file: 'academics.tsx', req: NO_BULK },
  { name: 'TestsScreen', file: 'academics.tsx', req: NO_BULK },
  { name: 'AssignmentsScreen', file: 'academics.tsx', req: NO_BULK },
  // ---- ERP · AI + Support ----
  { name: 'AiIntelligence', file: 'ai.tsx', req: FULL },
  { name: 'SupportTickets', file: 'support.tsx', req: NO_BULK },
  { name: 'TrainingVideosScreen', file: 'supportextras.tsx', req: FULL },
  { name: 'ReleaseNotesScreen', file: 'supportextras.tsx', req: FULL },
  // ---- Students & Academics · Assessments (Batch A — Question Bank) ----
  { name: 'QuestionBankScreen', file: 'assessments.tsx', req: FULL },
  { name: 'QuestionCategoriesScreen', file: 'assessments.tsx', req: FULL },
  // ---- Students & Academics · Assessments (Batch B — Tests / Templates) ----
  { name: 'AssessmentTestsScreen', file: 'assessments.tsx', req: FULL },
  { name: 'AssessmentTemplatesScreen', file: 'assessments.tsx', req: FULL },
  // ---- Students & Academics · Assessments (Batch C — Evaluation Queue) ----
  // Derived evaluation queue (attempts + submissions): multi-filter + export + refresh +
  // column chooser; not bulk-deletable (records of a student's run), so NO_BULK.
  { name: 'AssessmentEvaluationScreen', file: 'assessments.tsx', req: NO_BULK },
  // ---- Students & Academics · Assessments (Batch D — Results / Grading / Certificates) ----
  // Results leaderboard is a DERIVED, per-test read (multi-filter + export + refresh + column
  // chooser; not bulk-deletable), so NO_BULK.
  { name: 'AssessmentResultsScreen', file: 'assessments.tsx', req: NO_BULK },
  { name: 'GradeSchemesScreen', file: 'assessments.tsx', req: FULL },
  { name: 'AssessmentCertificatesScreen', file: 'assessments.tsx', req: FULL },
  // ---- Engagement · Notification Events (fixed 37-event catalog) ----
  // A FIXED catalog of standard events — you configure each event's channels, you never
  // create or delete an event — so it carries every control EXCEPT bulk-delete (declared).
  { name: 'NotificationEvents', file: 'notifevents.tsx', req: NO_BULK },
  // Cross-Sell (client 12 Nov 2026): the two working lists — opportunities (records, with a
  // column chooser) and recommendations (computed) — each carry filters, export and refresh.
  { name: 'OpportunitiesTab', file: 'crosssell.tsx', req: ['multiFilter', 'export', 'refresh', 'colChooser'] },
  { name: 'RecommendationsTab', file: 'crosssell.tsx', req: DERIVED },
];

describe('list-audit — every registered list screen renders the full treatment', () => {
  it('audits a meaningful number of lists', () => {
    expect(LISTS.length).toBeGreaterThanOrEqual(30);
  });

  for (const { name, file, req } of LISTS) {
    it(`${file} · ${name} renders: ${req.join(', ')}`, () => {
      const slice = sliceComponent(read(file), name);
      expect(slice, `list component ${name} not found in ${file}`).toBeTruthy();
      for (const ctrl of req) {
        expect(
          TOKENS[ctrl].test(slice as string),
          `${name} (${file}) is MISSING its "${ctrl}" control — every list must carry the full treatment`,
        ).toBe(true);
      }
    });
  }

  // dev/109 — the two profile sub-lists (Course Enrollment + Fee Receipt Records) live INSIDE
  // StudentDetailModal, not as standalone list screens, so they can't declare a control profile in
  // LISTS above. They still must carry the shared column chooser (colprefs) with per-user, per-list
  // persistence and the 11 client-requested choosable columns. Assert that here.
  it('StudentDetailModal Course Enrollment + Fee Receipt lists carry the shared column chooser', () => {
    // NB: these lists live inside StudentDetailModal, whose object-destructured params defeat the
    // brace-matcher above, so we assert against the whole module source (the tokens are unique to it).
    const src = read('dyn.tsx');
    // Both lists wire the shared chooser (persisted per user, per list key) + a ColumnsButton.
    expect(/useColumnVisibility\('student-course-enrollment'/.test(src)).toBe(true);
    expect(/useColumnVisibility\('student-fee-receipts'/.test(src)).toBe(true);
    expect((src.match(/<ColumnsButton\b/g) || []).length).toBeGreaterThanOrEqual(2);
    // The 11 client-requested choosable columns must be present in both column-label sets.
    const ELEVEN = ['Roll Number', 'Enrolment', 'Branch', 'Vertical', 'Course', 'Level', 'Total Fee', 'Net Fee', 'Fee Plan', 'Due Fee', 'Status'];
    for (const set of ['ENROL_COL_LABELS', 'RECEIPT_COL_LABELS']) {
      const m = new RegExp(`const ${set} = \\[([^\\]]*)\\]`).exec(src);
      expect(m, `${set} not found`).toBeTruthy();
      const body = (m as RegExpExecArray)[1];
      // FB-2026-049 (client, re-opened 7 Dec) — 'Due Fee' is today's balance for the whole
      // course, so on a list of RECEIPTS it printed the same figure on every row; he asked for
      // it off that list, which now carries the locked 'Due After Payment' instead. Course
      // Enrollment / Fee Management still carry 'Due Fee', one number per course.
      const want = set === 'RECEIPT_COL_LABELS' ? ELEVEN.filter((c) => c !== 'Due Fee') : ELEVEN;
      for (const col of want) {
        expect(body.includes(col), `${set} is missing the "${col}" choosable column`).toBe(true);
      }
      if (set === 'RECEIPT_COL_LABELS') expect(body.includes('Due After Payment')).toBe(true);
    }
  });

  // The client's explicit complaint: Campaigns (and the other hierarchy lists) MUST be multi-select.
  it('the hierarchy lists all use a multi-select filter control', () => {
    for (const name of ['Campaigns', 'Verticals', 'Pipelines', 'Sources']) {
      const slice = sliceComponent(read('dyn.tsx'), name) as string;
      expect(/FilterMulti/.test(slice), `${name} must use FilterMulti (multi-select)`).toBe(true);
    }
  });
});
