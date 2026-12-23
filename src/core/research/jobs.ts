/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { CLOSED, crawledAt, endOf, pageText } from '../../audit/checks-industry.js';
import { typesOf } from '../../audit/schemaTypes.js';
import { parseJsonLdNodes } from '../../audit/templates.js';
import { GoogleError, type Google } from '../googleApi.js';
import { gscFreshness } from '../gscFreshness.js';
import { pageRowsFor } from '../gscPageTotals.js';
import { hasGscRows } from '../gscRows.js';
import type { ProbeResult } from '../probeUrls.js';
import { notes, share, short, type View } from './base.js';
import { withSite, words } from './lists.js';
import type { ResearchStore } from './store.js';
import { DASH_NOTE, type Cell, type Payload } from './types.js';

/** Job pages: which are open, which should close, which roles lack a page of their own, and what to tell Google. */
const DAYS = 28;
export type NoticeType = 'URL_UPDATED' | 'URL_DELETED';
export interface Notice { url: string; type: NoticeType; why: string }
const plain = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : typeof (v as any)?.name === 'string' ? (v as any).name.trim() : '');
interface JobPage { k: string; url: string; title: string; company: string; ends: number | null; endText: string | null; posted: number | null; closed: boolean; status: number; indexable: boolean; inMap: boolean; links: number; clicks: number | null; now: 'Open' | 'Expired' | 'Closed, but marked up as open' | 'Open, with no end date' | 'Hidden from Google'; todo: string }
/** The role without its place, level of pay or reference: "Nurse - Leeds (Nights)" is "nurse". What follows a comma is often the role itself: "Director, Delivery". */
export const roleOf = (title: string): string => title.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').split(/\s[-–|·/]\s/)[0].replace(/[£$€]\S*|\b\d[\d.,]*k?\b/g, ' ').replace(/[\s,]+$/, '').replace(/\s+/g, ' ').trim();

