/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// DataGrid - the one table primitive: sticky headers, click-to-sort, right-
// aligned numerics with tabular numerals, and a lightweight virtual window via
// content-visibility:auto (the .grid-virtual class) instead of pagination.
// Cell formatters (formatDiff / formatStatBar / formatTrend) live here too.
import { esc, fmtNum } from './h.js';
import { icons } from './icons.js';

export interface GridColumn {
  label: string;
  numeric?: boolean;  // right-aligned, sorts numerically
  sortable?: boolean; // default true
}

export interface GridOpts {
  columns: GridColumn[];
  rowsHtml: string[];   // caller-built <tr> strings (cells use .num for numerics)
  virtual?: boolean;    // content-visibility window for long lists
  emptyHtml?: string;
}

/** Build the table HTML. */
export const dataGrid = (o: GridOpts): string => {
  if (!o.rowsHtml.length) return o.emptyHtml ?? '<p class="muted">–</p>';
  const head = o.columns.map(c => `<th${c.numeric ? ' class="num"' : ''}${c.sortable === false ? ' data-nosort=""' : ''}>${esc(c.label)}</th>`).join('');
  return `<table class="data-grid${o.virtual ? ' grid-virtual' : ''}"><thead><tr>${head}</tr></thead><tbody>${o.rowsHtml.join('')}</tbody></table>`;
};

const dirClass = { ascending: 'sort-asc', descending: 'sort-desc' } as const;
export type SortDir = keyof typeof dirClass;
/** What a table that loads its rows in pages is asked for: dispatched from it as a `sortchange` event. */
export interface SortChange { column: number; dir: SortDir }

const headsOf = (table: HTMLTableElement): HTMLElement[] => (table.tHead?.rows.length === 1 ? [...table.tHead.rows[0].cells] : []);
const isNum = (el: Element | undefined): boolean => !!el && (el.classList.contains('num') || el.classList.contains('n'));
const raw = (tr: Element, i: number): string => {
  const td = tr.children[i] as HTMLElement | undefined;
  return td?.getAttribute('data-sort') ?? (td?.textContent ?? '').trim();
};

/** The number a cell shows: "1,234", "-12%", "#4", "12.3k". NaN when it shows none. */
export function cellNumber(text: string): number {
  const m = text.replace(/[\u2212\u2013]/g, '-').match(/(-?\d[\d,]*\.?\d*)\s*([kmb]\b)?/i);
  if (!m) return NaN;
  return parseFloat(m[1].replace(/,/g, '')) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? '').toLowerCase()] ?? 1);
}

/** Order two cells. A blank or a dash goes last whichever way the column runs. */
export function compareCells(a: string, b: string, numeric: boolean, dir: SortDir): number {
  const sign = dir === 'ascending' ? 1 : -1;
  if (numeric) {
    const x = cellNumber(a), y = cellNumber(b);
    if (isNaN(x) || isNaN(y)) return (isNaN(x) ? 1 : 0) - (isNaN(y) ? 1 : 0);
    return sign * (x - y);
  }
  const none = (s: string): boolean => /^[-\u2013\u2014]?$/.test(s);
  if (none(a) || none(b)) return (none(a) ? 1 : 0) - (none(b) ? 1 : 0);
  // "27 Nov 2026" by date, not by its first digit
  const day = (s: string): number => (/^\d{1,2} [A-Z][a-z]{2} \d{4}$/.test(s) ? Date.parse(s) : NaN);
  const da = day(a), db = day(b);
  if (!isNaN(da) && !isNaN(db)) return sign * (da - db);
  return sign * a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });
}

/** Show which column a table is sorted by. */
export function showSort(table: HTMLTableElement, column: number, dir: SortDir): void {
  headsOf(table).forEach((th, i) => {
    th.classList.remove('sort-asc', 'sort-desc'); th.removeAttribute('aria-sort');
    if (i === column) { th.classList.add(dirClass[dir]); th.setAttribute('aria-sort', dir); }
  });
}

