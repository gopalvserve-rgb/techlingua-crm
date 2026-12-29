/**
 * REVENUE + COLLECTION REPORTS (Phase 3 Batch 4).
 *
 *  RevenueScreen         — the two views of revenue: COLLECTION (money in, net of approved
 *                          refunds) and ACCRUAL (fee billed/earned = enrolment net fee
 *                          recognised). Period + branch/vertical/course/counsellor/mode.
 *  CollectionReportsScreen — daily / monthly / branch / vertical / course / counsellor /
 *                          payment-mode collections with totals, exportable to Excel / CSV /
 *                          PDF (values not ids) and a Tally-importable XML export.
 *
 * India-first: ₹ (fmtINR), IST, DateRange. FULL list treatment on the report list.
 */
import { useContext, useEffect, useState } from 'react';
import { Ic } from './icons';
import { Cell, Kpis, TableCard } from './renderer';
import { useFetch, useRef_ } from './refdata';
import { useAuth } from './auth';
import { useScope } from './scope';
import { FilterMulti, ScreenCtx } from './dyn';
import { DonutChart } from './charts';
import { DateRange, DateRangeValue, navRange } from './daterange';
import { fmtINR } from './money';
import { ListActions, downloadObjectsCsv } from './listtools';

const open = (path: string) => { window.open(`/api${path}`, '_blank', 'noopener'); };
const asOpts = (vals: Array<[string, string]>) => vals.map(([id, name]) => ({ id, name }));

function scopeQs(range: DateRangeValue, branches: number[], verticals: number[]): URLSearchParams {
  const qs = new URLSearchParams();
  if (range.from) qs.set('from', range.from);
  if (range.to) qs.set('to', range.to);
  if (branches.length) qs.set('branch_ids', branches.join(','));
  if (verticals.length) qs.set('vertical_ids', verticals.join(','));
  return qs;
}

/* ==================================================================== */
/*  REVENUE — collection vs accrual                                     */
/* ==================================================================== */

const COLLECTION_DIMS = asOpts([['day', 'Day'], ['month', 'Month'], ['branch', 'Branch'], ['vertical', 'Vertical'], ['course', 'Course'], ['counsellor', 'Counsellor'], ['mode', 'Payment mode']]);
const ACCRUAL_DIMS = asOpts([['day', 'Day'], ['month', 'Month'], ['branch', 'Branch'], ['vertical', 'Vertical'], ['course', 'Course'], ['counsellor', 'Counsellor']]);

