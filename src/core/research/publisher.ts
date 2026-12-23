/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { articles, authorsOf, endOf } from '../../audit/checks-industry.js';
import { AI_BOTS } from '../aiBots.js';
import { AI_DATA_START, buildAiSearch, SURFACE_TABLE, surfacesSynced, type SurfaceId } from '../gscSurfaces.js';
import { gscFreshness } from '../gscFreshness.js';
import { pageRowsFor, pageTotalsRange } from '../gscPageTotals.js';
import { hasGscRows } from '../gscRows.js';
import { latestRobotsTxt } from '../robotsStore.js';
import { robotsVerdict, rulesFromText } from '../robots.js';
import { notes, round, share, short, shortTitle, type RunCtx, type View } from './base.js';
import { withSite, withSiteAsync } from './lists.js';
import { near, sitePages } from './siteText.js';
import { DASH_NOTE, type Cell } from './types.js';

/** For publishers, and anyone with articles: where Google's visitors come from, who and what earns them, and what AI crawlers may take. */
const DAYS = 28, DAY = 86400000, MOST = 500;
const back = (d: string, n: number): string => new Date(Date.parse(d) - n * DAY).toISOString().slice(0, 10);
const siteTitle = (s: string | null): string => String(s).replace(/^sc-domain:|^https?:\/\/|\/$/g, '');
const lastDay = (adb: AuditDatabase): string | null => (hasGscRows(adb.db) ? gscFreshness(adb.db).effectiveMax : null);
const NO_GSC = 'This site holds no Search Console figures yet. Sync Search Console first, which is free.';

