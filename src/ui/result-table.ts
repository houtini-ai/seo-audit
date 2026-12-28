/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// A table held whole in the page: text and number filters, sorting over every row, 100 rows at a
// time, ticked rows and a CSV of what the filters leave. Research tables and keyword lists use it.
import { showSort, type SortChange, type SortDir } from './lib/data-grid.js';
import { delta, esc, fmtNum } from './lib/index.js';
import { explain } from './explain.js';
import { sectionMatcher, type Section } from '../core/segments.js';
import { canExcel, excelTable, type PageWorkbook } from './lib/excel.js';
import type { Cell, Column, ResultTable } from '../core/research/types.js';

const PAGE = 100;
const QUESTION = /^(who|what|when|where|why|how|which|can|could|is|are|do|does|did|should|will|would)\b/i;

/** Blanks last either way; "Not ranking" after every position. */
export function compare(a: Cell, b: Cell, dir: SortDir): number {
  const kind = (v: Cell): number => (v == null || v === '' ? 2 : typeof v === 'number' ? 0 : 1);
  const ka = kind(a), kb = kind(b);
  if (ka === 2 || kb === 2) return ka - kb;
  const sign = dir === 'ascending' ? 1 : -1;
  if (ka !== kb) return sign * (ka - kb);
  return sign * (ka === 0 ? (a as number) - (b as number) : String(a).localeCompare(String(b), 'en', { sensitivity: 'base', numeric: true }));
}

const parse = (u: unknown): URL | null => { try { return new URL(String(u)); } catch { return null; } };
/** Where every address is on one site, its name in each row only pushes out the part that differs. */
const path = (u: string, oneSite: boolean): string => { const x = parse(u); return !x ? u : oneSite ? x.pathname + x.search : x.hostname.replace(/^www\./, '') + (x.pathname === '/' ? '' : x.pathname) + x.search; };
const numeric = (c: Column): boolean => ['num', 'money', 'pct', 'change', 'position'].includes(c.kind);

export function cellText(v: Cell, c: Column): string {
  if (v == null || v === '') return '-';
  if (typeof v !== 'number') return v;
  if (v > 0 && c.kind === 'num' && v < 1) return 'under 1';
  return c.kind === 'money' ? `$${v.toFixed(2)}` : c.kind === 'pct' ? (v > 0 && v < 0.1 ? 'under 0.1%' : `${v}%`) : c.kind === 'change' ? `${v > 0 ? '+' : ''}${v}%` : fmtNum(v);
}
export interface TableOpts {
  /** Where a keyword or site leads. */
  href?: (kind: 'keyword' | 'domain', value: string) => string;
  csvName: string;
  downloadCsv: (name: string, rows: unknown[][]) => Promise<void>;
  /** Where the figures come from, for the contents page of an Excel download. */
  says?: Omit<PageWorkbook, 'tables'>;
  /** Rows can be ticked; the bar gets this html, and `wire` its handlers. */
  bar?: { html: string; wire: (bar: HTMLElement, ticked: () => Cell[][]) => void };
  onOpen?: (value: string) => void;
  facetValue?: string;
  /** Parts of the user's site: a table of its pages can be narrowed to one. */
  sections?: Section[];
}

