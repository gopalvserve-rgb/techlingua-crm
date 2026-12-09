/** Generic spec-driven block renderer — mirrors the prototype's renderBlock(). */
import { CSSProperties, Fragment, ReactNode, KeyboardEvent as ReactKeyboardEvent, useState, useMemo, useRef, useEffect, useLayoutEffect } from 'react';
import type React from 'react';
import { Block, KpiItem } from './specs';
import { Ic, checkS } from './icons';
import { useColumnVisibility, ColumnsButton } from './colprefs';
import { useAutoFilter } from './autofilter';

/**
 * Client 10 Nov 2026 (point 3) — FREEZE the leading columns of a table: the select checkbox, the
 * serial number and the first `dataCols` data columns stay put while the rest scrolls sideways.
 * Offsets come from the header cells' real widths and are re-measured on every render and resize,
 * so it works for any table without per-screen widths. Rows with a different cell count (the
 * "no records" row) are left alone.
 */
export function useFrozenColumns(tableRef: { current: HTMLTableElement | null }, count: number) {
  useLayoutEffect(() => {
    const t = tableRef.current;
    if (!t) return;
    const apply = () => {
      const rowsEls = Array.from(t.rows);
      const head = rowsEls[0];
      if (!head) return;
      const n = Math.min(count, head.cells.length - 1); // always leave one column to scroll
      const lefts: number[] = [];
      let acc = 0;
      for (let i = 0; i < n; i++) { lefts.push(acc); acc += head.cells[i].getBoundingClientRect().width; }
      for (const r of rowsEls) {
        const same = r.cells.length === head.cells.length;
        for (let i = 0; i < r.cells.length; i++) {
          const c = r.cells[i] as HTMLElement;
          if (same && i < n) {
            c.classList.add('frz');
            c.classList.toggle('frz-last', i === n - 1);
            const px = `${lefts[i]}px`;
            if (c.style.left !== px) c.style.left = px;
          } else if (c.classList.contains('frz')) {
            c.classList.remove('frz', 'frz-last');
            c.style.left = '';
          }
        }
      }
    };
    apply();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => apply());
    ro.observe(t);
    return () => ro.disconnect();
  });
}

/* A table/list cell: plain string, badge {b:[text,klass]}, mono {mono}, or raw node */
export type Cell = string | number | { b: [string, string] } | { mono: string; dim?: boolean } | { node: ReactNode; sort?: string | number };

/**
 * SORT KEY of a cell (client 3 Sep, S3 — "sorting on every column"). Text sorts as text; money,
 * counts and dates written as text sort by value; a custom node sorts by its `sort` when given.
 */
export function cellSortKey(c: Cell): string | number {
  if (c == null) return '';
  let s: string;
  if (typeof c === 'number') return c;
  if (typeof c === 'string') s = c;
  else if ('b' in c) s = c.b[0];
  else if ('mono' in c) s = c.mono;
  else if (c.sort != null) return c.sort;
  // client 5 Nov (6): a rich cell (avatar + name, a badge in a span, a date in a span…) with no
  // explicit `sort` used to sort as '' — the header click did nothing. Sort by what it SHOWS.
  else s = nodeText(c.node);
  return textSortKey(s);
}