function readJobs(adb: AuditDatabase): { jobs: JobPage[]; notices: Notice[]; unseen: number; undated: number; compared: boolean; end: string | null; lists: { url: string; words: Set<string>; to: Set<string> }[] } {
  const db = adb.db, end = hasGscRows(db) ? gscFreshness(db).effectiveMax : null, at = crawledAt({ db, gscMaxDate: end });
  const clicks = end ? new Map((db.prepare(`SELECT page_key k, SUM(clicks) c FROM ${pageRowsFor(db, end, DAYS).table} WHERE date > date(@end, '-${DAYS} days') AND date <= @end GROUP BY page_key`).all({ end }) as { k: string; c: number }[]).map(r => [r.k, r.c])) : null;
  const map = new Set((db.prepare('SELECT url_key k FROM sitemap_urls').all() as { k: string }[]).map(r => r.k)), jobs: JobPage[] = [], isJob = new Set<string>();
  for (const r of db.prepare(`SELECT url_key k, url, h1, status_code s, indexable i, inlink_count n, json_ld j, body_chunks b FROM pages WHERE json_ld LIKE '%JobPosting%' AND status_code = 200 AND is_internal IS NOT 0`).iterate() as Iterable<{ k: string; url: string; h1: string | null; s: number; i: number | null; n: number | null; j: string | null; b: string | null }>) {
    const l = parseJsonLdNodes(r.j).filter(n => typesOf(n).includes('jobposting')); if (l.length !== 1) continue; // a list of jobs is not a job
    const p = l[0], ends = endOf(p.validThrough), closed = CLOSED.test(pageText(r.b)?.text ?? ''), expired = ends != null && ends < at, inMap = map.has(r.k), links = r.n ?? 0; isJob.add(r.k);
    const now: JobPage['now'] = expired ? 'Expired' : closed ? 'Closed, but marked up as open' : r.i !== 1 ? 'Hidden from Google' : ends == null ? 'Open, with no end date' : 'Open';
    jobs.push({
      k: r.k, url: r.url, title: plain(p.title) || r.h1 || r.url, company: plain(p.hiringOrganization), ends, endText: ends == null ? null : plain(p.validThrough).slice(0, 10), posted: endOf(p.datePosted), closed, status: r.s, indexable: r.i === 1, inMap, links, clicks: clicks ? clicks.get(r.k) ?? 0 : null, now,
      todo: now === 'Closed, but marked up as open' ? 'Set validThrough to a past date, or take out the markup' : now === 'Expired' ? (inMap || links ? `Take it out of ${[inMap && 'the sitemap', links && 'your own links'].filter(Boolean).join(' and ')}` : 'Nothing') : now === 'Hidden from Google' ? 'Check that this is meant' : now === 'Open, with no end date' ? 'Add validThrough if the job has a closing date' : 'Nothing',
    });
  }
  // What changed between the last two crawls. A page the newer crawl never reached is not known to be gone.
  const crawls = (db.prepare(`SELECT crawl_id id, MIN(captured_at) at FROM page_snapshots GROUP BY crawl_id ORDER BY MAX(captured_at) DESC LIMIT 2`).all() as { id: string; at: string }[]), notices: Notice[] = []; let unseen = 0, undated = 0;
  if (crawls.length === 2) {
    const was = new Set((db.prepare(`SELECT url_key k FROM page_snapshots WHERE crawl_id = ? AND status_code = 200 AND schema_types LIKE '%JobPosting%'`).all(crawls[1].id) as { k: string }[]).map(r => r.k)), before = new Set((db.prepare(`SELECT url_key k FROM page_snapshots WHERE crawl_id = ?`).all(crawls[1].id) as { k: string }[]).map(r => r.k)), since = Date.parse(crawls[1].at.slice(0, 10)) - 86400000;
    for (const j of jobs) {
      if (!j.now.startsWith('Open') || was.has(j.k)) continue;
      // The earlier crawl may have stopped before this page, so only the job's own date says it is new.
      if (before.has(j.k)) notices.push({ url: j.url, type: 'URL_UPDATED', why: 'Now a job page' }); else if (j.posted == null) undated++; else if (j.posted >= since) notices.push({ url: j.url, type: 'URL_UPDATED', why: 'New job' });
    }
    const page = db.prepare(`SELECT url, status_code s, indexable i, robots r FROM pages WHERE url_key = ?`);
    for (const k of was) {
      if (isJob.has(k)) { const j = jobs.find(x => x.k === k)!; if (j.now === 'Expired') notices.push({ url: j.url, type: 'URL_UPDATED', why: 'Expired: the page now says so' }); continue; }
      const p = page.get(k) as { url: string; s: number | null; i: number | null; r: string | null } | undefined;
      if (!p) { unseen++; continue; }
      if (p.s === 404 || p.s === 410) notices.push({ url: p.url, type: 'URL_DELETED', why: `Gone: answers ${p.s}` }); else if (p.s === 200) notices.push(/noindex/i.test(p.r ?? '') ? { url: p.url, type: 'URL_DELETED', why: 'Marked noindex' } : { url: p.url, type: 'URL_UPDATED', why: 'No longer marked up as a job' });
    }
  }
  // A page lists jobs when it links to at least two of them.
  const listing = new Map<string, Set<string>>(), jobKeys = new Set(jobs.map(j => j.k));
  for (const l of db.prepare(`SELECT DISTINCT source_key s, target_key t FROM links WHERE is_internal = 1 AND target_key IN (SELECT url_key FROM pages WHERE json_ld LIKE '%JobPosting%')`).iterate() as Iterable<{ s: string; t: string }>) if (jobKeys.has(l.t)) (listing.get(l.s) ?? listing.set(l.s, new Set()).get(l.s)!).add(l.t);
  const lists = (db.prepare(`SELECT url, url_key k, COALESCE(title, '') || ' ' || COALESCE(h1, '') t FROM pages WHERE status_code = 200 AND indexable = 1 AND is_internal IS NOT 0 AND (json_ld IS NULL OR json_ld NOT LIKE '%JobPosting%')`).all() as { url: string; k: string; t: string }[]).filter(r => listing.has(r.k)).map(r => ({ url: r.url, words: words(r.t), to: listing.get(r.k)! }));
  return { jobs, notices, unseen, undated, compared: crawls.length === 2, end, lists };
}

