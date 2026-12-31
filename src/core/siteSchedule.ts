/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { pagesText } from './issueText.js';
import { existsSync } from 'node:fs';
import { runAuditAsync } from '../audit/runAuditAsync.js';
import { CHECKS } from '../audit/checks.js';
import { getDashboardDataAsync } from './dashboardAsync.js';
import type { DashboardData } from './dashboardData.js';
import { liveCrawlKind } from './auditGuard.js';
import { dbPathFor, jobScopeFor } from './paths.js';
import { COLLECTION_KINDS, type JobManager } from './JobManager.js';
import { submitJob, type JobDeps } from './jobKinds.js';
import { nextMonthly, nextWeekly } from './portfolioSchedule.js';
import { send, webhookArg } from './research/alerts.js';
import { ResearchStore } from './research/store.js';
import type { Every, Schedule } from './research/types.js';
import { sweepUploads } from './uploads.js';

/**
 * A site refreshed and audited every week or month, with an optional summary to a web address the user
 * gives. Off until the user makes one. Search Console, crawl, inspection and audit only: it never spends.
 */
const TICK_MS = 60_000, STUCK_MS = 26 * 3600_000, AGAIN_MS = 3600_000, TRIES = 2;
interface Row { site_url: string; every: Every; day: number; webhook: string | null; next_at: string; last_at: string | null; last_result: string | null; job_id: string | null; tries: number }

const due = (every: Every, day: number, now: Date): string => (every === 'week' ? nextWeekly(now, day) : nextMonthly(now, day)).toISOString();
export const schedules = (s: ResearchStore): Schedule[] => (s.db.prepare('SELECT * FROM site_schedule ORDER BY site_url').all() as Row[]).map(r => ({
  siteUrl: r.site_url, every: r.every, day: r.day, host: r.webhook ? new URL(r.webhook).hostname : null, nextAt: r.next_at, lastAt: r.last_at, lastResult: r.last_result, running: !!r.job_id,
}));
/** `webhook`: an address, '' for none, or undefined to keep the one already stored (it is never sent back to the page). */
export function saveSchedule(s: ResearchStore, o: { siteUrl: string; every: unknown; day: unknown; webhook?: unknown }, now = new Date()): void {
  const every = o.every === 'week' || o.every === 'month' ? o.every : null, day = Number(o.day);
  if (!every) throw new Error('Choose every week or every month.');
  if (!Number.isInteger(day) || (every === 'week' ? day < 0 || day > 6 : day < 1 || day > 28)) throw new Error(every === 'week' ? 'Choose a day of the week.' : 'Choose a day from 1 to 28.');
  const old = s.db.prepare('SELECT webhook FROM site_schedule WHERE site_url = ?').get(o.siteUrl) as { webhook: string | null } | undefined;
  const hook = o.webhook === undefined ? old?.webhook ?? null : String(o.webhook).trim() ? webhookArg(o.webhook) : null;
  s.db.prepare(`INSERT INTO site_schedule (site_url, every, day, webhook, next_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(site_url) DO UPDATE SET every = excluded.every, day = excluded.day, webhook = excluded.webhook, next_at = excluded.next_at, tries = 0`).run(o.siteUrl, every, day, hook, due(every, day, now));
}
export function withSchedules<T>(dataDir: string, fn: (s: ResearchStore) => T): T { const s = new ResearchStore(dataDir); try { return fn(s); } finally { s.close(); } }
export const deleteSchedule = (s: ResearchStore, siteUrl: string): boolean => s.db.prepare('DELETE FROM site_schedule WHERE site_url = ?').run(siteUrl).changes > 0;