// ── Google traffic by type ───────────────────────────────────────────────────────────────────
const TYPES: { id: SurfaceId; label: string; what: string }[] = [
  { id: 'discover', label: 'Discover', what: 'The feed in the Google app and on Android phones' },
  { id: 'google_news', label: 'Google News', what: 'The Google News site and app' },
  { id: 'news', label: 'News tab', what: 'The News tab in Google Search' },
  { id: 'image', label: 'Images tab', what: 'The Images tab in Google Search' },
  { id: 'video', label: 'Videos tab', what: 'The Videos tab in Google Search' },
  { id: 'visual', label: 'Lens and image searches', what: 'Google Lens, Circle to Search and searches made with a picture' },
];
const API = 'https://www.googleapis.com/webmasters/v3/sites', READ = 'https://www.googleapis.com/auth/webmasters.readonly';
/** The last days by the hour, straight from Search Console: stored figures are by the day. */
async function byTheHour(ctx: RunCtx, siteUrl: string, now = new Date()): Promise<{ hours: { x: string; y: number }[]; pages: { url: string; clicks: number; before: number; shown: number }[]; to: string } | null> {
  if (!ctx.google) return null;
  const ask = (dimensions: string[]): Promise<any> => ctx.google!.call(`${API}/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, { scope: READ, method: 'POST', body: { startDate: back(now.toISOString(), 4), endDate: now.toISOString().slice(0, 10), dimensions, dataState: 'hourly_all', rowLimit: 25000 } });
  const all = ((await ask(['hour']))?.rows ?? []).map((r: any) => ({ x: String(r.keys?.[0] ?? '').slice(0, 13), y: Number(r.clicks) || 0 })).filter((p: { x: string }) => /^\d{4}-\d\d-\d\dT\d\d$/.test(p.x)).sort((a: any, b: any) => a.x.localeCompare(b.x));
  if (!all.length) return null;
  const at = (x: string): number => Date.parse(`${x}:00:00Z`), end = at(all[all.length - 1].x), have = new Map(all.map((p: { x: string; y: number }) => [p.x, p.y]));
  // Google leaves out an hour with nothing in it.
  const hours = Array.from({ length: 72 }, (_, i) => new Date(end - (71 - i) * 3600000).toISOString().slice(0, 13)).filter(x => x >= all[0].x).map(x => ({ x, y: Number(have.get(x) ?? 0) }));
  const by = new Map<string, { url: string; clicks: number; before: number; shown: number }>();
  for (const r of (await ask(['page', 'hour']))?.rows ?? []) {
    const age = (end - at(String(r.keys?.[1]).slice(0, 13))) / 3600000; if (!(age >= 0 && age < 48)) continue;
    // Google lists a jump to a heading as an address of its own.
    const url = String(r.keys[0]).split('#')[0], e = by.get(url) ?? { url, clicks: 0, before: 0, shown: 0 }; if (age < 24) { e.clicks += r.clicks; e.shown += r.impressions; } else e.before += r.clicks; by.set(url, e);
  }
  return { hours, pages: [...by.values()].filter(p => p.clicks || p.before).sort((a, b) => b.clicks - a.clicks || b.before - a.before), to: all[all.length - 1].x };
}
export const trafficTypes: View = {
  id: 'traffic', group: 'By industry', label: 'Google traffic by type', question: 'How much comes from Discover, Google News, images and AI answers?', free: true, live: true, needsSite: true, fields: [],
  title: a => siteTitle(a.siteUrl), plan: () => [],
  run: async (a, ctx) => {
    const held = withSite(ctx.dataDir, a.siteUrl, adb => {
      const end = lastDay(adb), s = end ? buildAiSearch(adb.db, end, DAYS, 1) : null; if (!end || !s) return null;
      const T = pageRowsFor(adb.db, s.to, DAYS * 2).table, got = surfacesSynced(adb.db);
      const web = adb.db.prepare(`SELECT page_key k, SUM(clicks) c FROM ${T} WHERE date BETWEEN ? AND ? GROUP BY page_key`).all(s.from, s.to) as { k: string; c: number }[], was = back(s.from, DAYS);
      const total = (from: string, to: string): number => (adb.db.prepare(`SELECT COALESCE(SUM(clicks), 0) c FROM ${T} WHERE date BETWEEN ? AND ?`).get(from, to) as { c: number }).c;
      const each = adb.db.prepare(`SELECT surface s, page_key k, MIN(page) url, SUM(clicks) c, SUM(impressions) i FROM ${SURFACE_TABLE} WHERE date BETWEEN ? AND ? GROUP BY surface, page_key`).all(s.from, s.to) as { s: SurfaceId; k: string; url: string; c: number; i: number }[];
      const had = new Map((adb.db.prepare(`SELECT surface s, SUM(clicks) c FROM ${SURFACE_TABLE} WHERE date BETWEEN ? AND ? GROUP BY surface`).all(was, back(s.from, 1)) as { s: SurfaceId; c: number }[]).map(r => [r.s, r.c]));
      const urls = new Map((adb.db.prepare(`SELECT url_key k, url FROM pages`).all() as { k: string; url: string }[]).map(r => [r.k, r.url]));
      const first = adb.db.prepare(`SELECT MIN(date) FROM ${T}`).pluck().get() as string | null, full = !!first && first <= back(was, -3);
      return { full, s, web: new Map(web.map(r => [r.k, r.c])), webNow: total(s.from, s.to), webWas: total(was, back(s.from, 1)), each, had, urls, got };
    });
    if (!held) throw new Error(NO_GSC);
    const { s, got } = held; let live: Awaited<ReturnType<typeof byTheHour>> = null, failed: string | null = null;
    ctx.say('Reading the last three days by the hour');
    try { live = await byTheHour(ctx, a.siteUrl!); } catch (e) { failed = e instanceof Error ? e.message : String(e); }
    // A type that was synced and has no rows had no visitors. One never synced is not known.
    const now = (id: SurfaceId): number | null => (got.has(id) ? s.surfaces[id].clicks : null), rows = TYPES.map(t => ({ ...t, clicks: now(t.id), // Lens figures start at a date Google does not give, so nothing before the first one is known. The others go back 16 months.
      was: t.id === 'visual' ? s.surfaces.visual.prevClicks : got.has(t.id) && held.full ? held.had.get(t.id) ?? 0 : null, shown: got.has(t.id) ? s.surfaces[t.id].impressions : null }));
    const change = (n: number | null, was: number | null): number | null => (n == null || !was ? null : share(n - was, was)), sum = rows.reduce((n, r) => n + (r.clicks ?? 0), 0), all = held.webNow + sum, ai = now('ai_web');
    const top = [...rows].sort((x, y) => (y.clicks ?? 0) - (x.clicks ?? 0))[0], missing = rows.filter(r => r.clicks == null);
    const pages = new Map<string, Map<SurfaceId, number>>(), names = new Map(held.urls);
    for (const r of held.each) { if (!r.c) continue; if (!names.has(r.k)) names.set(r.k, r.url); (pages.get(r.k) ?? pages.set(r.k, new Map()).get(r.k)!).set(r.s, r.c); }
    const list = [...pages].map(([k, m]) => ({ url: names.get(k) ?? k, web: held.web.get(k) ?? 0, m, other: TYPES.reduce((n, t) => n + (m.get(t.id) ?? 0), 0) })).sort((x, y) => y.other - x.other || (y.m.get('ai_web') ?? 0) - (x.m.get('ai_web') ?? 0));
    const cell = (m: Map<SurfaceId, number>, id: SurfaceId): number | null => (got.has(id) ? m.get(id) ?? 0 : null);
    return {
      verdict: top.clicks ? `${top.label} is your biggest source from Google outside normal search: ${short(top.clicks)} clicks in ${DAYS} days, ${share(top.clicks, all)}% of the total.` : missing.length ? 'Some types are not measured yet. Sync Search Console to get them.' : 'All your clicks from Google came from normal search results.',
      facts: [
        { label: 'Clicks from normal search', value: held.webNow, kind: 'num', note: held.full && held.webWas ? `${short(held.webWas)} in the ${DAYS} days before` : undefined },
        { label: 'Of those, from AI answers', value: ai, kind: 'num', note: ai == null ? 'Not measured yet' : `${share(ai, held.webNow) ?? 0}% of them` },
        { label: 'Clicks from everything else', value: missing.length === rows.length ? null : sum, kind: 'num', note: `${DAYS} days to ${s.to}` },
        { label: 'Clicks in the last 24 hours', value: live ? live.hours.slice(-24).reduce((n, h) => n + h.y, 0) : null, kind: 'num', note: live ? `Normal search, ${short(live.hours.slice(-48, -24).reduce((n, h) => n + h.y, 0))} in the 24 before` : 'Not available' },
      ],
      charts: live ? [{ label: 'Clicks from normal search, by the hour', points: live.hours }] : [],
      tables: [
        { id: 'types', label: 'By type', about: `${DAYS} days to ${s.to}, against the ${DAYS} before.`, columns: [{ key: 'type', label: 'Where', kind: 'text' }, { key: 'clicks', label: 'Clicks', kind: 'num' }, { key: 'before', label: 'Clicks before', kind: 'num' }, { key: 'change', label: 'Change', kind: 'change' }, { key: 'shown', label: 'Times shown', kind: 'num' }, { key: 'what', label: 'What it is', kind: 'text' }],
          rows: ([['Normal search', held.webNow, held.full ? held.webWas : null, change(held.webNow, held.full ? held.webWas : null), s.web?.impressions ?? null, 'The main results page, AI answers included']] as Cell[][]).concat(rows.map((r): Cell[] => [r.label, r.clicks, r.was, change(r.clicks, r.was), r.shown, r.what])) },
        { id: 'pages', label: 'Pages', about: 'Pages with at least one click from outside normal search, or from an AI answer. AI clicks are already inside normal search.', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'web', label: 'Normal search', kind: 'num' }, { key: 'ai', label: 'Of those, AI answers', kind: 'num' }, ...TYPES.map(t => ({ key: t.id, label: t.label, kind: 'num' as const }))],
          rows: list.slice(0, MOST).map((p): Cell[] => [p.url, p.web, cell(p.m, 'ai_web'), ...TYPES.map(t => cell(p.m, t.id))]), empty: 'No page had a click from any of these.' },
        ...(live ? [{ id: 'hours', label: 'Last 24 hours', about: 'Normal search only. The newest hours are still being counted.', columns: [{ key: 'page', label: 'Page', kind: 'url' as const }, { key: 'clicks', label: 'Clicks in the last 24 hours', kind: 'num' as const }, { key: 'before', label: 'Clicks in the 24 before', kind: 'num' as const }, { key: 'shown', label: 'Times shown in the last 24 hours', kind: 'num' as const }],
          rows: live.pages.slice(0, MOST).map((p): Cell[] => [p.url, p.clicks, p.before, p.shown]), empty: 'No clicks in the last two days.' }] : []),
      ],
      notes: notes(!held.full && `There are under ${DAYS * 2} days of figures here, so there is nothing to compare with.`, missing.length > 0 && `Not measured yet: ${missing.map(r => r.label).join(', ')}. The next Search Console sync fetches ${missing.length === 1 ? 'it' : 'them'}.`, failed ? `The figures by the hour are missing. Google said: ${failed}` : !live && 'There are no figures by the hour: Search Console did not send any.',
        live && `Hours are in California time, as Search Console counts them. The newest is ${live.to.replace('T', ', ')}:00.`, `Google's AI figures start on ${AI_DATA_START}. Search Console gives no searches for Discover or Google News.`, list.length > MOST && `Showing ${MOST} of ${short(list.length)} pages.`, DASH_NOTE),
    };
  },
};