function sortBy(th: HTMLElement): void {
  const table = th.closest('table')!, tbody = table.tBodies[0];
  const column = headsOf(table).indexOf(th);
  if (!tbody || column < 0) return;
  // A detail row (tr.fi-detail-row) travels with the row above it.
  const rows = [...tbody.rows].filter(r => !r.classList.contains('fi-detail-row'));
  const numeric = isNum(th) || rows.some(r => isNum(r.children[column]) || r.children[column]?.hasAttribute('data-sort'));
  // Numbers start with the biggest, text with A.
  const now = th.getAttribute('aria-sort');
  const dir: SortDir = now ? (now === 'ascending' ? 'descending' : 'ascending') : numeric ? 'descending' : 'ascending';
  // Only some of the rows are here: whoever loaded them must sort the whole list.
  if (table.hasAttribute('data-paged')) { table.dispatchEvent(new CustomEvent<SortChange>('sortchange', { detail: { column, dir } })); return; }
  showSort(table, column, dir);
  rows.map(r => ({ r, detail: r.nextElementSibling, key: raw(r, column) }))
    .sort((a, b) => compareCells(a.key, b.key, numeric, dir))
    .forEach(({ r, detail }) => { tbody.appendChild(r); if (detail?.classList.contains('fi-detail-row')) tbody.appendChild(detail); });
}

/** Mark the headers that sort. A table with grouped headers, merged cells or one row is left alone. */
function markHeads(root: ParentNode): void {
  root.querySelectorAll('table').forEach(table => {
    const heads = headsOf(table);
    if (!heads.length || table.hasAttribute('data-nosort') || heads.some(h => (h as HTMLTableCellElement).colSpan > 1 || h.classList.contains('clickable'))) return;
    if (table.querySelector('tbody [rowspan]') || (table.tBodies[0]?.rows.length ?? 0) < 2) return;
    heads.forEach(th => {
      if (th.classList.contains('sortable-th') || th.hasAttribute('data-nosort') || !th.textContent?.trim()) return;
      th.classList.add('sortable-th'); th.tabIndex = 0; th.title ||= 'Sort by this column';
    });
  });
}

/** Every table on the page sorts by any column, by click or keyboard, whenever it is drawn. */
export function sortableTables(root: HTMLElement = document.body): void {
  const headOf = (e: Event): HTMLElement | null => (e.target as Element | null)?.closest?.<HTMLElement>('th.sortable-th') ?? null;
  root.addEventListener('click', e => { const th = headOf(e); if (th) sortBy(th); });
  root.addEventListener('keydown', e => {
    const th = (e.key === 'Enter' || e.key === ' ') && headOf(e);
    if (th) { e.preventDefault(); sortBy(th); }
  });
  markHeads(root);
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; markHeads(root); });
  }).observe(root, { childList: true, subtree: true });
}

/* --- Cell formatters --- */

/** before -> after, with the change carrying the meaning. */
export const formatDiff = (before: number | null | undefined, after: number | null | undefined, fmt = fmtNum): string => {
  const b = before == null ? '–' : fmt(before);
  const a = after == null ? '–' : fmt(after);
  return `<span class="cell-diff"><span class="diff-before">${b}</span><span class="diff-arrow">→</span><span class="diff-after">${a}</span></span>`;
};

/** Inline SF-style stat bar: count + share of a base, colour by tone. */
export const formatStatBar = (count: number, base: number, tone: 'ok' | 'warn' | 'bad' | 'muted' | 'accent' = 'accent'): string => {
  const pct = base > 0 ? Math.min(100, (count / base) * 100) : 0;
  const width = Math.max(pct, count > 0 ? 1.5 : 0);
  return `<span class="cell-statbar"><span class="statbar-track"><span class="statbar-fill sb-${tone}" style="width:${width.toFixed(1)}%"></span></span>` +
    `<span class="statbar-count">${fmtNum(count)}</span><span class="statbar-pct">${pct < 1 && count > 0 ? '<1' : Math.round(pct)}%</span></span>`;
};

/** Signed value + direction triangle; green when better, red when worse. */
export const formatTrend = (value: number, opts: { lowerIsBetter?: boolean; suffix?: string } = {}): string => {
  if (!value) return `<span class="cell-trend flat">0${opts.suffix ?? ''}</span>`;
  const better = opts.lowerIsBetter ? value < 0 : value > 0;
  const arrow = value > 0 ? icons.triangleUp : icons.triangleDown;
  return `<span class="cell-trend ${better ? 'up' : 'down'}">${arrow} ${value > 0 ? '+' : '−'}${fmtNum(Math.abs(value))}${opts.suffix ?? ''}</span>`;
};