export function RevenueScreen() {
  const ref = useRef_();
  const { scope: gScope } = useScope();
  const [tick, setTick] = useState(0);
  const [view, setView] = useState<'collection' | 'accrual'>('collection');
  const [groupBy, setGroupBy] = useState('vertical');
  // FB-2026-031 - opened from a Finance Dashboard card, this list starts on that card's period.
  const [range, setRange] = useState<DateRangeValue>(navRange);
  const [fBranches, setFBranches] = useState<number[]>(gScope.branches ?? []);
  const [fVerticals, setFVerticals] = useState<number[]>(gScope.verticals ?? []);
  const after = () => setTick((t) => t + 1);

  const dims = view === 'accrual' ? ACCRUAL_DIMS : COLLECTION_DIMS;
  const gb = dims.some((d) => d.id === groupBy) ? groupBy : 'vertical';
  const base = scopeQs(range, fBranches, fVerticals);
  const ov = useFetch<any>(`/revenue/overview?${base.toString()}`, [`ov~${base.toString()}~${tick}`]);
  const detQs = new URLSearchParams(base); detQs.set('view', view); detQs.set('group_by', gb);
  const det = useFetch<any>(`/revenue?${detQs.toString()}`, [`det~${detQs.toString()}~${tick}`]);
  const o = ov.data;
  const rows: any[] = det.data?.rows ?? [];

  return (
    <>
      <Kpis items={[
        { lab: 'Gross collected', val: o ? fmtINR(o.collection.totals.gross_minor) : '—', ic: 'rupee' },
        { lab: 'Refunds', val: o ? fmtINR(o.collection.totals.refunds_minor) : '—', ic: 'bolt' },
        { lab: 'Net collected', val: o ? fmtINR(o.collection.totals.net_minor) : '—', ic: 'check' },
        { lab: 'Accrued (billed)', val: o ? fmtINR(o.accrual.totals.accrual_minor) : '—', ic: 'list' },
      ]} />
      <div className="filters" style={{ marginBottom: 12 }}>
        <div className="seg">
          <button className={`seg-btn ${view === 'collection' ? 'on' : ''}`} onClick={() => { setView('collection'); }}>Collection</button>
          <button className={`seg-btn ${view === 'accrual' ? 'on' : ''}`} onClick={() => { setView('accrual'); }}>Accrual</button>
        </div>
        <label className="fchip"><Ic k="list" />
          <select value={gb} onChange={(e) => setGroupBy(e.target.value)} style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--text)', font: 'inherit' }}>
            {dims.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <FilterMulti label="Branch" icon="branch" value={fBranches} options={(ref.branches ?? []) as any} onChange={setFBranches} />
        <FilterMulti label="Vertical" icon="ops" value={fVerticals} options={(ref.verticals ?? []) as any} onChange={setFVerticals} />
        <DateRange value={range} onChange={setRange} idPrefix="rev-dr" />
      </div>
      <TableCard fill title={view === 'collection' ? 'Collection (money received, net of refunds)' : 'Accrual (fee billed / earned)'} icon="rupee"
        more={<ListActions onExport={() => downloadObjectsCsv('revenue.csv', rows.map((r) => (view === 'collection'
          ? { group: r.label, gross: (r.gross_minor / 100).toFixed(2), refunds: (r.refunds_minor / 100).toFixed(2), net: (r.net_minor / 100).toFixed(2), receipts: r.receipts_n }
          : { group: r.label, accrued: (r.accrual_minor / 100).toFixed(2), enrolments: r.enrolments })))} onRefresh={after} />}
        cols={view === 'collection' ? [dims.find((d) => d.id === gb)?.name ?? 'Group', 'Gross', 'Refunds', 'Net collected', 'Receipts'] : [dims.find((d) => d.id === gb)?.name ?? 'Group', 'Accrued', 'Enrolments']}
        empty="No revenue in this period."
        rows={rows.map((r): Cell[] => view === 'collection'
          ? [r.label, { mono: fmtINR(r.gross_minor) }, { mono: fmtINR(r.refunds_minor) }, { mono: fmtINR(r.net_minor) }, String(r.receipts_n)]
          : [r.label, { mono: fmtINR(r.accrual_minor) }, String(r.enrolments)])} />
    </>
  );
}

/* ==================================================================== */
/*  COLLECTION REPORTS + TALLY EXPORT                                   */
/* ==================================================================== */

const REPORT_DIMS = asOpts([['day', 'Daily'], ['month', 'Monthly'], ['branch', 'By branch'], ['vertical', 'By vertical'], ['course', 'By course'], ['counsellor', 'By counsellor'], ['mode', 'By payment mode']]);

/**
 * FB-2026-085 (Md Alam, 20 Dec 2026, 62 s, with his own mock-up attached) — "here we have to put
 * some columns: gross collected, refunds, fresh collected, fees collected, net collected … and we
 * have made a KPI card … all KPI cards should be filterable — filterable means CLICKABLE. Click
 * from there and see the full list."
 *
 * FRESH vs DUE is his own rule, given on 24 Dec when asked: the first payment at admission (the
 * down payment or the first instalment, whichever came first) is Fresh; everything after it on
 * that enrolment is Due Fee Collection. The server decides it per receipt — see
 * `FIRST_RECEIPT_LATERAL` in revenue.service.ts — so this screen only draws it.
 *
 * "Clickable" is read as he said it — **see the full list**: a card opens Fee Receipts for the
 * same period, narrowed to that card's receipts (Fresh / Due / a payment mode), rather than
 * re-filtering a table of totals that has no rows to hide.
 */