// ── Authors, and what to do with old articles ────────────────────────────────────────────────
export type OldAdvice = 'Keep' | 'Update' | 'Merge or retire' | 'Leave for now';
/** What an article older than a year needs, from what it earns now. Null = not known, which never argues against a page. */
export function oldAdvice(p: { clicks: number; lastYear: number | null; shown: number; shownYear: number | null; position: number | null }): { what: OldAdvice; why: string } {
  if (p.lastYear != null && p.lastYear >= 10 && p.clicks < p.lastYear * 0.7) return { what: 'Update', why: `${short(p.clicks)} clicks, against ${short(p.lastYear)} in the same weeks last year` };
  if (p.clicks >= 10) return { what: 'Keep', why: p.lastYear == null ? 'Still earns clicks' : 'Still earns clicks, and holds up against last year' };
  if (p.shown >= 100 && p.position != null && p.position > 3 && p.position <= 20) return { what: 'Update', why: `Shown ${short(p.shown)} times at position ${round(p.position, 1)}, with few clicks` };
  if (p.shownYear != null && p.shownYear < 50) return { what: 'Merge or retire', why: p.shownYear ? `Shown only ${short(p.shownYear)} times in a year` : 'Not shown once in a year' };
  return { what: 'Leave for now', why: p.shownYear == null ? 'Few clicks, and less than a year of figures to judge it by' : 'Few clicks, but Google still shows it' };
}
const CLOSE = 0.55, LEAD: OldAdvice[] = ['Update', 'Merge or retire', 'Keep', 'Leave for now'];
interface Article { k: string; url: string; title: string; authors: string[]; published: string | null; changed: string | null; links: number; clicks: number; before: number | null; lastYear: number | null; shown: number; shownYear: number | null; position: number | null; feeds: number | null }
function readArticles(adb: AuditDatabase, end: string): { list: Article[]; year: boolean; feeds: boolean } {
  const range = pageTotalsRange(adb.db), year = !!range.min && range.min <= back(end, 392 - 3), { table } = pageRowsFor(adb.db, end, year ? 392 : DAYS * 2, range);
  const sum = (from: number, to: number): Map<string, { c: number; i: number; p: number | null }> => new Map((adb.db.prepare(`SELECT page_key k, SUM(clicks) c, SUM(impressions) i, SUM(position * impressions) / NULLIF(SUM(impressions), 0) p FROM ${table} WHERE date > ? AND date <= ? GROUP BY page_key`).all(back(end, from), back(end, to)) as { k: string; c: number; i: number; p: number | null }[]).map(r => [r.k, r]));
  const first = adb.db.prepare(`SELECT MIN(date) FROM ${table}`).pluck().get() as string | null, now = sum(DAYS, 0), was = first && first <= back(end, DAYS * 2 - 4) ? sum(DAYS * 2, DAYS) : null, ly = year ? sum(364 + DAYS, 364) : null, whole = year ? sum(364, 0) : null, got = surfacesSynced(adb.db), feeds = got.has('discover') && got.has('google_news');
  const fed = feeds ? new Map((adb.db.prepare(`SELECT page_key k, SUM(clicks) c FROM ${SURFACE_TABLE} WHERE surface IN ('discover', 'google_news') AND date > ? AND date <= ? GROUP BY page_key`).all(back(end, DAYS), end) as { k: string; c: number }[]).map(r => [r.k, r.c])) : null;
  const list: Article[] = [];
  for (const r of adb.db.prepare(`SELECT url_key k, url, COALESCE(title, h1, url) t, inlink_count n, json_ld j FROM pages WHERE status_code = 200 AND indexable = 1 AND is_internal IS NOT 0 AND (json_ld LIKE '%Article%' OR json_ld LIKE '%BlogPosting%')`).iterate() as Iterable<{ k: string; url: string; t: string; n: number | null; j: string | null }>) {
    const a = articles(r.j)[0]; if (!a) continue;
    const date = (v: unknown): string | null => (endOf(v) == null ? null : String(v).slice(0, 10)), n = now.get(r.k), names = authorsOf(r.j, a).map(x => x.name).filter(Boolean);
    list.push({ k: r.k, url: r.url, title: shortTitle(r.t), authors: [...new Set(names)], published: date(a.datePublished), changed: date(a.dateModified), links: r.n ?? 0, clicks: n?.c ?? 0, before: was ? was.get(r.k)?.c ?? 0 : null, lastYear: ly ? ly.get(r.k)?.c ?? 0 : null, shown: n?.i ?? 0, shownYear: whole ? whole.get(r.k)?.i ?? 0 : null, position: n?.p ?? null, feeds: fed ? fed.get(r.k) ?? 0 : null });
  }
  return { list, year, feeds };
}
export const byline: View = {
  id: 'authors', group: 'By industry', label: 'Authors and old articles', question: 'Whose articles bring people in, and which old ones need work?', free: true, live: true, needsSite: true, fields: [],
  title: a => siteTitle(a.siteUrl), plan: () => [],
  run: async (a, ctx) => {
    const r = await withSiteAsync(ctx.dataDir, a.siteUrl, async adb => {
      const end = lastDay(adb); if (!end) throw new Error(NO_GSC);
      const { list, year, feeds } = readArticles(adb, end); if (!list.length) throw new Error('No page of this site is marked up as an article, so there are no authors or dates to read. Add Article or BlogPosting markup, crawl again, then come back.');
      const cut = back(end, 365), old = list.filter(x => x.published && x.published <= cut && (!x.changed || x.changed <= cut)).map(x => ({ ...x, ...oldAdvice(x) }));
      // For each article with nothing left, the page closest in subject that people do find.
      const into = new Map<string, string>(), weak = old.filter(x => x.what === 'Merge or retire').slice(0, 300);
      if (weak.length) {
        ctx.say('Finding the closest page for each old article');
        const pages = sitePages(adb).pages.filter(p => p.kind === 'content'), v = await ctx.embed(pages.map(p => p.text)), at = new Map(pages.map((p, i) => [p.page, i])), gone = new Set(weak.map(x => x.k));
        for (const w of weak) { const i = at.get(w.k); if (i == null) continue; let best = -1, how = CLOSE; for (let j = 0; j < pages.length; j++) { if (j === i || gone.has(pages[j].page)) continue; const s = near(v[i], v[j]); if (s > how) { how = s; best = j; } } if (best >= 0) into.set(w.k, pages[best].page); }
      }
      return { end, list, year, feeds, old, into, cut };
    });
    if (!r) throw new Error(NO_GSC);
    const by = new Map<string, Article[]>(); for (const x of r.list) for (const n of x.authors.length ? x.authors : ['No author named']) (by.get(n) ?? by.set(n, []).get(n)!).push(x);
    const recent = back(r.end, 90), sum = (l: Article[], f: (x: Article) => number | null): number => l.reduce((n, x) => n + (f(x) ?? 0), 0);
    const authors = [...by].map(([name, l]) => ({ name, l, clicks: sum(l, x => x.clicks), before: sum(l, x => x.before), best: [...l].sort((x, y) => y.clicks - x.clicks)[0] })).sort((x, y) => y.clicks - x.clicks || y.l.length - x.l.length);
    const count = (w: OldAdvice): number => r.old.filter(x => x.what === w).length, upd = count('Update'), merge = count('Merge or retire'), undated = r.list.filter(x => !x.published).length;
    return {
      verdict: r.old.length ? `Of ${short(r.old.length)} articles not touched for a year, ${short(upd)} ${upd === 1 ? 'is' : 'are'} worth updating and ${short(merge)} ${merge === 1 ? 'has' : 'have'} almost no readers left.` : 'No article has gone a year without a change.',
      facts: [{ label: 'Articles', value: r.list.length, kind: 'num' }, { label: 'Authors', value: by.size - (by.has('No author named') ? 1 : 0), kind: 'num' }, { label: 'Published in the last 90 days', value: r.list.filter(x => x.published && x.published > recent).length, kind: 'num' }, { label: 'Not touched for a year', value: r.old.length, kind: 'num' }], charts: [],
      tables: [
        { id: 'old', label: 'Old articles', facet: 'what', about: `Published before ${r.cut} and not changed since, by the dates in their markup.`, columns: [{ key: 'title', label: 'Article', kind: 'text' }, { key: 'what', label: 'What to do', kind: 'text' }, { key: 'why', label: 'Why', kind: 'text' }, { key: 'clicks', label: `Clicks, ${DAYS} days`, kind: 'num' }, { key: 'lastYear', label: 'Clicks, same weeks last year', kind: 'num' }, { key: 'published', label: 'Published', kind: 'text' }, { key: 'links', label: 'Links from your pages', kind: 'num' }, { key: 'into', label: 'Closest page', kind: 'url' }, { key: 'page', label: 'Page', kind: 'url' }],
          rows: r.old.sort((x, y) => LEAD.indexOf(x.what) - LEAD.indexOf(y.what) || (y.lastYear ?? 0) - y.clicks - ((x.lastYear ?? 0) - x.clicks) || y.shown - x.shown).map((x): Cell[] => [x.title, x.what, x.why, x.clicks, x.lastYear, x.published, x.links, r.into.get(x.k) ?? null, x.url]), empty: 'Nothing here is that old.' },
        { id: 'authors', label: 'Authors', opens: { table: 'articles', column: 'author' }, about: `${DAYS} days to ${r.end}, against the ${DAYS} before. An article by two people counts for both.`, columns: [{ key: 'author', label: 'Author', kind: 'text' }, { key: 'articles', label: 'Articles', kind: 'num' }, { key: 'recent', label: 'Published in 90 days', kind: 'num' }, { key: 'clicks', label: 'Clicks from search', kind: 'num' }, { key: 'change', label: 'Change', kind: 'change' }, { key: 'each', label: 'Clicks an article', kind: 'num' }, { key: 'feeds', label: 'Clicks from Discover and Google News', kind: 'num' }, { key: 'best', label: 'Most read', kind: 'url' }],
          rows: authors.map((x): Cell[] => [x.name, x.l.length, x.l.filter(y => y.published && y.published > recent).length, x.clicks, x.before ? share(x.clicks - x.before, x.before) : null, round(x.clicks / x.l.length, 1), r.feeds ? sum(x.l, y => y.feeds) : null, x.best.clicks ? x.best.url : null]) },
        { id: 'articles', label: 'Articles', facet: 'author', columns: [{ key: 'title', label: 'Article', kind: 'text' }, { key: 'author', label: 'Author', kind: 'text' }, { key: 'clicks', label: 'Clicks from search', kind: 'num' }, { key: 'before', label: 'Clicks before', kind: 'num' }, { key: 'feeds', label: 'Clicks from Discover and Google News', kind: 'num' }, { key: 'published', label: 'Published', kind: 'text' }, { key: 'changed', label: 'Changed', kind: 'text' }, { key: 'page', label: 'Page', kind: 'url' }],
          rows: r.list.flatMap(x => (x.authors.length ? x.authors : ['No author named']).map(n => ({ x, n }))).sort((x, y) => y.x.clicks - x.x.clicks).map(({ x, n }): Cell[] => [x.title, n, x.clicks, x.before, x.feeds, x.published, x.changed, x.url]) },
      ],
      notes: notes('An author with more clicks is not a better writer: subjects differ in how many people search for them.', merge > 0 && 'Before you remove an article, check it for links from other sites and for anything you must keep. If there is a closest page, move what is still useful there and redirect. If nothing fits, leave it or return "gone" (410).',
        !r.year && 'There is less than 13 months of Search Console figures here, so nothing is compared with last year and no article is called unread.', !r.feeds && 'Discover and Google News are not measured yet. The next Search Console sync fetches them.', undated > 0 && `${short(undated)} ${undated === 1 ? 'article has' : 'articles have'} no date in the markup, so ${undated === 1 ? 'it is' : 'they are'} not in the old list.`,
        merge > 300 && 'The closest page was looked for on the first 300 only.', DASH_NOTE),
    };
  },
};

