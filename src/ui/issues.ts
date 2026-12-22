/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Issues & fixes, grouped: jobs (Fix broken pages, Win more clicks...) holding issues, each opening to its
// fix and its pages. An audit of thousands of findings reads as about ten decisions; the flat list of
// every finding is one click away.
import type { DashboardData } from '../core/dashboardData.js';
import { WORKSTREAMS, workstreamOf } from '../audit/workstreams.js';
import { issuePrompt } from '../core/prompts.js';
import { esc, fmtNum, icons, sevBadge } from './lib/index.js';
import { toast } from './lib/host-io.js';
import { askButton, promptTarget } from './askClaude.js';
import { SEV_ORDER } from './panels.js';

type Findings = NonNullable<DashboardData['findings']>;
export type FindingRow = Findings['top'][number];
export interface IssuesCtx {
  siteUrl: string;
  /** False with no server to ask (an exported report): the payload's examples are shown instead. */
  live: boolean;
  call: (name: string, args: Record<string, unknown>) => Promise<any>;
  downloadCsv: (filename: string, rows: unknown[][]) => Promise<void>;
  /** The findings table, with rows that open to the evidence and fix. */
  table: (rows: FindingRow[]) => string;
  wireTable: (el: HTMLElement) => void;
  csvRow: (f: FindingRow) => unknown[];
  csvHead: string[];
}
const PAGE = 25;
const CSV_PAGE = 500;