export function CollectionReportsScreen() {
  const { can } = useAuth();
  const ref = useRef_();
  const screen = useContext(ScreenCtx);
  const { scope: gScope } = useScope();
  const [tick, setTick] = useState(0);
  const [dimension, setDimension] = useState('day');
  // FB-2026-031 - opened from a Finance Dashboard card, this list starts on that card's period.
  const [range, setRange] = useState<DateRangeValue>(navRange);
  const [fBranches, setFBranches] = useState<number[]>(gScope.branches ?? []);
  const [fVerticals, setFVerticals] = useState<number[]>(gScope.verticals ?? []);
  /**
   * FB-2026-085 — "here you have to put search option, date wise." The date part was already
   * here (DateRange); this is the search. It is typed here and applied on the server, so the
   * cards, the donut, the table and the Excel / PDF / CSV exports all narrow together — a
   * printed report always matches what was on the screen. Debounced, because every keystroke
   * would otherwise re-run a grouped report over every receipt in the period.
   */
  const [qText, setQText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(qText.trim()), 300); return () => clearTimeout(t); }, [qText]);
  const after = () => setTick((t) => t + 1);

  const base = scopeQs(range, fBranches, fVerticals);
  if (q) base.set('q', q);
  const qs = new URLSearchParams(base); qs.set('dimension', dimension);
  const rep = useFetch<any>(`/collection-reports?${qs.toString()}`, [`${qs.toString()}~${tick}`]);
  const rows: any[] = rep.data?.rows ?? [];
  const totals = rep.data?.totals;
  const dimName = REPORT_DIMS.find((d) => d.id === dimension)?.name ?? 'Group';

  const exportFile = (format: string) => { const q = new URLSearchParams(qs); q.set('format', format); open(`/collection-reports/export?${q.toString()}`); };
  const tally = () => open(`/collection-reports/tally?${base.toString()}`);

  // FB-2026-085 — a card opens Fee Receipts on the SAME period and scope, narrowed to its own
  // receipts. `go` is undefined in a bare unit render, so the card simply does nothing there.
  const openReceipts = (split?: 'fresh' | 'due') => screen?.go?.('finance', 'collection', {
    from: range.from, to: range.to,
    branch_ids: fBranches.length ? fBranches.join(',') : undefined,
    vertical_ids: fVerticals.length ? fVerticals.join(',') : undefined,
    // FB-2026-085 — the search travels with the card, so the list that opens is the same set
    // of receipts the number was counted from.
    q: q || undefined,
    split,
  });
  /** A card's share of gross, as his mock-up shows it ("78.31%"); blank when there is nothing. */
  const pct = (part?: number) => {
    const g = totals?.gross_minor ?? 0;
    return g > 0 && part != null ? `${((part * 100) / g).toFixed(2)}%` : undefined;
  };

  return (
    <>
      <div className="page-actions">
        {can('collection_report.export') && <button className="btn ghost" onClick={() => exportFile('xlsx')}><Ic k="export" />Excel</button>}
        {can('collection_report.export') && <button className="btn ghost" onClick={() => exportFile('pdf')}><Ic k="doc" />PDF</button>}
        {can('collection_report.export') && <button className="btn primary" onClick={tally}><Ic k="export" />Tally export (XML)</button>}
      </div>
      <Kpis items={[
        { lab: 'Gross collected', val: totals ? fmtINR(totals.gross_minor) : '—', ic: 'rupee', onClick: () => openReceipts(), navLabel: 'Gross collected — open the receipts behind it' },
        { lab: 'Refunds', val: totals ? fmtINR(totals.refunds_minor) : '—', ic: 'bolt' },
        { lab: 'Net collected', val: totals ? fmtINR(totals.net_minor) : '—', ic: 'check', hint: 'Gross collected less approved refunds' },
        { lab: 'Receipts', val: String(totals?.receipts_n ?? 0), ic: 'list', onClick: () => openReceipts(), navLabel: 'Receipts — open the full list' },
      ]} />
      {/* FB-2026-085 — the Fresh / Due split, as his mock-up draws it: the two amounts with their
          share of gross and their receipt count, and the Collection Split donut beside them. */}
      <Kpis cols={2} items={[
        { lab: 'Fresh Collection', val: totals ? fmtINR(totals.fresh_minor) : '—', ic: 'students',
          hint: `Current term / new fee collection · ${totals?.fresh_n ?? 0} receipt${totals?.fresh_n === 1 ? '' : 's'}`,
          tag: pct(totals?.fresh_minor), onClick: () => openReceipts('fresh'),
          navLabel: 'Fresh Collection — open those receipts' },
        { lab: 'Due Fee Collection', val: totals ? fmtINR(totals.due_minor) : '—', ic: 'clock',
          hint: `Collection of pending (previous due) fees · ${totals?.due_n ?? 0} receipt${totals?.due_n === 1 ? '' : 's'}`,
          tag: pct(totals?.due_minor), onClick: () => openReceipts('due'),
          navLabel: 'Due Fee Collection — open those receipts' },
      ]} />
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="card-head"><h3><Ic k="rupee" />Collection Split</h3></div>
        <div className="card-pad">
          <DonutChart ariaLabel="Collection split — fresh against due fee collection" fmt={fmtINR}
            data={[{ label: 'Fresh Collection', value: totals?.fresh_minor ?? 0 }, { label: 'Due Fee Collection', value: totals?.due_minor ?? 0 }]} />
        </div>
      </div>
      <div className="filters" style={{ marginBottom: 12 }}>
        <label className="fchip"><Ic k="list" />
          <select value={dimension} onChange={(e) => setDimension(e.target.value)} style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--text)', font: 'inherit' }}>
            {REPORT_DIMS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        {/* FB-2026-085 — "here you have to put search option, date wise." */}
        <label className="fchip" style={{ minWidth: 230 }}><Ic k="search" />
          <input value={qText} onChange={(e) => setQText(e.target.value)} data-testid="crep-search"
            aria-label="Search collections by student, receipt number, reference or mobile number"
            placeholder="Search student / receipt no / reference / mobile"
            style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--text)', font: 'inherit', width: '100%' }} />
          {qText ? <button className="icon-btn sm" title="Clear the search" aria-label="Clear the search"
            onClick={() => setQText('')}><Ic k="x" /></button> : null}
        </label>
        <FilterMulti label="Branch" icon="branch" value={fBranches} options={(ref.branches ?? []) as any} onChange={setFBranches} />
        <FilterMulti label="Vertical" icon="ops" value={fVerticals} options={(ref.verticals ?? []) as any} onChange={setFVerticals} />
        <DateRange value={range} onChange={setRange} idPrefix="crep-dr" />
      </div>
      <TableCard fill title={`Collection report — ${dimName}`} icon="rupee"
        more={<ListActions onExport={() => downloadObjectsCsv('collection-report.csv', rows.map((r) => ({
          group: r.label, gross: (r.gross_minor / 100).toFixed(2),
          fresh: (r.fresh_minor / 100).toFixed(2), due: (r.due_minor / 100).toFixed(2),
          refunds: (r.refunds_minor / 100).toFixed(2), net: (r.net_minor / 100).toFixed(2), receipts: r.receipts_n,
        })))} onRefresh={after} />}
        cols={[dimName, 'Gross collected', 'Fresh collection', 'Due fee collection', 'Refunds', 'Net collected', 'Receipts']}
        empty={q ? `No collections in this period match “${q}”.` : 'No collections in this period.'}
        rows={rows.map((r): Cell[] => [
          r.label, { mono: fmtINR(r.gross_minor) }, { mono: fmtINR(r.fresh_minor) }, { mono: fmtINR(r.due_minor) },
          { mono: fmtINR(r.refunds_minor) }, { mono: fmtINR(r.net_minor) }, String(r.receipts_n),
        ])} />
    </>
  );
}
