/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// The Crawl tab in the browser dashboard: groups on the left (Response codes, Page titles, Images...),
// the chosen group's counts as bars, and the rows behind whichever count is clicked, a page at a time.
// Counts, rows and the workbook export come from one definition (src/core/crawlExplorer.ts). With no
// server to ask (in chat, an exported report) the tab keeps its static charts instead.
import { showSort, type SortChange, type SortDir } from './lib/data-grid.js';
import type { ExplorerOverview, ExplorerRows } from '../core/crawlExplorer.js';
import { crawlViewPrompt } from '../core/prompts.js';
import { esc, fmtNum } from './lib/index.js';
import { toast } from './lib/host-io.js';
import { canExcel, excelTable } from './lib/excel.js';
import { askButton, promptTarget } from './askClaude.js';
import { rememberedSection, rememberSection, sectionPicker } from './sectionPicker.js';

export interface CrawlCtx {
  siteUrl: string;
  call: (name: string, args: Record<string, unknown>) => Promise<any>;
  downloadCsv: (filename: string, rows: unknown[][]) => Promise<void>;
  shortPath: (u: string, max?: number) => string;
  /** A chart inside a card that was hidden has no size until it is shown. */
  resizeCharts: () => void;
}
type Group = ExplorerOverview['groups'][number];
type View = Group['views'][number];

const PAGE = 100;
/** The export reads this many rows a call. */
const CSV_PAGE = 1000;
const OVERVIEW = 'overview';
const DOT = { issue: 'dot-crit', warn: 'dot-high', info: 'dot-low' };
const TONE_LABEL = { issue: 'Fix', warn: 'Check', info: 'For information' };

let token = 0;

let fromAddress: (() => void) | null = null;
/** Show the list the page address names (the Back button). */
export function openCrawlFromAddress(): void { fromAddress?.(); }