/** The sort value of displayed text: money / counts / % by value, dates by time, else text. */
export function textSortKey(raw: string): string | number {
  const t = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (t === '' || t === '—' || t === '-') return '';
  if (/^[−-]?\s*₹?\s*[−-]?[\d,]+(\.\d+)?\s*%?$/.test(t)) {
    const neg = /[−-]/.test(t);
    const n = Number(t.replace(/[₹,%\s−-]/g, ''));
    return neg ? -n : n;
  }
  // ₹ amount followed by more text ("₹2,000 · 2 instalments") sorts by the amount
  const money = /^₹\s*([\d,]+(\.\d+)?)/.exec(t);
  if (money) return Number(money[1].replace(/,/g, ''));
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return Date.parse(t.slice(0, 10) + 'T' + (/\d{2}:\d{2}/.exec(t.slice(10))?.[0] ?? '00:00') + ':00Z');
  // the app's IST convention DD-MM-YYYY [HH:mm] (fmtDMYIST / fmtDateTimeIST)
  const dmy = /^(\d{2})-(\d{2})-(\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(t);
  if (dmy) return Date.UTC(+dmy[3], +dmy[2] - 1, +dmy[1], +(dmy[4] ?? 0), +(dmy[5] ?? 0));
  const d = /^\d{1,2} [A-Za-z]{3},? \d{4}/.test(t) ? Date.parse(t.replace(',', '')) : NaN;
  return Number.isFinite(d) ? d : t.toLowerCase();
}

/** The visible text of a React node (elements walked through their children). */
export function nodeText(n: ReactNode): string {
  if (n == null || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(nodeText).filter(Boolean).join(' ');
  if (typeof n === 'object' && 'props' in (n as any)) {
    const el = n as any;
    const p = el.props ?? {};
    // a select shows its chosen option; an input its value
    if (el.type === 'select' || el.type === 'input') {
      if (el.type === 'select') {
        const opts: any[] = ([] as any[]).concat(p.children ?? []).flat(3);
        const hit = opts.find((o) => o && o.props && String(o.props.value) === String(p.value ?? p.defaultValue ?? ''));
        if (hit) return nodeText(hit.props.children);
      }
      return p.value != null ? String(p.value) : '';
    }
    const inner = nodeText(p.children);
    if (inner) return inner;
    // a component with no children (Avatar, a badge component…) — use a readable prop
    for (const k of ['name', 'label', 'title', 'value', 'text']) if (typeof p[k] === 'string' || typeof p[k] === 'number') return String(p[k]);
  }
  return '';
}

export function renderCell(c: Cell, i?: number): ReactNode {
  if (c == null) return '—';
  if (typeof c === 'string' || typeof c === 'number') return String(c);
  if ('b' in c) return <span className={`bdg ${c.b[1]}`}>{c.b[0]}</span>;
  if ('mono' in c) return <span className={`mono${c.dim ? ' sub' : ''}`}>{c.mono}</span>;
  return c.node;
}

const AV_GRADS = ['#7c83ff,#6366f1', '#22d3ee,#0891b2', '#fb7185,#e11d48', '#34d399,#059669', '#fbbf24,#d97706', '#a78bfa,#7c3aed'];
export const avGrad = (seed: number | string) => {
  const n = typeof seed === 'number' ? seed : String(seed).split('').reduce((a, ch) => a + ch.charCodeAt(0), 0);
  return AV_GRADS[Math.abs(n) % AV_GRADS.length];
};
export const initials = (name: string) => (name || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();

export function Avatar({ name, size = 'sm' }: { name: string; size?: 'sm' | 'lg' }) {
  return (
    <div className={size === 'sm' ? 'av-sm' : 'av-lg'} style={{ background: `linear-gradient(135deg,${avGrad(name)})` }}>
      {initials(name)}
    </div>
  );
}

export function TempBadge({ temperature, score }: { temperature?: string | null; score?: number | null }) {
  if (!temperature) return <span className="bdg b-gray">—</span>;
  const cls = temperature === 'hot' ? 'b-hot' : temperature === 'warm' ? 'b-warm' : 'b-cold';
  const label = temperature[0].toUpperCase() + temperature.slice(1);
  return (
    <span className={`bdg ${cls}`} style={temperature === 'cold' ? { color: 'var(--cold)' } : undefined}>
      <span className="d" style={{ background: 'currentColor' }} />
      {label}{score != null && Number(score) > 0 ? ` ${score}` : ''}
    </span>
  );
}

export function Kpis({ items, cols = 4 }: { items: KpiItem[]; cols?: number }) {
  const icTone = (ic?: string) =>
    (({ rupee: 'amber', check: 'green', clock: 'rose', leads: 'indigo', users: 'cyan', students: 'indigo' } as Record<string, string>)[ic ?? ''] || 'indigo');
  return (
    <div className="kpi-strip" style={{ ['--cols' as string]: cols } as CSSProperties}>
      {items.map((k, i) => {
        // #13(c) — a tile with an onClick becomes a real, accessible button: pointer cursor,
        // hover lift, role="button", keyboard-activatable (Enter/Space) and an accessible label.
        const nav = k.onClick;
        return (
        <div className={`card kpi${nav ? ' kpi-nav' : ''}`} key={i}
          {...(nav ? {
            role: 'button' as const, tabIndex: 0,
            'aria-label': k.navLabel || `${k.lab}: ${k.val}. Open list`,
            onClick: nav,
            onKeyDown: (e: ReactKeyboardEvent) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); nav(); }
            },
          } : {})}>
          <div className={`ic ${icTone(k.ic)}`}><Ic k={k.ic || 'bolt'} /></div>
          {k.tag ? <span className="kpi-tag">{k.tag}</span> : null}
          <div className="lab">{k.lab}</div>
          <div className="val">{k.val}</div>
          {k.hint ? <div className="kpi-hint">{k.hint}</div> : null}
          {k.delta ? (
            <div className={`delta ${k.tone || 'flat'}`}>
              {k.tone === 'up' && <Ic k="up" w={2.4} />}
              {k.tone === 'down' && <Ic k="down" w={2.4} />}
              {k.delta}
            </div>
          ) : null}
        </div>
        );
      })}
    </div>
  );
}