export const PER_DAY = 200, PER_PRESS = 25;
/** Google counts a day from midnight in California. */
export const pacificDay = (t: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
export const sentToday = (s: ResearchStore, now = new Date()): number => (s.db.prepare('SELECT COUNT(*) n FROM indexing_sent WHERE day = ?').get(pacificDay(now)) as { n: number }).n;

export const jobsView: View = {
  id: 'jobs', group: 'By industry', label: 'Job listings', question: 'Which jobs are open, which should close, and what does Google need to know?', free: true, live: true, needsSite: true, fields: [],
  title: a => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, ''), plan: () => [],
  run: async (a, ctx): Promise<Payload> => {
    const r = withSite(ctx.dataDir, a.siteUrl, readJobs); if (!r) throw new Error('Crawl this site first. It is free.');
    if (!r.jobs.length && !r.notices.length) throw new Error('No page of this site is marked up as a single job, so there is nothing to follow. Add JobPosting markup to each job page, then crawl again.');
    const n = (w: JobPage['now']): number => r.jobs.filter(j => j.now === w).length, open = r.jobs.filter(j => j.now.startsWith('Open')), wrong = n('Closed, but marked up as open'), tidy = r.jobs.filter(j => j.now === 'Expired' && j.todo !== 'Nothing').length;
    // Told since the last crawl, or this week. What was told before that may have changed again since.
    const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString(), crawledAt = withSite(ctx.dataDir, a.siteUrl, adb => adb.db.prepare("SELECT MAX(REPLACE(SUBSTR(started_at, 1, 19), 'T', ' ')) FROM crawl_metadata WHERE status = 'completed'").pluck().get() as string | null) ?? '';
    const sent = new Map((ctx.store.db.prepare(`SELECT url, type, MAX(sent_at) at FROM indexing_sent GROUP BY url, type`).all() as { url: string; type: string; at: string }[]).filter(x => x.at >= weekAgo || x.at.replace('T', ' ').slice(0, 19) >= crawledAt).map(x => [`${x.type} ${x.url}`, x.at.slice(0, 10)]));
    const by = new Map<string, JobPage[]>(); for (const j of open) { const k = roleOf(j.title); if (k) (by.get(k) ?? by.set(k, []).get(k)!).push(j); }
    const roles = [...by].map(([role, l]) => { const w = words(role), page = [...r.lists].filter(p => w.size && [...w].every(x => p.words.has(x)) && l.filter(j => p.to.has(j.k)).length >= Math.min(2, l.length)).sort((x, y) => x.words.size - y.words.size)[0]; return { role: role[0].toUpperCase() + role.slice(1), l, clicks: r.end ? l.reduce((s, j) => s + (j.clicks ?? 0), 0) : null, page: page?.url ?? null }; }).sort((x, y) => y.l.length - x.l.length || (y.clicks ?? 0) - (x.clicks ?? 0));
    const none = roles.filter(x => x.l.length >= 3 && !x.page).length, order = ['Closed, but marked up as open', 'Expired', 'Open, with no end date', 'Hidden from Google', 'Open'], todo = r.notices.filter(x => !sent.has(`${x.type} ${x.url}`));
    return {
      verdict: wrong ? `${short(wrong)} ${wrong === 1 ? 'job says it is' : 'jobs say they are'} closed but ${wrong === 1 ? 'is' : 'are'} still offered to Google as open. Fix ${wrong === 1 ? 'this' : 'these'} first: Google can penalise a site for it.` : tidy ? `${short(tidy)} expired ${tidy === 1 ? 'job is' : 'jobs are'} still in your sitemap or your own links.` : none ? `No job needs closing. ${short(none)} ${none === 1 ? 'role has' : 'roles have'} three or more open jobs and no page listing them.` : 'No job needs closing.',
      facts: [{ label: 'Open jobs', value: open.length, kind: 'num' }, { label: 'Expired, page still up', value: n('Expired'), kind: 'num' }, { label: 'Closed, but marked up as open', value: wrong, kind: 'num' }, { label: `Clicks to jobs, ${DAYS} days`, value: r.end ? r.jobs.reduce((s, j) => s + (j.clicks ?? 0), 0) : null, kind: 'num', note: r.end ? `${share(open.filter(j => j.clicks).length, open.length) ?? 0}% of open jobs had a click` : undefined }], charts: [],
      tables: [
        { id: 'jobs', label: 'Jobs', facet: 'now', columns: [{ key: 'job', label: 'Job', kind: 'text' }, { key: 'now', label: 'State', kind: 'text' }, { key: 'todo', label: 'What to do', kind: 'text' }, { key: 'ends', label: 'Ends', kind: 'text' }, { key: 'clicks', label: `Clicks, ${DAYS} days`, kind: 'num' }, { key: 'company', label: 'Company', kind: 'text' }, { key: 'links', label: 'Links from your pages', kind: 'num' }, { key: 'page', label: 'Page', kind: 'url' }],
          rows: [...r.jobs].sort((x, y) => order.indexOf(x.now) - order.indexOf(y.now) || Number(x.todo === 'Nothing') - Number(y.todo === 'Nothing') || (y.clicks ?? 0) - (x.clicks ?? 0)).slice(0, 2000).map((j): Cell[] => [j.title, j.now, j.todo, j.endText, j.clicks, j.company || null, j.links, j.url]) },
        { id: 'roles', label: 'Roles', about: 'Open jobs with the same title. People search for a role, not for one advert, and a page listing the role stays when each job goes.', columns: [{ key: 'role', label: 'Role', kind: 'text' }, { key: 'open', label: 'Open jobs', kind: 'num' }, { key: 'clicks', label: `Clicks, ${DAYS} days`, kind: 'num' }, { key: 'list', label: 'Page listing them', kind: 'url' }, { key: 'do', label: 'What to do', kind: 'text' }],
          rows: roles.slice(0, 500).map((x): Cell[] => [x.role, x.l.length, x.clicks, x.page, x.page ? 'Link to it from each of these jobs' : x.l.length >= 3 ? 'Make a page listing them' : 'Nothing: too few jobs']) },
        { id: 'tell', label: 'To tell Google', about: 'What changed between your last two crawls.', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'type', label: 'Tell Google', kind: 'text' }, { key: 'why', label: 'Why', kind: 'text' }, { key: 'sent', label: 'Sent', kind: 'text' }],
          rows: r.notices.map((x): Cell[] => [x.url, x.type === 'URL_DELETED' ? 'Removed' : 'New or changed', x.why, sent.get(`${x.type} ${x.url}`) ?? null]), empty: r.compared ? 'No job page changed between your last two crawls.' : 'This needs two crawls to compare. Crawl again when jobs have changed.' },
      ],
      ...(todo.length && ctx.google ? { notify: { waiting: todo.length, left: Math.max(0, PER_DAY - sentToday(ctx.store)), press: PER_PRESS } } : {}),
      notes: notes(r.unseen > 0 && `${short(r.unseen)} ${r.unseen === 1 ? 'job page was' : 'job pages were'} not reached by the last crawl. That does not mean ${r.unseen === 1 ? 'it is' : 'they are'} gone, so ${r.unseen === 1 ? 'it is' : 'they are'} not listed.`, r.jobs.length > 2000 && `Showing 2,000 of ${short(r.jobs.length)} jobs.`, r.undated > 0 && `${short(r.undated)} open ${r.undated === 1 ? 'job has' : 'jobs have'} no datePosted, so we cannot say if ${r.undated === 1 ? 'it is' : 'they are'} new. Google asks for that date.`, roles.length > 500 && `Showing the 500 roles with the most jobs, of ${short(roles.length)}.`,
        'Pages that mark up several jobs are left out: Google allows the markup only on a page about one job.', !r.end && 'There are no Search Console figures for this site yet.', DASH_NOTE),
    };
  },
};