const n = (x: number): string => Math.round(x).toLocaleString('en-GB');
const words = (id: string): string => CHECKS.find(c => c.id === id)?.title ?? id;
/** The summary, from the same figures as the dashboard. What was not measured is left out. */
export function siteSummary(domain: string, d: DashboardData, note: string | null = null): string {
  const out = [`${domain}: your ${note ? 'refresh ran, with a problem' : 'site was refreshed and checked'}.`], cw = d.clickWindows, f = d.findings;
  if (note) out.push(`- ${note}`);
  if (cw) {
    const by = cw.prior ? ((cw.current - cw.prior) / cw.prior) * 100 : null;
    out.push(`- Google clicks, last 28 days: ${n(cw.current)}${cw.prior == null ? '' : by != null && cw.prior >= 30 ? `, ${Math.abs(by) < 0.5 ? 'the same as' : `${by > 0 ? 'up' : 'down'} ${Math.round(Math.abs(by))}% on`} the 28 before` : ` (${n(cw.prior)} in the 28 before)`}`);
  }
  const last = (d.auditDeltas ?? []).filter(a => a.runId === f?.runId).pop();
  if (d.healthScore) out.push(`- Site health: ${n(d.healthScore.score)} out of 100`);
  if (last && !last.skipped) out.push(`- Since the last audit: ${n(last.opened ?? 0)} new ${last.opened === 1 ? 'finding' : 'findings'}, ${n(last.resolved ?? 0)} fixed`);
  const c = d.drift?.counts;
  if (c && !d.drift?.staleness && (c.nowErroring || c.noindexAdded)) out.push(`- Since the last crawl: ${[c.nowErroring && `${n(c.nowErroring)} ${c.nowErroring === 1 ? 'page' : 'pages'} stopped working`, c.noindexAdded && `${n(c.noindexAdded)} ${c.noindexAdded === 1 ? 'page was' : 'pages were'} hidden from Google`].filter(Boolean).join(', ')}`, ...d.drift!.top.filter(t => t.severity === 'crit').slice(0, 5).map(t => `  ${t.urlKey}`));
  const top = (f?.byCheck ?? []).filter(c => c.severity === 'crit' || c.severity === 'high').sort((a, b) => (b.best ?? b.priority) - (a.best ?? a.priority)).slice(0, 3);
  if (top.length) out.push('- Worth fixing first:', ...top.map(c => `  ${words(c.check_id)}${c.urls ? ` (${pagesText(c, n)})` : ''}`));
  return out.join('\n');
}

export interface ScheduleDeps {
  dataDir: () => string;
  /** The queue to use now: this process, or the job runner when one is alive. */
  pick: () => JobManager;
  jobs: JobDeps;
  audit?: (siteUrl: string) => Promise<unknown>;
  data?: (siteUrl: string) => Promise<DashboardData>;
  post?: (webhook: string, text: string) => Promise<void>;
  log?: (m: string) => void;
}
const set = (s: ResearchStore, site: string, result: string, now: Date): void => { s.db.prepare('UPDATE site_schedule SET last_at = ?, last_result = ? WHERE site_url = ?').run(now.toISOString(), result, site); };