export interface TableSelect {
  /** is row `i` selected? */ checked: (rowIndex: number) => boolean;
  /** toggle row `i` */ onToggle: (rowIndex: number) => void;
  /** are all visible rows selected? (header checkbox state) */ allChecked: boolean;
  /** toggle all visible rows */ onToggleAll: () => void;
}

/**
 * The mirrored horizontal scrollbar above a wide table (client 31 Oct, point 4: "table scroller
 * not working"), restored for FB-2026-009 round 2 (client, 3 Dec 20:56: "now screen scroller is
 * out of screen old one was fine").
 *
 * The PAGE still scrolls up and down — that is what FB-2026-009 / 030 / 040 asked for and it
 * stays. Sideways is the table's own job again (`.tbl-scroll` is a scroll container, with no
 * height of its own so no vertical bar of its own), because handing the sideways scroll to the
 * page slid the breadcrumb, the title, the KPI cards and the filters off the screen with it and
 * left the bar on the window's bottom edge, away from the rows.
 *
 * This bar mirrors the table's and stays in sync both ways; it only appears when the table is
 * wider than its box. It is `position:sticky` (styles.css), so on a long table it follows you
 * down the page instead of waiting at the bottom of the box — which is why it sat below the fold
 * on Admissions & Enrolment in the first place.
 */
function TopScrollbar({ target }: { target: React.RefObject<HTMLDivElement> }) {
  const bar = useRef<HTMLDivElement>(null);
  const [w, setW] = useState({ sw: 0, cw: 0 });
  useEffect(() => {
    const el = target.current;
    if (!el) return undefined;
    const measure = () => setW((p) => (p.sw === el.scrollWidth && p.cw === el.clientWidth ? p : { sw: el.scrollWidth, cw: el.clientWidth }));
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    const t = el.querySelector('table');
    if (t) ro?.observe(t);
    const onScroll = () => { if (bar.current && bar.current.scrollLeft !== el.scrollLeft) bar.current.scrollLeft = el.scrollLeft; };
    el.addEventListener('scroll', onScroll);
    return () => { ro?.disconnect(); el.removeEventListener('scroll', onScroll); };
  }, [target]);
  if (w.sw <= w.cw + 1) return null;
  return (
    <div ref={bar} className="tbl-topscroll" aria-hidden="true" data-testid="table-top-scroll"
      onScroll={(e) => { const el = target.current; if (el && el.scrollLeft !== e.currentTarget.scrollLeft) el.scrollLeft = e.currentTarget.scrollLeft; }}>
      <div style={{ width: w.sw, height: 1 }} />
    </div>
  );
}