// ── What AI crawlers may take ────────────────────────────────────────────────────────────────
type Wish = 'answers' | 'all' | 'none';
const SIGNALS = { search: 'search results', 'ai-input': 'AI answers', 'ai-train': 'training' } as const;
/** The Content-Signal lines in a robots.txt: what each says about search, AI answers and training. */
export function contentSignals(txt: string): Partial<Record<keyof typeof SIGNALS, boolean>> {
  const out: Partial<Record<keyof typeof SIGNALS, boolean>> = {};
  for (const m of txt.matchAll(/^[ \t]*content-signal[ \t]*:([^\n#]*)/gim)) for (const [, k, v] of m[1].matchAll(/(search|ai-input|ai-train)\s*=\s*(yes|no)/gi)) out[k.toLowerCase() as keyof typeof SIGNALS] = v.toLowerCase() === 'yes';
  return out;
}
/** Lines to add so each crawler does what is wanted. A crawler named on its own ignores the rules for everyone, so those are repeated for any it lets in. */
export function robotsLines(txt: string, wish: Wish): { block: string[]; allow: string[]; named: string[]; lines: string[] } {
  const want = (g: 'search' | 'training'): boolean => wish === 'all' || (wish === 'answers' && g === 'search'), block: string[] = [], allow: string[] = [];
  for (const b of AI_BOTS) { const v = robotsVerdict(txt, b.token); if (v.allowed !== want(b.group)) (v.allowed ? block : allow).push(b.token); }
  const common: string[] = []; let agents: string[] = [], inRules = false;
  for (const raw of txt.split(/\r?\n/)) { const m = /^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i.exec(raw); if (!m) continue; const v = m[2].trim(); if (/^user/i.test(m[1])) { if (inRules) { agents = []; inRules = false; } agents.push(v); } else { inRules = true; if (agents.includes('*') && v && v !== '/') common.push(`${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}: ${v}`); } }
  const group = (l: string[], rules: string[]): string[] => (l.length ? [...l.map(t => `User-agent: ${t}`), ...rules, ''] : []);
  const named = [...block, ...allow].filter(t => ownGroup(txt, t));
  return { block, allow, named, lines: [...group(block, ['Disallow: /']), ...group(allow, common.length ? common : ['Disallow:'])].slice(0, -1) };
}
const agentOf = (raw: string): string | null => /^\s*user-agent\s*:\s*([^#\s]*)/i.exec(raw)?.[1].toLowerCase().split('/')[0] ?? null;
const ownGroup = (txt: string, bot: string): boolean => txt.split(/\r?\n/).some(l => agentOf(l) === bot.toLowerCase());
/** The whole file, with the crawlers to change taken out of the groups that name them and the new lines at the end. Two groups for one crawler are read as one, so lines added alone could lose to the old ones. */
export function robotsFile(txt: string, r: { named: string[]; lines: string[] }): string {
  const out: string[] = [], gone = new Set(r.named.map(x => x.toLowerCase())); let agents: string[] = [], left = 0, open = false, drop = false;
  const flush = (): void => { if (agents.length) { drop = left === 0; if (!drop) out.push(...agents); agents = []; left = 0; } };
  for (const raw of txt.split(/\r?\n/)) {
    const a = agentOf(raw);
    if (a != null) { if (!open) { agents = []; left = 0; open = true; } if (!gone.has(a)) { agents.push(raw); left++; } else if (!agents.length) agents.push(''); continue; }
    if (open && !raw.trim()) continue; // a blank line does not end a run of names
    if (open) { flush(); open = false; }
    if (drop && /^\s*(?:allow|disallow|crawl-delay|content-signal|content-usage)\s*:/i.test(raw)) continue;
    out.push(raw);
  }
  if (open) flush();
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n\n${r.lines.join('\n')}\n`;
}
export const airules: View = {
  id: 'airules', group: 'By industry', label: 'AI crawler rules', question: 'What may AI companies take from my site, and is that what I want?', free: true, needsSite: true, live: true,
  fields: [{ id: 'wish', kind: 'choice', label: 'What you want', options: [{ value: 'answers', label: 'AI answers yes, training no' }, { value: 'all', label: 'Allow both' }, { value: 'none', label: 'Allow neither' }] }],
  title: a => siteTitle(a.siteUrl), plan: () => [],
  run: async (a, ctx) => {
    const held = withSite(ctx.dataDir, a.siteUrl, adb => ({ stored: latestRobotsTxt(adb.db), home: (adb.db.prepare(`SELECT url FROM pages WHERE status_code = 200 AND is_internal IS NOT 0 ORDER BY LENGTH(url) LIMIT 1`).get() as { url: string } | undefined)?.url ?? null, urls: (adb.db.prepare(`SELECT url FROM pages WHERE status_code = 200 AND indexable = 1 AND is_internal IS NOT 0`).all() as { url: string }[]).map(r => r.url) }));
    if (!held?.home) throw new Error('Crawl this site first. It is free.');
    const origin = new URL(held.home).origin, wish = (['answers', 'all', 'none'].includes(String(a.wish)) ? a.wish : 'answers') as Wish;
    const get = async (p: string): Promise<string | null> => { try { return (await ctx.visit(`${origin}${p}`)).text; } catch { return null; } };
    ctx.say('Reading your robots.txt'); const fresh = await get('/robots.txt'), txt = fresh ?? held.stored?.body ?? null;
    if (txt == null && !(held.stored && held.stored.status >= 400 && held.stored.status < 500)) throw new Error('Your robots.txt could not be read, now or at the last crawl. Crawl the site again, then come back.');
    const body = txt ?? '', tdm = await get('/.well-known/tdmrep.json'), home = await get('/') ?? '', paths = held.urls.map(u => { const x = new URL(u); return x.pathname + x.search; });
    const bots = AI_BOTS.map(b => { const v = robotsVerdict(body, b.token), rules = rulesFromText(body, b.token), open = paths.filter(p => rules.isAllowed(p)).length; return { ...b, named: v.named, home: v.allowed, open: paths.length ? share(open, paths.length)! : null }; });
    const state = (b: (typeof bots)[number]): string => (b.home ? (b.open != null && b.open < 50 ? 'Partly' : 'Allowed') : b.open != null && b.open > 0 ? 'Partly' : 'Blocked');
    const { block, allow, named, lines } = robotsLines(body, wish), wants = (g: string): boolean => wish === 'all' || (wish === 'answers' && g === 'search'), groupOpen = (g: string): number => bots.filter(b => b.group === g && b.home).length, of = (g: string): number => bots.filter(b => b.group === g).length;
    const sig = contentSignals(body), licence = [...body.matchAll(/^[ \t]*license[ \t]*:[ \t]*(\S+)/gim)].map(m => m[1]), linkTag = /<link\b[^>]*rel=["']?license["']?[^>]*>/i.exec(home)?.[0] ?? null, meta = /<meta\b[^>]*name=["']?tdm-reservation["']?[^>]*>/i.exec(home)?.[0] ?? null;
    let reserved: boolean | null = null; try { const j = tdm ? JSON.parse(tdm) : null; if (Array.isArray(j)) reserved = j.some(x => Number(x?.['tdm-reservation']) === 1); } catch { /* a page, not the file */ }
    if (reserved == null && meta) reserved = /content=["']?1/i.test(meta);
    const trains = groupOpen('training') > 0, clash = sig['ai-train'] === false && trains ? 'Your Content-Signal says no training, but some training crawlers are let in.' : sig['ai-train'] === true && !trains ? 'Your Content-Signal allows training, but every training crawler is blocked.' : sig['ai-input'] === false && groupOpen('search') > 0 ? 'Your Content-Signal says no AI answers, but crawlers that build them are let in.' : null;
    const change = block.length + allow.length;
    return {
verdict: change ? `Your robots.txt ${[block.length && `lets in ${block.length} AI ${block.length === 1 ? 'crawler' : 'crawlers'} you want kept out`, allow.length && `keeps out ${allow.length} you want let in`].filter(Boolean).join(', and ')}. The lines that fix it are ready to copy.` : `Your robots.txt already says what you want to all ${bots.length} AI crawlers.`,
      facts: [{ label: 'Crawlers for AI answers let in', value: `${groupOpen('search')} of ${of('search')}`, kind: 'text' }, { label: 'Crawlers for training let in', value: `${groupOpen('training')} of ${of('training')}`, kind: 'text' }, { label: 'To change', value: change, kind: 'num' }], charts: [],
      tables: [
        { id: 'bots', label: 'Crawlers', facet: 'use', columns: [{ key: 'bot', label: 'Crawler', kind: 'text' }, { key: 'company', label: 'Company', kind: 'text' }, { key: 'use', label: 'Used for', kind: 'text' }, { key: 'state', label: 'Now', kind: 'text' }, { key: 'want', label: 'What you want', kind: 'text' }, { key: 'do', label: 'Do this', kind: 'text' }, { key: 'open', label: 'Your pages it may read', kind: 'pct' }, { key: 'rule', label: 'Decided by', kind: 'text' }, { key: 'note', label: 'What it does', kind: 'text' }],
          rows: [...bots].sort((x, y) => Number(x.home === wants(x.group)) - Number(y.home === wants(y.group))).map((b): Cell[] => [b.token, b.operator, b.group === 'search' ? 'AI answers' : 'Training', state(b), wants(b.group) ? 'Allowed' : 'Blocked', b.home === wants(b.group) ? 'Nothing' : b.home ? 'Block it' : 'Let it in', b.open, b.named ? 'Its own rules' : 'Your rules for everyone', b.note]) },
        { id: 'licence', label: 'Licence signals', about: 'Ways to state your terms in a form machines can read. They are new, and few crawlers say they follow them.', read: true, columns: [{ key: 'signal', label: 'Signal', kind: 'text' }, { key: 'state', label: 'On your site', kind: 'text' }, { key: 'what', label: 'What it is', kind: 'text' }],
          rows: [
            ['Content-Signal', Object.keys(sig).length ? Object.entries(sig).map(([k, v]) => `${SIGNALS[k as keyof typeof SIGNALS]}: ${v ? 'yes' : 'no'}`).join(', ') : 'Not set', 'A line in robots.txt from Cloudflare: yes or no to search, AI answers and training.'],
            ['Really Simple Licensing (RSL)', licence.length || linkTag ? `Points to ${licence.join(', ') || 'a licence in your home page'}` : 'Not set', 'A licence file, named in robots.txt, that can ask for payment or credit.'],
            ['TDM Reservation Protocol', reserved == null ? 'Not found' : reserved ? 'Rights reserved' : 'Not reserved', 'A file or tag that reserves your rights over text and data mining under EU law.'],
          ] as Cell[][] },
      ],
      ...(!lines.length ? {} : named.length ? { copy: { label: 'Your corrected robots.txt', about: `${named.join(', ')} already ${named.length === 1 ? 'has' : 'have'} rules of ${named.length === 1 ? 'its' : 'their'} own, and lines added at the end could lose to those. So this is the whole file for ${origin}/robots.txt, with the old rules taken out. Read it through, then replace yours.`, text: robotsFile(body, { named, lines }) } } : { copy: { label: 'Lines for your robots.txt', about: `Add these at the end of ${origin}/robots.txt.`, text: lines.join('\n') } }),
      notes: notes(clash, 'robots.txt is a request. The large companies here say they follow it, but nothing forces a crawler to. Those that fetch a page because a person asked for it, such as ChatGPT-User and Perplexity-User, may not follow it at all. To stop one for certain, block it at your server or CDN.', 'Blocking these does not take you out of Google\'s AI Overviews or AI Mode: those use Googlebot, and Search Console has its own setting for them. Blocking Google-Extended does not affect your place in Google Search.',
        fresh == null && `This used the robots.txt stored on ${held.stored?.fetchedAt.slice(0, 10)}: the live file could not be read just now.`, 'Licence signals sent only as HTTP headers are not read here.', DASH_NOTE),
    };
  },
};