let uid = 0;
export function drawTable(root: HTMLElement, t: ResultTable, o: TableOpts): void {
  if (!t.rows.length) { root.innerHTML = `<p class="muted rt-empty">${esc(t.empty ?? 'Nothing here.')}</p>`; return; }
  const id = `rt${++uid}`, at = (k: string): number => t.columns.findIndex(c => c.key === k);
  const first = t.keywords ? at('keyword') : t.domains ? at('domain') : 0;
  const facet = t.facet ? at(t.facet) : -1, vol = at('volume'), dif = at('difficulty');
  const counts = new Map<string, number>();
  if (facet >= 0) for (const r of t.rows) if (r[facet] != null) counts.set(String(r[facet]), (counts.get(String(r[facet])) ?? 0) + 1);
  const small = t.rows.length <= 12;
  // Offered where the first address in a row is in one of the sections, and not all in the same one.
  const pageAt = t.columns.findIndex(c => c.kind === 'url'), partOf = o.sections?.length && pageAt >= 0 ? sectionMatcher(o.sections) : null, parts = new Map<string, number>();
  if (partOf && !small) for (const r of t.rows) { const s = partOf(String(r[pageAt] ?? '')); if (s) parts.set(s, (parts.get(s) ?? 0) + 1); }
  const split = parts.size > 1 || (parts.size === 1 && [...parts.values()][0] < t.rows.length);
  // Where the site is shown for none of these, two columns of dashes say nothing: the note under the table does. The CSV keeps them.
  const drawn = t.columns.map((_, i) => i).filter(i => !/^own/.test(t.columns[i].key) || t.rows.some(r => r[i] != null));
  root.innerHTML = `${t.about ? `<p class="hint">${esc(t.about)}</p>` : ''}
    <div class="rt-tools">${small ? '' : `<input class="field-in rt-find" type="search" placeholder="Contains" aria-label="Contains">
      ${counts.size > 1 ? `<select class="field-in" data-f="facet" aria-label="${esc(t.columns[facet].label)}"><option value="">${esc(t.columns[facet].label)}: all</option>${[...counts].sort((a, b) => b[1] - a[1]).map(([v, n]) => `<option value="${esc(v)}"${v === o.facetValue ? ' selected' : ''}>${esc(v)} (${n})</option>`).join('')}</select>` : ''}
      ${split ? `<select class="field-in" data-f="part" aria-label="Section"><option value="">Section: all</option>${[...parts].sort((a, b) => b[1] - a[1]).map(([v, n]) => `<option value="${esc(v)}">${esc(v)} (${n})</option>`).join('')}</select>` : ''}
      ${vol >= 0 ? `<label class="rt-num">Searches from <input class="field-in" type="number" min="0" data-f="vol"></label>` : ''}
      ${dif >= 0 ? `<label class="rt-num">Difficulty to <input class="field-in" type="number" min="0" max="100" data-f="dif"></label>` : ''}
      ${t.keywords && t.id !== 'asked' && t.id !== 'searches' ? `<label class="rt-tick"><input type="checkbox" data-f="q"> Questions only</label>` : ''}`}
      <span class="rt-dl">${canExcel() ? '<button type="button" class="link-btn rt-xl">Download Excel</button><button type="button" class="link-btn rt-xl-all" hidden></button>' : ''}<button type="button" class="link-btn rt-csv">Download CSV</button></span></div>
    ${o.bar ? `<div class="rt-bar"><span class="rt-n" role="status"></span>${o.bar.html}</div>` : ''}
    <div class="findings-table"><table id="${id}"><thead><tr>${o.bar ? '<th data-nosort class="rt-c"><input type="checkbox" aria-label="Choose every row shown by the filters"></th>' : ''}${drawn.map(i => t.columns[i]).map(c => `<th${numeric(c) ? ' class="num"' : ''}>${esc(c.label)}${c.explain ? explain(c.label, c.explain) : ''}</th>`).join('')}</tr></thead><tbody></tbody></table></div><div class="fi-count"></div>`;
  const table = root.querySelector('table')!, body = table.tBodies[0], foot = root.querySelector<HTMLElement>('.fi-count')!, off = o.bar ? 1 : 0;
  const ticked = new Set<Cell[]>();
  let view = t.rows, shown = 0, sort: { c: number; dir: SortDir } | null = null;

  const oneSite = new Set(t.columns.map((c, i) => (c.kind === 'url' && t.rows.length > 1 && new Set(t.rows.filter(r => r[i] != null).map(r => parse(r[i])?.hostname ?? '')).size === 1 ? i : -1)));
  const cell = (v: Cell, c: Column, i: number): string => {
    if (v == null || v === '') return `<td${numeric(c) ? ' class="num"' : ''}><span class="cell-null">-</span></td>`;
    if (c.kind === 'change' && typeof v === 'number') return `<td class="num">${delta(v)}</td>`;
    if (numeric(c)) return `<td class="num${typeof v === 'number' ? '' : ' rt-word'}">${esc(cellText(v, c))}</td>`;
    const s = String(v);
    if (i === 0 && t.opens && o.onOpen) return `<td><button type="button" class="link-btn" data-open="${esc(s)}">${esc(s)}</button></td>`;
    if (c.kind === 'url') return /^https?:\/\/\S+$/.test(s) ? `<td class="url" title="${esc(s)}"><a href="${esc(s)}" target="_blank" rel="noopener">${esc(path(s, oneSite.has(i)))}</a></td>` : `<td class="url" title="${esc(s)}">${esc(s.replace(/^https?:\/\/(www\.)?/, ''))}</td>`;
    if ((c.kind === 'keyword' || c.kind === 'domain') && o.href) return `<td class="rt-k"><a href="${esc(o.href(c.kind, s))}">${esc(s)}</a></td>`;
    return t.read ? `<td class="${s.length > 32 ? 'rt-long' : 'rt-short'}">${esc(s)}</td>` : `<td class="cx-t" title="${esc(s)}">${esc(s)}</td>`;
  };
  const rowHtml = (r: Cell[]): string => `<tr>${o.bar ? `<td class="rt-c"><input type="checkbox" aria-label="Choose ${esc(String(r[first] ?? 'row'))}"${ticked.has(r) ? ' checked' : ''}></td>` : ''}${drawn.map(i => cell(r[i], t.columns[i], i)).join('')}</tr>`;
  const count = (): void => {
    const n = root.querySelector<HTMLElement>('.rt-n');
    if (n) n.textContent = ticked.size ? `${fmtNum(ticked.size)} chosen` : 'Tick rows to use them';
    root.querySelectorAll<HTMLButtonElement>('.rt-bar button').forEach(b => { b.disabled = !ticked.size; });
    const all = table.tHead?.querySelector('input');
    if (all) { const some = view.filter(r => ticked.has(r)).length; all.checked = some > 0 && some === view.length; all.indeterminate = some > 0 && some < view.length; }
  };
  const more = (): void => {
    const next = view.slice(shown, shown + PAGE);
    body.insertAdjacentHTML('beforeend', next.map(rowHtml).join(''));
    shown += next.length;
    foot.innerHTML = (view.length ? `Showing ${fmtNum(shown)} of ${fmtNum(view.length)}${view.length < t.rows.length ? `, filtered from ${fmtNum(t.rows.length)}` : ''}.` : 'Nothing matches these filters.') + (shown < view.length ? ` <button type="button" class="link-btn">Show ${fmtNum(Math.min(PAGE, view.length - shown))} more</button>` : '');
    foot.querySelector('button')?.addEventListener('click', more);
  };
  const draw = (): void => {
    const f = (k: string): HTMLInputElement | null => root.querySelector(`[data-f="${k}"]`);
    const text = (root.querySelector<HTMLInputElement>('.rt-find')?.value ?? '').trim().toLowerCase(), fv = f('facet')?.value, part = f('part')?.value, v = f('vol')?.value, d = f('dif')?.value, q = f('q')?.checked;
    view = t.rows.filter(r => (!text || r.some((x, i) => typeof x === 'string' && ['keyword', 'text', 'url', 'domain'].includes(t.columns[i].kind) && x.toLowerCase().includes(text))) &&
      (!fv || String(r[facet]) === fv) && (!part || partOf!(String(r[pageAt] ?? '')) === part) && (!v || (r[vol] != null && Number(r[vol]) >= Number(v))) && (!d || (r[dif] != null && Number(r[dif]) <= Number(d))) && (!q || QUESTION.test(String(r[first] ?? ''))));
    // A row the filters hide is no longer chosen: an action must never touch what can't be seen.
    const seen = new Set(view); for (const r of ticked) if (!seen.has(r)) ticked.delete(r);
    if (sort) { const { c, dir } = sort; view = [...view].sort((x, y) => compare(x[c], y[c], dir)); }
    body.innerHTML = ''; shown = 0; more(); count();
    // With a filter on, each button says how many rows it gives.
    const cut = view.length < t.rows.length, xl = root.querySelector<HTMLButtonElement>('.rt-xl'), all = root.querySelector<HTMLButtonElement>('.rt-xl-all'), csv = root.querySelector<HTMLButtonElement>('.rt-csv')!;
    csv.textContent = cut ? `CSV: ${fmtNum(view.length)} filtered` : 'Download CSV'; csv.disabled = !view.length;
    if (xl && all) { xl.textContent = cut ? `Excel: ${fmtNum(view.length)} filtered` : 'Download Excel'; xl.disabled = !view.length; all.hidden = !cut; all.textContent = `Excel: all ${fmtNum(t.rows.length)}`; }
  };
  table.setAttribute('data-paged', ''); // sorted here, over every row, not only those drawn
  table.addEventListener('sortchange', e => { const { column, dir } = (e as CustomEvent<SortChange>).detail; sort = { c: drawn[column - off], dir }; draw(); showSort(table, column, dir); });
  root.querySelector('.rt-tools')!.addEventListener('input', draw);
  table.addEventListener('change', e => {
    const box = e.target as HTMLInputElement;
    if (box.closest('thead')) { for (const r of view) if (box.checked) ticked.add(r); else ticked.delete(r); body.querySelectorAll<HTMLInputElement>('.rt-c input').forEach(b => { b.checked = box.checked; }); }
    else { const r = view[(box.closest('tr') as HTMLTableRowElement).sectionRowIndex]; if (box.checked) ticked.add(r); else ticked.delete(r); }
    count();
  });
  table.addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('[data-open]'); if (b) o.onOpen?.(b.dataset.open!); });
  root.querySelector<HTMLButtonElement>('.rt-csv')!.onclick = () => void o.downloadCsv(`${o.csvName}.csv`, [t.columns.map(c => c.label), ...view]);
  const book = (rows: Cell[][]): PageWorkbook => ({ title: o.csvName, ...o.says, tables: [{ name: t.label, about: `${t.about ?? ''}${rows.length < t.rows.length ? ` Only the ${fmtNum(rows.length)} rows the filters on the page left, of ${fmtNum(t.rows.length)}.` : ''}`.trim(), columns: t.columns, rows }] });
  for (const [sel, rows] of [['.rt-xl', () => view], ['.rt-xl-all', () => t.rows]] as const) { const b = root.querySelector<HTMLButtonElement>(sel); if (b) b.onclick = () => void excelTable(b, () => book(rows())); }
  const bar = root.querySelector<HTMLElement>('.rt-bar');
  if (bar && o.bar) o.bar.wire(bar, () => [...ticked]);
  draw();
}