/** Pages passed over in this session go to the back, so that they never keep the ones behind them waiting. */
const passedOver = new WeakMap<ResearchStore, Set<string>>();
export const lastOnes = <T extends { url: string }>(s: ResearchStore, l: T[]): T[] => { const p = passedOver.get(s); return p ? [...l.filter(x => !p.has(x.url)), ...l.filter(x => p.has(x.url))] : l; };
export const passOver = (s: ResearchStore, urls: string[]): void => { const p = passedOver.get(s) ?? new Set<string>(); passedOver.set(s, p); urls.forEach(u => p.add(u)); };
const API = 'https://indexing.googleapis.com/v3/urlNotifications:publish', SCOPE = 'https://www.googleapis.com/auth/indexing';
export interface NotifyResult { sent: number; left: number; waiting: number; skipped: { url: string; why: string }[]; stopped: string | null }
/**
 * Tells Google about job pages, from a saved result and never from addresses the page sends. Each is read
 * again first: a wrong notice is worse than none. Stops at the first refusal.
 */
export async function notifyGoogle(o: { store: ResearchStore; payload: Payload; google: Google; probe: (urls: string[]) => Promise<ProbeResult[]>; now?: Date }): Promise<NotifyResult> {
  const now = o.now ?? new Date(), day = pacificDay(now), t = o.payload.tables.find(x => x.id === 'tell'), done = o.store.db.prepare('SELECT 1 FROM indexing_sent WHERE url = ? AND type = ? AND sent_at >= ?');
  // The same address can be sent again another week, when it has changed again.
  const recent = new Date(now.getTime() - 7 * 86400000).toISOString(), all = (t?.rows ?? []).filter(r => r[3] == null).map(r => ({ url: String(r[0]), type: (r[1] === 'Removed' ? 'URL_DELETED' : 'URL_UPDATED') as NoticeType })).filter(n => !done.get(n.url, n.type, recent));
  const left = Math.max(0, PER_DAY - sentToday(o.store, now)); if (!left) throw new Error(`Google takes ${PER_DAY} of these a day, and you have sent that many. Try again tomorrow.`);
  const batch = lastOnes(o.store, all).slice(0, Math.min(PER_PRESS, left)), out: NotifyResult = { sent: 0, left, waiting: all.length, skipped: [], stopped: null }; if (!batch.length) return out;
  const live = new Map((await o.probe(batch.map(b => b.url))).map(r => [r.url, r])), keep = o.store.db.prepare('INSERT INTO indexing_sent (url, type, sent_at, day) VALUES (?, ?, ?, ?)');
  for (const b of batch) {
    const p = live.get(b.url), hidden = /noindex|(?:^|[\s,:])none(?:$|[\s,])/i.test([p?.metaRobots, p?.xRobotsTag].map(x => (x ?? "").replace(/max-image-preview\s*:\s*\w+/gi, "")).join(" ")), gone = p?.status === 404 || p?.status === 410 || (p?.status === 200 && hidden);
    const why = !p || p.status == null ? 'It did not answer just now' : b.type === 'URL_DELETED' ? (gone ? null : `It answers ${p.status}, so it is not gone`) : p.status !== 200 ? `It answers ${p.status}` : hidden ? 'It is marked noindex' : null;
    if (why) { out.skipped.push({ url: b.url, why }); continue; }
    try { await o.google.call(API, { scope: SCOPE, method: 'POST', body: { url: b.url, type: b.type } }); } catch (e) { out.stopped = refusal(e, o.google.email); break; }
    keep.run(b.url, b.type, now.toISOString(), day); out.sent++; out.left--; out.waiting--;
  }
  passOver(o.store, out.skipped.map(x => x.url));
  return out;
}
function refusal(e: unknown, email: string): string {
  const g = e instanceof GoogleError ? e : null, said = e instanceof Error ? e.message : String(e);
  if (g?.reason === 'SERVICE_DISABLED' || /has not been used|is disabled/i.test(said)) return 'Turn on "Web Search Indexing API" in the Google Cloud project of your service account, wait a few minutes, then try again.';
  if (g?.status === 403) return `Google says this account does not own the site. In Search Console: Settings, Users and permissions, and make ${email} an Owner.`;
  if (g?.status === 429) return 'Google says that is enough for today. Try again tomorrow.';
  return `Google said: ${said}`;
}