/** Draws the jobs into `el`; returns a function that opens one check. */
export function renderJobs(el: HTMLElement, fc: Findings, ctx: IssuesCtx): (checkId: string) => void {
  const text = new Map(fc.recommendations.flatMap(c => c.checks.map(x => [x.checkId, x] as const)));
  const rank = (s: string): number => { const i = (SEV_ORDER as readonly string[]).indexOf(s); return i < 0 ? 9 : i; };
  // An issue is worth its ten best fixes: a total would put a tiny gain on a thousand pages above a big one on three.
  const worth = (c: Findings['byCheck'][number]): number => c.best ?? c.priority;
  const jobs = WORKSTREAMS.map(w => {
    const checks = fc.byCheck.filter(c => workstreamOf(c.check_id, c.category) === w.id).sort((a, b) => worth(b) - worth(a));
    return { ...w, checks, value: checks.reduce((s, c) => s + worth(c), 0), findings: checks.reduce((s, c) => s + c.count, 0) };
  }).filter(j => j.checks.length).sort((a, b) => b.value - a.value);
  const max = Math.max(...jobs.map(j => j.value), 0.0001);
  const pages = (c: Findings['byCheck'][number]): string => (c.urls ? `${fmtNum(c.urls)} page${c.urls === 1 ? '' : 's'}` : 'site-wide');

  el.innerHTML = jobs.map((j, i) => {
    const worst = j.checks.reduce((s, c) => (rank(c.severity) < rank(s) ? c.severity : s), 'info');
    const issues = j.checks.map(c => `<details class="rec-acc" data-check="${esc(c.check_id)}"><summary>${sevBadge(c.severity)}<span class="rec-title">${esc(text.get(c.check_id)?.title ?? c.check_id)}</span>` +
      `<span class="rec-count">${pages(c)}${c.clicksAtRisk ? ` · ${fmtNum(c.clicksAtRisk)} clicks` : ''}</span><span class="rec-chev" aria-hidden="true">${icons.chevron}</span></summary><div class="rec-body"></div></details>`).join('');
    return `<details class="job" data-job="${j.id}"><summary><span class="job-n">${i + 1}</span><span class="job-main"><span class="job-title">${esc(j.label)}</span><span class="job-why">${esc(j.why)}</span></span>` +
      `<span class="job-meta">${sevBadge(worst)}<span class="n">${j.checks.length} issue${j.checks.length === 1 ? '' : 's'}</span><span class="n muted">${fmtNum(j.findings)} finding${j.findings === 1 ? '' : 's'}</span></span>` +
      `<span class="stat-track job-bar" title="Value for the effort, against the biggest job"><span style="width:${Math.max(2, (j.value / max) * 100).toFixed(0)}%"></span></span>` +
      `<span class="rec-chev" aria-hidden="true">${icons.chevron}</span></summary><div class="job-body">${issues}</div></details>`;
  }).join('');

  const fill = (d: HTMLDetailsElement): void => {
    const body = d.querySelector<HTMLElement>('.rec-body')!;
    if (body.dataset.filled) return;
    body.dataset.filled = '1';
    const id = d.dataset.check!, rec = text.get(id), site = promptTarget(ctx.siteUrl);
    const count = fc.byCheck.find(c => c.check_id === id)!.count;
    const examples = (rec?.examples ?? []).map(e => e.urlKey).filter((u): u is string => !!u);
    body.innerHTML = `<p class="rec-fix">${esc(rec?.fix || 'No fix text for this check.')}</p><div class="fi-actions">` +
      askButton(issuePrompt(site, rec?.title ?? id, count, rec?.fix ?? '', examples), 'Ask Claude to fix these') +
      (ctx.live ? '<button type="button" class="fi-btn" data-csv>Download CSV</button>' : '') + '</div><div class="findings-table" data-list></div><p class="muted fi-count"></p>';
    const list = body.querySelector<HTMLElement>('[data-list]')!, foot = body.querySelector<HTMLElement>('.fi-count')!;
    let rows: FindingRow[] = [];
    const draw = (total: number): void => {
      list.innerHTML = ctx.table(rows); ctx.wireTable(list);
      foot.innerHTML = total > rows.length ? `Showing ${fmtNum(rows.length)} of ${fmtNum(total)}, most valuable first.${ctx.live ? ' <button type="button" class="link-btn">Show more</button>' : ' Open the live dashboard for the rest.'}` : '';
      const b = foot.querySelector('button'); if (b) b.onclick = (): void => { b.disabled = true; void load(); };
    };
    const read = async (offset: number, limit: number): Promise<{ total: number; rows: FindingRow[] }> => {
      const res = await ctx.call('list_findings', { siteUrl: ctx.siteUrl, checkId: id, offset, limit });
      return res?.structuredContent ?? res;
    };
    const load = async (): Promise<void> => {
      if (!rows.length) list.innerHTML = '<p class="muted">Loading...</p>';
      try { const p = await read(rows.length, PAGE); rows = rows.concat(p.rows); draw(p.total); } catch (e) { list.innerHTML = `<p class="muted">Couldn't load the findings: ${esc(e instanceof Error ? e.message : String(e))}</p>`; }
    };
    if (ctx.live) void load();
    else { rows = fc.top.filter(f => f.check_id === id); if (rows.length) draw(count); else list.innerHTML = examples.map(u => `<div class="rec-ex"><a class="rec-url" href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a></div>`).join(''); }
    const csv = body.querySelector<HTMLButtonElement>('[data-csv]');
    if (csv) csv.onclick = async (): Promise<void> => {
      csv.disabled = true;
      try {
        const all: FindingRow[] = [];
        for (;;) { const p = await read(all.length, CSV_PAGE); all.push(...p.rows); if (!p.rows.length || all.length >= p.total) break; }
        await ctx.downloadCsv(`${site}-${id}.csv`, [ctx.csvHead, ...all.map(ctx.csvRow)]);
      } catch (e) { toast(`No CSV: ${e instanceof Error ? e.message : String(e)}`, 'warn'); }
      finally { csv.disabled = false; }
    };
  };
  el.querySelectorAll<HTMLDetailsElement>('details[data-check]').forEach(d => { d.ontoggle = (): void => { if (d.open) fill(d); }; });

  return (checkId: string): void => {
    const d = [...el.querySelectorAll<HTMLDetailsElement>('details[data-check]')].find(x => x.dataset.check === checkId);
    if (!d) return;
    d.closest<HTMLDetailsElement>('.job')!.open = true;
    d.open = true;
    d.scrollIntoView({ block: 'start' });
  };
}