/** Starts each site that is due. The next time counts from now, so a computer that was off catches up once. */
export function startDue(s: ResearchStore, o: ScheduleDeps, now = new Date()): string[] {
  const started: string[] = [];
  for (const r of s.db.prepare('SELECT * FROM site_schedule WHERE next_at <= ? AND job_id IS NULL ORDER BY next_at').all(now.toISOString()) as Row[]) {
    // Its data was deleted: a refresh would bring the site back.
    if (!existsSync(dbPathFor(o.dataDir(), r.site_url))) { deleteSchedule(s, r.site_url); continue; }
    // Something is writing this site already (a sync alone would refuse the refresh, and the week with it): look again next minute.
    if (liveCrawlKind(o.dataDir(), r.site_url) || o.pick().liveForScope?.(jobScopeFor(o.dataDir(), r.site_url), COLLECTION_KINDS)) continue;
    // Taken before it is started, so that two programs looking at once start it once.
    if (s.db.prepare("UPDATE site_schedule SET next_at = ?, job_id = 'starting', last_at = ? WHERE site_url = ? AND next_at = ? AND job_id IS NULL").run(due(r.every, r.day, now), now.toISOString(), r.site_url, r.next_at).changes !== 1) continue;
    try {
      const id = submitJob(o.pick(), 'refresh', { siteUrl: r.site_url, ranks: false, audit: false }, o.jobs, jobScopeFor(o.dataDir(), r.site_url));
      s.db.prepare('UPDATE site_schedule SET job_id = ?, last_at = ? WHERE site_url = ?').run(id, now.toISOString(), r.site_url); started.push(r.site_url);
    } catch (e) { s.db.prepare('UPDATE site_schedule SET job_id = NULL WHERE site_url = ?').run(r.site_url); set(s, r.site_url, `Could not start: ${e instanceof Error ? e.message : String(e)}`, now); }
  }
  return started;
}
/** Marks a site whose audit has begun, and how long one may take before it is begun again. */
const AUDITING = 'auditing:', AUDIT_MS = 3600000;
/** Audits and reports each site whose refresh has ended. */
export async function finishDone(s: ResearchStore, o: ScheduleDeps, now = new Date()): Promise<void> {
  for (const r of s.db.prepare('SELECT * FROM site_schedule WHERE job_id IS NOT NULL').all() as Row[]) {
    // The refresh was done and its audit was not: the program was closed in between. Its audit is still owed.
    const owed = r.job_id!.startsWith(AUDITING), jid = owed ? r.job_id!.slice(AUDITING.length) : r.job_id!;
    if (owed && now.getTime() - Date.parse(r.last_at ?? '') < AUDIT_MS) continue;
    const queue = r.job_id === 'starting' ? null : o.pick(), job = queue?.get(jid), old = !r.last_at || now.getTime() - Date.parse(r.last_at) > STUCK_MS;
    // A busy job can miss its sign of life for a while. Only a long silence means it has died.
    if (!owed && job?.state === 'interrupted' && queue?.possiblyRunning?.().some(j => j.id === jid)) continue;
    if (!owed && !old && (!job || job.state === 'running' || job.state === 'queued')) continue; // a refresh that takes over a day has died without a word
    const go = owed ? r.tries < TRIES : job?.state === 'completed', mark = go ? AUDITING + jid : null;
    if (s.db.prepare('UPDATE site_schedule SET job_id = ?, last_at = ?, tries = ? WHERE site_url = ? AND job_id = ? AND last_at IS ?').run(mark, now.toISOString(), owed ? r.tries + 1 : r.tries, r.site_url, r.job_id, r.last_at).changes !== 1) continue;
    if (owed && !go) { s.db.prepare('UPDATE site_schedule SET tries = 0 WHERE site_url = ?').run(r.site_url); set(s, r.site_url, 'Refreshed, but the audit did not finish.', now); continue; }
    const domain = r.site_url.replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/\/$/, '');
    if (!go) {
      // A closed laptop, most often: one more try an hour later.
      if (job?.state !== 'cancelled' && r.tries + 1 < TRIES) { s.db.prepare('UPDATE site_schedule SET tries = tries + 1, next_at = ? WHERE site_url = ?').run(new Date(now.getTime() + AGAIN_MS).toISOString(), r.site_url); set(s, r.site_url, 'It stopped before the end. It will try again in an hour.', now); continue; }
      const why = job?.state === 'cancelled' ? 'You stopped it.' : `It did not finish${job?.error ? `: ${job.error}` : '.'}`; s.db.prepare('UPDATE site_schedule SET tries = 0 WHERE site_url = ?').run(r.site_url); set(s, r.site_url, why, now);
      if (r.webhook && job?.state !== 'cancelled') try { await (o.post ?? send)(r.webhook, `${domain}: the scheduled refresh did not finish. ${why}`); } catch { /* the result on the Settings page says what happened */ }
      continue;
    }
    if (!owed) s.db.prepare('UPDATE site_schedule SET tries = 0 WHERE site_url = ?').run(r.site_url);
    let result: string;
    try {
      const j = (job?.result ?? {}) as Record<string, unknown>, note = [j.gscSkipped && 'Search Console is not connected, so its figures are not new.', j.inspectError && `Google's view of your pages could not be read: ${String(j.inspectError)}`].filter(Boolean).join(' ') || null;
      await (o.audit ?? (site => runAuditAsync(o.dataDir(), site, { topLimit: 1 })))(r.site_url); result = 'Refreshed and audited.';
      const hook = (): string | null => (s.db.prepare('SELECT webhook FROM site_schedule WHERE site_url = ?').pluck().get(r.site_url) as string | null | undefined) ?? null;
      if (hook()) { const text = siteSummary(domain, await (o.data ?? (site => getDashboardDataAsync(o.dataDir(), site)))(r.site_url), note), to = hook(); if (to) { await (o.post ?? send)(to, text); result = 'Refreshed, audited and summary sent.'; } } // read again: it may have been removed meanwhile
    } catch (e) { result = `Refreshed, then a problem: ${e instanceof Error ? e.message : String(e)}`; }
    s.db.prepare('UPDATE site_schedule SET job_id = NULL, tries = 0 WHERE site_url = ? AND job_id = ?').run(r.site_url, mark);
    set(s, r.site_url, result, new Date()); o.log?.(`${domain}: ${result}`);
  }
}
/** Looks once a minute while the dashboard or the console is running. */
export function startSchedules(o: ScheduleDeps): () => void {
  let busy = false;
  const tick = async (): Promise<void> => {
    sweepUploads(o.dataDir());
    if (busy || !ResearchStore.exists(o.dataDir())) return; busy = true;
    let s: ResearchStore | null = null;
    try { s = new ResearchStore(o.dataDir()); await finishDone(s, o); startDue(s, o); } catch (e) { console.error(`[schedule] ${e instanceof Error ? e.message : String(e)}`); } finally { s?.close(); busy = false; }
  };
  sweepUploads(o.dataDir());
  const first = setTimeout(() => void tick(), 30_000), t = setInterval(() => void tick(), TICK_MS);
  first.unref?.(); t.unref?.();
  return () => { clearTimeout(first); clearInterval(t); };
}