export async function setupCrawl(ctx: CrawlCtx): Promise<void> {
  const root = document.getElementById('crawlExplorer');
  const rail = document.getElementById('cxRail'), main = document.getElementById('cxMain');
  if (!root || !rail || !main) return;
  const my = ++token;
  // Hidden while the counts load, so the page doesn't swap its cards under the reader.
  const showStatic = (on: boolean): void => document.querySelectorAll('[data-cx="static"]').forEach(el => el.classList.toggle('cx-off', !on));
  showStatic(false);
  let o: ExplorerOverview, section = rememberedSection(ctx.siteUrl);
  const counts = async (of = section): Promise<ExplorerOverview> => (await ctx.call('crawl_explorer', { siteUrl: ctx.siteUrl, ...(of ? { section: of } : {}) })).structuredContent as ExplorerOverview;
  try { try { o = await counts(); } catch (e) { if (!section) throw e; section = ''; o = await counts(); } } catch { showStatic(true); ctx.resizeCharts(); return; } // no counts: the static cards instead
  if (my !== token) return;
  if (!o.pages && section) { section = ''; o = await counts(); }
  if (!o.pages) { showStatic(true); return; }
  root.hidden = false;

  const problems = (g: Group): number => g.views.filter(v => v.tone === 'issue' && v.count).length;
  /** Cards already in the page that belong to a group show with it. */
  const showCards = (group: string): void => {
    document.querySelectorAll<HTMLElement>('[data-cx]').forEach(el => el.classList.toggle('cx-off', el.dataset.cx !== group));
    ctx.resizeCharts();
  };
  const remember = (view: string | null): void => {
    const u = new URL(location.href);
    if (view) u.searchParams.set('view', view); else u.searchParams.delete('view');
    if (u.href === location.href) { step = false; return; }
    if (step) history.pushState(null, '', u); else history.replaceState(null, '', u);
    step = false;
  };
  let step = false; // the next address change comes from a click: the Back button undoes it

  const drawRail = (active: string): void => {
    rail.innerHTML = `${sectionPicker(o.sections, ctx.siteUrl, section)}<button type="button" class="cx-item${active === OVERVIEW ? ' active' : ''}" data-group="${OVERVIEW}"${active === OVERVIEW ? ' aria-current="true"' : ''}>Overview</button>` + o.groups.map(g => {
      const n = problems(g);
      return `<button type="button" class="cx-item${active === g.id ? ' active' : ''}" data-group="${g.id}"${active === g.id ? ' aria-current="true"' : ''}>${esc(g.label)}` +
        (n ? `<span class="cx-n" title="${n} ${n === 1 ? 'thing' : 'things'} to fix">${n}</span>` : '') + `</button>`;
    }).join('');
    const pick = rail.querySelector('select');
    if (pick) pick.onchange = async (): Promise<void> => {
      const to = pick.value, mine = ++token; pick.disabled = true;
      try { const next = await counts(to); if (mine !== token) return; section = to; o = next; rememberSection(ctx.siteUrl, section); fromAddress?.(); rail.querySelector('select')?.focus(); }
      catch (e) { if (mine !== token) return; pick.value = section; pick.disabled = false; toast(`Couldn't narrow the crawl: ${e instanceof Error ? e.message : String(e)}`, 'warn'); }
    };
    rail.querySelectorAll<HTMLButtonElement>('[data-group]').forEach(b => { b.onclick = (): void => { step = true; open(b.dataset.group!); rail.querySelector<HTMLElement>(`[data-group="${b.dataset.group!}"]`)?.focus(); }; });
  };

  const barRow = (v: View, max: number, label = v.label): string => {
    if (v.count == null) return `<div class="cx-bar off"><span class="dot dot-never"></span><span class="cx-l">${esc(label)}</span><span class="cx-c muted">crawl again to measure</span></div>`;
    const w = v.count ? Math.max(1, (v.count / Math.max(max, 1)) * 100) : 0;
    return `<button type="button" class="cx-bar" data-view="${v.id}" ${v.count ? '' : 'disabled'} title="${TONE_LABEL[v.tone]}${v.note ? `. ${esc(v.note)}` : ''}">` +
      `<span class="dot ${v.count ? DOT[v.tone] : 'dot-never'}"></span><span class="cx-l">${esc(label)}</span>` +
      `<span class="stat-track"><span class="cx-${v.tone}" style="width:${w.toFixed(1)}%"></span></span><span class="cx-c">${fmtNum(v.count)}</span></button>`;
  };
  const wireBars = (): void => main.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(b => { b.onclick = (): void => { step = true; open(b.dataset.view!.split('.')[0], b.dataset.view!); main.querySelector<HTMLElement>(`[data-view="${b.dataset.view!}"]`)?.focus(); }; });

  const open = (groupId: string, viewId?: string): void => {
    const g = o.groups.find(x => x.id === groupId);
    drawRail(g ? g.id : OVERVIEW);
    showCards(g ? g.id : OVERVIEW);
    if (!g) {
      remember(null);
      const fix = o.groups.flatMap(x => x.views.filter(v => v.tone === 'issue' && v.count).map(v => ({ g: x, v }))).sort((a, b) => b.v.count! - a.v.count!);
      const check = o.groups.flatMap(x => x.views.filter(v => v.tone === 'warn' && v.count).map(v => ({ g: x, v }))).sort((a, b) => b.v.count! - a.v.count!);
      const list = (l: typeof fix): string => `<div class="cx-bars">${l.map(({ g: x, v }) => barRow(v, l[0].v.count!, `${x.label}: ${v.label}`)).join('')}</div>`;
      main.innerHTML = `<h2>What the crawl says to fix</h2><div class="hint">Counted on ${fmtNum(o.pages)} URLs${section ? ` in ${esc(section)},` : ''} crawled ${esc((o.crawledAt ?? '').slice(0, 10))}. Click one for the list. Issues &amp; fixes ranks these by the traffic at stake.</div>` +
        (fix.length ? list(fix) : '<p class="muted">Nothing on the must-fix list.</p>') +
        (check.length ? `<h3>Worth a look${check.length > 8 ? ` <span class="muted">- the 8 largest of ${check.length}</span>` : ''}</h3>${list(check.slice(0, 8))}` : '');
      wireBars();
      return;
    }
    const max = Math.max(...g.views.map(v => v.count ?? 0), 1);
    const first = g.views.find(v => v.id === viewId) ?? g.views.find(v => v.tone === 'issue' && v.count) ?? g.views.find(v => v.tone === 'warn' && v.count) ?? g.views.find(v => v.count);
    main.innerHTML = `<h2>${esc(g.label)}</h2><div class="hint">${esc(g.about)}</div><div class="cx-bars">${g.views.map(v => barRow(v, max)).join('')}</div><div id="cxRows"></div>`;
    wireBars();
    if (first?.count) void rows(g, first); else { remember(g.id); document.getElementById('cxRows')!.innerHTML = ''; }
  };

  /** The host, when the address is not on this site. */
  const own = promptTarget(ctx.siteUrl).replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').toLowerCase();
  const elsewhere = (url: string): string => { try { const h = new URL(url).hostname.replace(/^www\./, ''); return h === own ? '' : h; } catch { return ''; } };

  const rows = async (g: Group, v: View): Promise<void> => {
    remember(v.id);
    main.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('active', (b as HTMLElement).dataset.view === v.id));
    const el = document.getElementById('cxRows')!;
    const mine = ++token;
    let sort: { column: number; dir: SortDir; key: string } | null = null;
    const read = async (offset: number, limit: number): Promise<ExplorerRows> => (await ctx.call('crawl_explorer', { siteUrl: ctx.siteUrl, view: v.id, offset, limit, ...(section ? { section } : {}), ...(sort ? { sort: sort.key, desc: sort.dir === 'descending' } : {}) })).structuredContent as ExplorerRows;
    el.innerHTML = '<p class="muted">Loading...</p>';
    let r: ExplorerRows;
    try { r = await read(0, PAGE); } catch (e) { if (mine === token) el.innerHTML = `<p class="muted">Couldn't load the list: ${esc(e instanceof Error ? e.message : String(e))}</p>`; return; }
    if (mine !== token) return;
    const cell = (value: string | number | null, kind: string): string => {
      if (value == null || value === '') return `<td${kind === 'num' ? ' class="num"' : ''}><span class="cell-null">-</span></td>`;
      if (kind === 'num') return `<td class="num">${typeof value === 'number' ? fmtNum(value) : esc(value)}</td>`;
      const s = String(value);
      if (kind === 'url' && /^https?:\/\//.test(s)) return `<td class="url" title="${esc(s)}"><a href="${esc(s)}" target="_blank" rel="noopener">${esc(elsewhere(s) + ctx.shortPath(s, 60))}</a></td>`;
      return `<td class="cx-t" title="${esc(s)}">${esc(s)}</td>`;
    };
    const body = (list: ExplorerRows['rows']): string => list.map(x => `<tr>${x.map((c, i) => cell(c, r.columns[i].kind)).join('')}</tr>`).join('');
    const site = promptTarget(ctx.siteUrl);
    // The first column of a page table is its URL; examples in the prompt come from the top of the list.
    const examples = r.rows.slice(0, 5).map(x => String(x[0]));
    el.innerHTML = `<div class="cx-head"><h3 role="status">${esc(v.label)} <span class="muted">${fmtNum(r.total)}</span></h3><span class="cx-tools">${canExcel() ? '<button type="button" class="link-btn" data-xl>Download Excel</button>' : ''}<button type="button" class="link-btn" data-csv>Download CSV</button>` +
      (v.tone === 'info' ? '' : askButton(crawlViewPrompt(site, g.label, v.label, r.total, examples), 'Ask Claude to fix these')) + `</span></div>` +
      `<div class="findings-table cx-table"><table class="grid-virtual"><thead><tr>${r.columns.map(c => `<th${c.kind === 'num' ? ' class="num"' : ''}>${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${body(r.rows)}</tbody></table></div><p class="muted fi-count"></p>`;
    let shown = r.rows.length;
    const foot = el.querySelector<HTMLElement>('.fi-count')!;
    const table = el.querySelector('table')!;
    let asked = 0; // a list re-sorted while more rows were loading drops the older answer
    table.addEventListener('sortchange', e => void (async (): Promise<void> => {
      const { column, dir } = (e as CustomEvent<SortChange>).detail, before = sort, my = ++asked;
      sort = { column, dir, key: r.columns[column].key };
      try {
        const p = await read(0, PAGE);
        if (mine !== token || my !== asked) return;
        table.tBodies[0].innerHTML = body(p.rows);
        shown = p.rows.length; showSort(table, column, dir); more();
      } catch (err) { if (my === asked) { sort = before; toast(`Couldn't sort: ${err instanceof Error ? err.message : String(err)}`, 'warn'); } }
    })());
    const more = (): void => {
      // Every row is here: sort in place. Otherwise the server sorts the whole list.
      table.toggleAttribute('data-paged', shown < r.total);
      foot.innerHTML = `Showing ${fmtNum(shown)} of ${fmtNum(r.total)}.` + (shown < r.total ? ` <button type="button" class="link-btn">Show ${fmtNum(Math.min(PAGE, r.total - shown))} more</button>` : '');
      const b = foot.querySelector('button');
      if (b) b.onclick = async (): Promise<void> => {
        b.disabled = true;
        const my = asked;
        try {
          const next = await read(shown, PAGE);
          if (mine !== token || my !== asked) return;
          el.querySelector('tbody')!.insertAdjacentHTML('beforeend', body(next.rows));
          shown += next.rows.length; more();
        } catch (e) { b.disabled = false; toast(`Couldn't load more: ${e instanceof Error ? e.message : String(e)}`, 'warn'); }
      };
    };
    more();
    const csv = el.querySelector<HTMLButtonElement>('[data-csv]')!;
    const readAll = async (): Promise<ExplorerRows['rows']> => {
      const all: ExplorerRows['rows'] = [];
      while (all.length < r.total) { const p = await read(all.length, CSV_PAGE); if (!p.rows.length) break; all.push(...p.rows); }
      return all;
    };
    el.querySelector<HTMLButtonElement>('[data-xl]')?.addEventListener('click', e => void excelTable(e.currentTarget as HTMLButtonElement, async () => ({ title: `${site}: ${v.label}`, source: 'Your crawl', basis: 'Measured', tables: [{ name: v.label, about: `${g.label}: ${v.label}.${section ? ` Only the "${section}" section.` : ''}`, columns: r.columns, rows: await readAll() }] })));
    csv.onclick = async (): Promise<void> => {
      csv.disabled = true; csv.textContent = 'Preparing...';
      try {
        const all = await readAll();
        await ctx.downloadCsv(`${site}-${section ? `${section.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-` : ''}${v.id.replace('.', '-')}.csv`, [r.columns.map(c => c.label), ...all]);
      } catch (e) { toast(`No CSV: ${e instanceof Error ? e.message : String(e)}`, 'warn'); }
      finally { csv.disabled = false; csv.textContent = 'Download CSV'; }
    };
  };

  fromAddress = (): void => {
    const want = new URLSearchParams(location.search).get('view') ?? '';
    open(want.split('.')[0] || OVERVIEW, want.includes('.') ? want : undefined);
  };
  fromAddress();
}