export function TableCard({ title, cols, rows, more, empty, onRowClick, icon = 'list', rowClass, sticky, select, fill, listKey, serial, serialStart = 0 }: {
  title?: string; cols: string[]; rows: Cell[][]; more?: ReactNode; empty?: string;
  onRowClick?: (rowIndex: number) => void; icon?: string;
  /** optional per-row tint class (e.g. error-log severity highlighting) */
  rowClass?: (rowIndex: number) => string | undefined;
  /** UAT-R2 #11 — SaaS-style scrollable body with a sticky header (used by the Leads list). */
  sticky?: boolean;
  /** Bulk actions (Jul 2026) — an optional leading checkbox column for multi-select. */
  select?: TableSelect;
  /** Table-only scroll (client, Aug 2026): when the screen is a bounded list layout
   *  (`.main--list`), this marks the results card as the fill-remaining-height scroll region so
   *  the filter bar + column header stay fixed and ONLY the table body scrolls. Implies sticky. */
  fill?: boolean;
  /** Column-visibility chooser (client, Aug 2026): a per-user, per-list key. When set (or a `fill`
   *  full-page listing, which auto-keys off the title) a "Columns" control appears in the header and
   *  the user's hidden columns are remembered in localStorage. */
  listKey?: string;
  /** client 30-Aug: prepend a 1-based Serial No column. Auto-on for any main list
   *  (has select / column chooser); pass serial={false} to suppress, serial={true} to force. */
  serial?: boolean;
  /** client 11 Nov 2026 — server-paged lists pass the page offset so # keeps counting (101, 102…) on page 2. */
  serialStart?: number;
}) {
  // A real listing shows the Columns chooser: any explicit listKey, or a `fill` full-page list
  // (auto-keyed off its title). Hooks run unconditionally; when off, every column stays visible.
  const chooserKey = listKey ?? (fill && title ? title : undefined);
  const chooserOn = !!chooserKey && cols.length > 1;
  // client 30-Aug: a 'main list' is any table with row selection or a column chooser.
  const isList = !!select || chooserOn;
  const showSerial = serial ?? isList;
  // Fallback row-selection: give every main list a working select checkbox even when the
  // screen didn't wire one to a bulk action (internal, index-keyed, resets on refresh).
  const [internalSel, setInternalSel] = useState<Set<number>>(new Set());
  const rowCount = rows.length;
  const fallbackSelect: TableSelect | undefined = useMemo(() => (!select && isList) ? {
    checked: (ri: number) => internalSel.has(ri),
    onToggle: (ri: number) => setInternalSel((p) => { const n = new Set(p); n.has(ri) ? n.delete(ri) : n.add(ri); return n; }),
    allChecked: rowCount > 0 && internalSel.size === rowCount,
    onToggleAll: () => setInternalSel((p) => (p.size === rowCount ? new Set() : new Set(Array.from({ length: rowCount }, (_, i) => i)))),
  } : undefined, [select, isList, internalSel, rowCount]);
  const sel = select ?? fallbackSelect;
  const cv = useColumnVisibility(chooserOn ? chooserKey : undefined, cols);
  const shownIdx = chooserOn ? cv.visibleIdx : cols.map((_, i) => i);
  const shownCols = shownIdx.map((i) => cols[i]);
  const colsBtn = chooserOn
    ? <ColumnsButton cols={cols} ids={cv.ids} hidden={cv.hidden} onToggle={cv.toggle} onReset={cv.reset} order={cv.order} onMove={cv.move} />
    : null;
  const span = shownCols.length + (sel ? 1 : 0) + (showSerial ? 1 : 0);
  const scrollCls = (sticky || fill) ? 'tbl-scroll' : 'scroll-x';
  const scrollRef = useRef<HTMLDivElement>(null);
  // COLUMN SORT (S3): click a header to sort ascending, again for descending, a third time to
  // restore the server order. Row callbacks keep receiving the ORIGINAL row index.
  const [sortBy, setSortBy] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const af = useAutoFilter(cols, rows);
  const order = useMemo(() => {
    const idx = rows.map((_, i) => i).filter((i) => !af.active || af.passes(rows[i]));
    if (!sortBy) return idx;
    const key = (ri: number) => cellSortKey(rows[ri]?.[sortBy.col] as Cell);
    return idx.sort((a, b) => {
      const ka = key(a); const kb = key(b);
      if (ka === kb) return a - b;
      if (ka === '' || ka == null) return 1;
      if (kb === '' || kb == null) return -1;
      if (typeof ka === 'number' && typeof kb === 'number') return (ka - kb) * sortBy.dir;
      return String(ka).localeCompare(String(kb), 'en', { numeric: true }) * sortBy.dir;
    });
  }, [rows, sortBy, af.active, af.passes]);
  const clickSort = (col: number) => setSortBy((s) => (!s || s.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null));
  // client 10 Nov 2026 (point 3) — the checkbox / # columns plus the first TWO data columns are frozen.
  const tableRef = useRef<HTMLTableElement>(null);
  useFrozenColumns(tableRef, (sel ? 1 : 0) + (showSerial ? 1 : 0) + Math.min(2, shownIdx.length));
  return (
    <div className={`card${fill ? ' tbl-fill' : ''}`}>
      {(title || colsBtn) && (
        <div className="card-head">
          <h3><Ic k={icon} />{title}</h3>
          {(colsBtn || more) ? <span className="more" style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>{colsBtn}{more}</span> : null}
        </div>
      )}
      {af.bar}
      <TopScrollbar target={scrollRef} />
      <div className={scrollCls} ref={scrollRef}>
        <table className="tbl" ref={tableRef}>
          <thead><tr>
            {sel && (
              <th style={{ width: 34 }}>
                <input type="checkbox" aria-label="Select all rows on this page"
                  checked={sel.allChecked} onChange={sel.onToggleAll} onClick={(e) => e.stopPropagation()} />
              </th>
            )}
            {showSerial && <th style={{ width: 44 }}>#</th>}
            {shownIdx.map((ci, i) => {
              const c = shownCols[i];
              const sortable = !!c && c.trim() !== '' && rows.length > 1;
              const on = sortBy?.col === ci;
              return (
                <th key={i} onClick={sortable ? () => clickSort(ci) : undefined}
                  style={sortable ? { cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' } : undefined}
                  aria-sort={on ? (sortBy!.dir === 1 ? 'ascending' : 'descending') : undefined}
                  title={sortable ? `Sort by ${c}` : undefined}>
                  {c}{sortable ? <span aria-hidden="true" style={{ opacity: on ? 1 : 0.3, marginLeft: 4, fontSize: 10 }}>{on ? (sortBy!.dir === 1 ? '▲' : '▼') : '↕'}</span> : null}
                </th>
              );
            })}
          </tr></thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td className="empty" colSpan={span}>{empty || 'No records yet'}</td></tr>
            ) : order.length === 0 ? (
              <tr><td className="empty" colSpan={span}>No records match these filters</td></tr>
            ) : order.map((ri, pos) => {
              const r = rows[ri];
              return (
              <tr key={ri} className={rowClass?.(ri) || undefined} onClick={onRowClick ? () => onRowClick(ri) : undefined}
                style={onRowClick ? { cursor: 'pointer' } : undefined}>
                {sel && (
                  <td style={{ width: 34 }} onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label={`Select row ${pos + 1}`}
                      checked={sel.checked(ri)} onChange={() => sel.onToggle(ri)} />
                  </td>
                )}
                {showSerial && <td className="mono" style={{ color: 'var(--muted)' }}>{serialStart + pos + 1}</td>}
                {shownIdx.map((ci) => <td key={ci}>{renderCell(r[ci])}</td>)}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ListCard({ title, rows, more, empty, icon = 'list', children }: {
  title: string; rows: Array<{ ic?: string; tone?: string; t1: ReactNode; t2?: ReactNode; rt?: ReactNode }>;
  more?: ReactNode; empty?: string; icon?: string; children?: ReactNode;
}) {
  return (
    <div className="card">
      <div className="card-head"><h3><Ic k={icon} />{title}</h3>{more ? <span className="more">{more}</span> : null}</div>
      {rows.length === 0 && !children ? <div className="lrow empty">{empty || 'Nothing here yet'}</div> :
        rows.map((r, i) => (
          <div className="lrow" key={i}>
            <div className={`ic-t ${r.tone || 'b-indigo'}`}><Ic k={r.ic || 'bolt'} /></div>
            <div className="gr"><div className="t1">{r.t1}</div><div className="t2">{r.t2 || ''}</div></div>
            {r.rt ? <span className="rt">{r.rt}</span> : null}
          </div>
        ))}
      {children}
    </div>
  );
}

export function HBars({ title, rows, empty }: { title: string; rows: Array<{ label: string; val: string; pct: number; color: string }>; empty?: string }) {
  return (
    <div className="card">
      <div className="card-head"><h3><Ic k="analytics" />{title}</h3></div>
      <div className="card-pad">
        {rows.length === 0 ? <div className="empty-note">{empty || 'No data yet'}</div> : (
          <div className="hbars">
            {rows.map((r, i) => (
              <div className="hbar" key={i}>
                <div className="top"><span>{r.label}</span><b>{r.val}</b></div>
                <div className="track"><div className="fill" style={{ width: `${Math.min(r.pct, 100)}%`, background: r.color }} /></div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function Funnel({ title, rows, empty }: { title: string; rows: Array<{ label: string; val: string; sub?: string; pct: number; color: string }>; empty?: string }) {
  return (
    <div className="card">
      <div className="card-head"><h3><Ic k="analytics" />{title}</h3></div>
      <div className="card-pad">
        {rows.length === 0 ? <div className="empty-note">{empty || 'The funnel fills as leads arrive'}</div> : (
          <div className="funnel">
            {rows.map((r, i) => {
              // a long note (e.g. the per-pipeline split of the entry step) goes on its own line
              const long = (r.sub ?? '').length > 10;
              return (
                <div key={i}>
                  <div className="fr" title={r.sub || undefined}>
                    <div className="fl">{r.label}</div>
                    <div className="ft" style={{ width: `${Math.max(r.pct, 8)}%`, background: r.color }}>{r.val}</div>
                    <div className="fv">{long ? '' : (r.sub || '')}</div>
                  </div>
                  {long ? <div className="fnote">{r.sub}</div> : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function BarsCard({ title, series }: { title: string; series: Array<{ day: string; leads: number; won: number }> }) {
  const max = Math.max(1, ...series.map((s) => s.leads));
  return (
    <div className="card">
      <div className="card-head">
        <h3><Ic k="analytics" />{title}</h3>
        <div className="legend">
          <span className="li"><span className="sw" style={{ background: 'var(--primary)' }} />Leads</span>
          <span className="li"><span className="sw" style={{ background: 'var(--accent)' }} />Converted</span>
        </div>
      </div>
      <div className="card-pad">
        {series.every((s) => s.leads === 0 && s.won === 0) ? (
          <div className="empty-note">Lead inflow charts fill as leads arrive over the next 14 days</div>
        ) : (
          <>
            <div className="bars">
              {series.map((s, i) => (
                <div className="col" key={i}>
                  <div className="bar" style={{ height: `${(s.leads / max) * 130}px` }} title={`${s.leads} leads`} />
                  <div className="bar alt" style={{ height: `${(s.won / max) * 130}px` }} title={`${s.won} converted`} />
                </div>
              ))}
            </div>
            <div className="bars-x">{series.map((s, i) => <span key={i}>{new Date(s.day).getDate()}</span>)}</div>
          </>
        )}
      </div>
    </div>
  );
}

/** Fallback renderer for static spec blocks (ported prototype block types). */
export function Blocks({ blocks }: { blocks: Block[] }) {
  return <>{blocks.map((b, i) => <Fragment key={i}><BlockView b={b} /></Fragment>)}</>;
}

function BlockView({ b }: { b: Block }): JSX.Element | null {
  switch (b.type) {
    case 'kpis':
      return <Kpis items={b.items as KpiItem[]} cols={typeof b.cols === 'number' ? b.cols : 4} />;
    case 'table':
      return <TableCard title={b.title} cols={b.cols as string[]} rows={(b.rows || []) as Cell[][]} more={b.more} empty={b.empty} />;
    case 'caps':
      return (
        <div className="card caps">
          <h4>{b.title || 'Capabilities'}</h4>
          {(b.items || []).map((c: any, i: number) => (
            <div className="cap" key={i}>
              <div className={`ck ${c.p2 ? 'p2' : ''}`}>{checkS}</div>
              <div><div>{c.t}</div>{c.d ? <div className="cd">{c.d}</div> : null}</div>
            </div>
          ))}
        </div>
      );
    case 'cfg':
      return (
        <div className="card">
          <div className="card-head"><h3><Ic k="cfg" />{b.title}</h3></div>
          {(b.rows || []).map((r: any, i: number) => (
            <div className="cfg-row" key={i}>
              <div className="ci"><Ic k={r.ic || 'cfg'} /></div>
              <div className="cg"><div className="ct">{r.k}</div><div className="cs">{r.s || ''}</div></div>
              <span className="cv">{r.v || ''}</span>
              {r.toggle !== undefined ? <div className={`toggle ${r.toggle ? 'on' : ''}`} /> : null}
            </div>
          ))}
        </div>
      );
    case 'list':
      return <ListCard title={b.title || ''} rows={(b.rows || []) as any[]} more={b.more} empty={b.empty} />;
    case 'hbars':
      return <HBars title={b.title || ''} rows={(b.rows || []) as any[]} empty={b.empty} />;
    case 'funnel':
      return <Funnel title={b.title || ''} rows={(b.rows || []) as any[]} empty={b.empty} />;
    case 'donut':
      return (
        <div className="card">
          <div className="card-head"><h3><Ic k="finance" />{b.title}</h3></div>
          <div className="card-pad">
            {!(b.slices || []).length ? <div className="empty-note">{b.empty || 'No data yet'}</div> : (
              <DonutChart center={b.center || ''} slices={b.slices!} />
            )}
          </div>
        </div>
      );
    case 'builder': {
      const cl: Record<string, string> = { trig: 'bn-trig', cond: 'bn-cond', act: 'bn-act', wait: 'bn-wait', end: 'bn-end' };
      const ic: Record<string, string> = { trig: 'bolt', cond: 'filter', act: 'check', wait: 'clock', end: 'target' };
      return (
        <div className="card">
          <div className="card-head"><h3><Ic k="bolt" />{b.title}</h3></div>
          <div className="builder">
            {(b.steps || []).map((s, i) => (
              <div className="bstep" key={i}>
                <div className="rail"><div className={`bnode ${cl[s.k]}`}><Ic k={ic[s.k]} /></div><div className="bline" /></div>
                <div className="bbody"><div className="bt">{s.t}</div><div className="bd">{s.d}</div></div>
              </div>
            ))}
          </div>
        </div>
      );
    }
    case 'form':
      return (
        <div className="card">
          <div className="card-head"><h3><Ic k="doc" />{b.title}</h3></div>
          <div className="form-grid">
            {(b.fields || []).map((f, i) => (
              <div className={`fld ${f.span === 2 ? 'span2' : ''}`} key={i}>
                <label>{f.label}{f.req ? <> <span className="star">*</span></> : null}</label>
                <div className={`inp ${f.req ? 'req' : ''}`}>
                  {f.val ? <span>{f.val}</span> : <span className="ph">{f.ph || '—'}</span>}
                  <Ic k="chevd" />
                </div>
              </div>
            ))}
          </div>
        </div>
      );
    case 'tree':
      return (
        <div className="card">
          <div className="card-head"><h3><Ic k="grid" />{b.title}</h3></div>
          <div className="tree">{(b.nodes || []).map((n: any, i: number) => <TreeNode n={n} key={i} />)}</div>
        </div>
      );
    case 'bignum':
      return (
        <div className="card bignum">
          <div className="l">{b.l}</div><div className="v">{b.v}</div>
          <div className="s"><span className={`bdg ${b.tone || 'b-indigo'}`}>{b.s}</span></div>
        </div>
      );
    case 'row2':
      return (
        <div className="row2" style={{ gridTemplateColumns: String(b.cols) }}>
          {(b.items || []).map((x: Block, i: number) => <Fragment key={i}><BlockView b={x} /></Fragment>)}
        </div>
      );
    case 'p2notice':
      return (
        <div className="notice">
          <Ic k="bolt" />
          <div>This capability is not switched on for your organisation. Ask your administrator to enable it.</div>
        </div>
      );
    case 'notice':
      return <div className="notice"><Ic k="bolt" /><div>{b.text}</div></div>;
    default:
      return null;
  }
}

export function DonutChart({ center, slices, caption = 'collected' }: { center: string; slices: Array<{ label: string; pct: number; color: string }>; caption?: string }) {
  let off = 25;
  const segs = slices.map((s, i) => {
    const el = (
      <circle key={i} cx="21" cy="21" r="15.9" fill="transparent" stroke={s.color} strokeWidth="6"
        strokeDasharray={`${s.pct} ${100 - s.pct}`} strokeDashoffset={off} />
    );
    off = (off - s.pct + 100) % 100;
    return el;
  });
  return (
    <div className="donut-wrap">
      <svg width="130" height="130" viewBox="0 0 42 42">
        <circle cx="21" cy="21" r="15.9" fill="transparent" stroke="var(--surface-3)" strokeWidth="6" />
        {segs}
        <text x="21" y="20.5" textAnchor="middle" fontSize="6" fontWeight="700" fill="var(--text)">{center}</text>
        <text x="21" y="26" textAnchor="middle" fontSize="3" fill="var(--text-muted)">{caption}</text>
      </svg>
      <div className="donut-legend">
        {slices.map((s, i) => (
          <div className="dl" key={i}><span className="sw" style={{ background: s.color }} />{s.label}<span className="vv">{s.pct}%</span></div>
        ))}
      </div>
    </div>
  );
}

function TreeNode({ n }: { n: any }) {
  return (
    <div>
      <div className="trow">
        <Ic k={n.icon || 'grid'} /><b>{n.label}</b><span className="ttg">{n.tag || ''}</span>
      </div>
      {n.children?.length ? <div className="tchild">{n.children.map((c: any, i: number) => <TreeNode n={c} key={i} />)}</div> : null}
    </div>
  );
}
