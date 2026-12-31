/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { runSingleCheck } from '../../audit/engine.js';
import { suggestPages } from '../../audit/opportunities.js';
import { usualRateText } from '../estimates.js';
import { clickRates, PUBLISHED, type ClickRates } from '../clickRates.js';
import { gscFreshness } from '../gscFreshness.js';
import { pageRowsFor } from '../gscPageTotals.js';
import { hasGscRows } from '../gscRows.js';
import { buildAiSearch } from '../gscSurfaces.js';
import type { Gap } from './aigaps.js';
import { notes, short, shortTitle, type View } from './base.js';
import { OwnPassages, type Scorer } from './coverage.js';
import { groupBy, withSiteAsync, wordOverlap, words } from './lists.js';
import type { ResearchStore } from './store.js';
import type { Cell, Column } from './types.js';

/**
 * One queue of content work: what to write, extend, fix or merge next. Everything in it comes from
 * something already stored, named in its evidence. The order is the audit's own model: the clicks a
 * month it could add, times how sure we are, divided by the hours it takes.
 */
export type Job = 'Create' | 'Extend' | 'Fill an AI gap' | 'Update' | 'Merge';
export interface QueueRow { type: Job; what: string; /** The subject of a page to create. */ term?: string; /** Every page a merge is about. */ pages?: string[]; why: string; page: string | null; /** A month; null = no fair estimate. */ clicks: number | null; sure: number; hours: number; evidence: string; from: string; score: number | null }
export interface Queue { rows: QueueRow[]; /** How the clicks were estimated. */ how: string; /** Under one click a month each. */ small: QueueRow[]; waiting: { what: string; needs: string; from: string }[]; left: { page: string; why: string; numbers: string }[]; tested: number; notes: string[] }

const DAYS = 28;
/** What each kind of work takes, in hours. Said on the screen: they are our assumption, not a measurement. */
export const HOURS: Record<Job, number> = { Create: 8, Extend: 2, 'Fill an AI gap': 2, Update: 4, Merge: 4 };
/** The share of a page's clicks a wrong fact puts at risk: our assumption, as the audit's is for page experience. */
const WRONG_FACT = 0.1;
/** Pages people want only around a date. */
const SEASON = /\b(?:black friday|cyber monday|prime day|christmas|xmas|halloween|easter|valentines?|mothers day|fathers day|thanksgiving|boxing day|new year|advent)\b/i;
const TARGET = 8;       // a new page or section is priced at the foot of page one, as the audit does
const MOST_SEARCHES = 120;
const day = (iso: string): string => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const n1 = (v: number): string => (Math.round(v * 10) / 10).toString();
const pathOf = (u: string): string => { try { return new URL(u).pathname; } catch { return u; } };

interface Shown { query: string; page: string; impressions: number; clicks: number; position: number }
/** The searches a page is shown for but wins few clicks from: places 5 to 40. */
function almost(adb: AuditDatabase, end: string): Shown[] {
  return adb.db.prepare(`WITH q AS (SELECT query, page_key page, SUM(impressions) impressions, SUM(clicks) clicks, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) position
      FROM gsc_rows WHERE query IS NOT NULL AND page_key IS NOT NULL AND date > date(@end, '-${DAYS} days') AND date <= @end GROUP BY query, page_key)
    SELECT q.* FROM q JOIN pages p ON p.url_key = q.page AND p.indexable = 1 AND p.body_chunks IS NOT NULL
    WHERE q.impressions = (SELECT MAX(impressions) FROM q x WHERE x.query = q.query) AND q.position BETWEEN 5 AND 40 AND q.impressions >= 20 ORDER BY q.impressions DESC LIMIT 400`).all({ end }) as Shown[];
}
/** Looking for a site, or an instruction typed to an assistant: no section of yours is the answer. */
export function notAQuestion(query: string): boolean {
  const n = query.trim().split(/\s+/).length;
  return n < 2 || n > 9 || /\b(?:official|website|web site|homepage|home page|log ?in|sign ?in|sign ?up|download|\.com|www)\b/i.test(query) || /^(?:use|find|open|show me|write|create|make me|give me|tell me|summari[sz]e|list) .{30,}/i.test(query);
}
/**
 * How this site's clicks compare with the usual for the places it holds (1 = the same, never more).
 * Google's own answers now take many of them, so the usual figures alone would promise too much.
 */
export function earns(shown: { impressions: number; clicks: number; position: number }[], rates: ClickRates = PUBLISHED): number {
  let clicks = 0, usual = 0;
  for (const s of shown) { clicks += s.clicks; usual += s.impressions * rates.at(s.position); }
  return usual > 0 ? Math.min(1, clicks / usual) : 1;
}
/** Why a page's clicks fell: only a lost place in the results is something its content can win back. */
export function whyFell(now: { impressions: number; position: number }, before: { impressions: number; position: number }): { content: boolean; why: string } {
  if (now.position - before.position >= 1) return { content: true, why: `For the searches it was already shown for, Google moved it down from ${n1(before.position)} to ${n1(now.position)} on average` };
  if (now.impressions < before.impressions * 0.8) return { content: false, why: 'Google showed it less often at the same place, so fewer people were searching' };
  return { content: false, why: 'It kept its place and was shown as often, so fewer people clicked. Look at its title, and at what else is on the results page' };
}

export async function buildQueue(dataDir: string, siteUrl: string, store: ResearchStore, o: { score?: Scorer; say?: (step: string) => void } = {}): Promise<Queue | null> {
  return withSiteAsync(dataDir, siteUrl, async adb => {
    const rows: Omit<QueueRow, 'score'>[] = [], left: Queue['left'] = [], waiting: Queue['waiting'] = [], said: (string | false)[] = [];
    const own = new OwnPassages(adb, o.score), end = hasGscRows(adb.db) ? gscFreshness(adb.db).effectiveMax : null;
    const gaps = store.gaps<Gap>(siteUrl);
    let tested = 0;
    if (end) {
      const range = `${DAYS} days to ${day(end)}`;
      const rates = clickRates(adb.db, siteUrl), usual = earns(adb.db.prepare(`SELECT SUM(impressions) impressions, SUM(clicks) clicks, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) position FROM gsc_rows WHERE query IS NOT NULL AND page_key IS NOT NULL AND date > date(@end, '-${DAYS} days') AND date <= @end GROUP BY query, page_key HAVING SUM(impressions) >= 10`).all({ end }) as Shown[], rates);
      if (rates.source === 'own') said.push('The clicks use your own click rates for each place, from your last 90 days, with the effect of Google\'s AI answers in them.');
      else if (usual < 1) said.push(`The clicks are scaled to what your results really earn: ${Math.round(usual * 100)}% of the usual for the places you hold.`);
      const gain = (impressions: number, from: number, to: number, page?: string | null): number => { const g = rates.groupOf(page); return Math.max(0, impressions * (rates.at(to, g) - rates.at(from, g))) * usual; };
      // ── Create, or extend the page that comes nearest ──
      const plan = suggestPages(adb.db, { minImpressions: 40, maxProposals: 25 });
      if (plan.crawlInProgress) said.push('A crawl is running, so new pages are not suggested until it ends: a page could look missing only because it has not been read yet.');
      if (plan.needsCrawl) said.push('The site has not been crawled, so new pages are not suggested: we can\'t tell which ones you already have.');
      const planned: Set<string>[] = [];
      if (own.size) for (const p of plan.proposals) {
        if (notAQuestion(p.headTerm)) continue;
        const c = await own.best(p.headTerm, p.nearestExistingPage ? [p.nearestExistingPage] : []); tested++;
        if (!c || c.state === 'yes') continue; // answered already: a ranking problem, not a missing page
        planned.push(words(p.headTerm));
        const clicks = gain(p.totalImpressions, p.bestPosition, TARGET, p.nearestExistingPage), many = p.queries.length > 1 ? ` and ${p.queries.length - 1} like it` : '';
        const evidence = `Shown ${short(p.totalImpressions)} times for "${p.headTerm}"${many}, ${p.queries.length > 1 ? 'best average' : 'average'} place ${n1(p.bestPosition)}, ${range}`;
        rows.push(c.state === 'no'
          ? { type: 'Create', what: `Write a page about "${p.headTerm}"`, term: p.headTerm, why: 'People search for it, you are not on page one, and no passage on your site answers it.', page: null, clicks, sure: 0.4, hours: HOURS.Create, evidence, from: 'Search Console and your crawl' }
          : { type: 'Extend', what: `Add a section about "${p.headTerm}"`, why: `Your nearest passage${c.heading ? `, under "${c.heading}",` : ''} only touches on it. A section here comes before a new page.`, page: c.page, clicks, sure: 0.4, hours: HOURS.Extend, evidence, from: 'Search Console and your crawl' });
      }
      // ── Extend: the page is shown, but nothing on it answers the search ──
      const groups = groupBy(almost(adb, end).filter(s => !notAQuestion(s.query)).map(s => ({ ...s, w: words(s.query) })), (a, b) => (a.page === b.page && wordOverlap(a.w, b.w) >= 0.6 ? wordOverlap(a.w, b.w) : 0));
      if (groups.length > MOST_SEARCHES) said.push(`Tested the ${MOST_SEARCHES} groups of searches shown most, of ${groups.length}.`);
      const test = groups.slice(0, MOST_SEARCHES);
      for (const [i, g] of test.entries()) {
        if (i % 5 === 0) o.say?.(`Checking what your pages answer: ${i + 1} of ${test.length}`);
        const top = g[0], c = await own.best(top.query, [top.page]); tested++;
        if (!c || c.state === 'yes' || planned.some(w => wordOverlap(w, top.w) >= 0.6)) continue;
        const clicks = g.reduce((s, x) => s + gain(x.impressions, x.position, x.position > 10 ? TARGET : 3, x.page), 0), impressions = g.reduce((s, x) => s + x.impressions, 0);
        rows.push({ type: 'Extend', what: `Add a section that answers "${top.query}"`, why: c.state === 'no' ? 'Google shows this page for it, and no passage on your site answers it.' : `Google shows this page for it, and the nearest passage${c.heading ? `, under "${c.heading}",` : ''} only touches on it.`, page: top.page, clicks, sure: 0.5, hours: HOURS.Extend,
          evidence: `Shown ${short(impressions)} times${g.length > 1 ? ` for ${g.length} searches like it` : ''}, average place ${n1(top.position)}, ${range}`, from: 'Search Console and your crawl' });
      }
      // ── Update: lost its place in the results ──
      const T = pageRowsFor(adb.db, end, DAYS * 2).table;
      const two = adb.db.prepare(`SELECT SUM(impressions) impressions, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) position FROM ${T} WHERE page_key = ? AND date > date(?, ?) AND date <= date(?, ?)`);
      // Like for like: searches it was shown for in both periods, weighted by how often it was shown before.
      // New, lower-placed searches would otherwise read as a fall.
      const same = adb.db.prepare(`WITH b AS (SELECT query, SUM(impressions) i, SUM(position * impressions) * 1.0 / SUM(impressions) p FROM gsc_rows WHERE page_key = @page AND query IS NOT NULL AND impressions > 0 AND date > date(@end, '-${DAYS * 2} days') AND date <= date(@end, '-${DAYS} days') GROUP BY query),
        n AS (SELECT query, SUM(position * impressions) * 1.0 / SUM(impressions) p FROM gsc_rows WHERE page_key = @page AND query IS NOT NULL AND impressions > 0 AND date > date(@end, '-${DAYS} days') AND date <= @end GROUP BY query)
        SELECT SUM(b.i * b.p) / SUM(b.i) before, SUM(b.i * n.p) / SUM(b.i) now, COUNT(*) searches FROM b JOIN n USING (query)`);
      const title = adb.db.prepare('SELECT title FROM pages WHERE url_key = ?');
      for (const f of runSingleCheck(dataDir, siteUrl, 'traffic-decay', 40).findings) {
        const e = f.evidence as { url: string; previousClicks: number; currentClicks: number; clicksLost: number };
        const now = two.get(e.url, end, `-${DAYS} days`, end, '+0 days') as { impressions: number | null; position: number | null }, before = two.get(e.url, end, `-${DAYS * 2} days`, end, `-${DAYS} days`) as typeof now;
        const numbers = `${short(e.previousClicks)} clicks, then ${short(e.currentClicks)}, in two runs of ${DAYS} days to ${day(end)}`;
        if (now.position == null || before.position == null) { left.push({ page: e.url, why: 'Google no longer shows it at all. Check that it can still be indexed', numbers }); continue; }
        const l = same.get({ page: e.url, end }) as { before: number | null; now: number | null; searches: number };
        if (SEASON.test(e.url.replace(/[-_]/g, ' '))) { left.push({ page: e.url, why: 'It is about a time of year, so a fall after the date is normal. Update it before the next one', numbers }); continue; }
        const w = whyFell({ impressions: now.impressions!, position: l.now ?? now.position }, { impressions: before.impressions!, position: l.before ?? before.position });
        if (w.content) rows.push({ type: 'Update', what: `Bring "${shortTitle((title.get(e.url) as { title: string | null } | undefined)?.title ?? pathOf(e.url))}" up to date`, why: `${w.why}. Compare it with the pages now above it, and fix what is old or missing.`, page: e.url, clicks: e.clicksLost, sure: 0.5, hours: HOURS.Update, evidence: `${numbers}${l.searches ? `. ${short(l.searches)} searches compared` : ''}`, from: 'Search Console' });
        else left.push({ page: e.url, why: w.why, numbers });
      }
      // ── Merge ──
      const pairs = new Map<string, { urls: string[]; queries: string[]; clicks: number; impressions: number }>();
      for (const f of runSingleCheck(dataDir, siteUrl, 'keyword-cannibalisation', 40).findings) {
        const e = f.evidence as { query: string; clicks: number; impressions: number; urls: { url: string; position: number; impressions: number }[] }, urls = e.urls.map(u => u.url), key = [...urls].sort().join(' ');
        const best = Math.min(...e.urls.map(u => u.position)), p = pairs.get(key) ?? pairs.set(key, { urls, queries: [], clicks: 0, impressions: 0 }).get(key)!;
        p.queries.push(e.query); p.impressions += e.impressions; // What the split costs: the weaker pages' views, at the stronger page's place.
        p.clicks += e.urls.reduce((s, u) => s + gain(u.impressions, u.position, best, u.url), 0);
      }
      for (const p of pairs.values()) rows.push({ type: 'Merge', pages: p.urls, what: p.urls.length > 2 ? `Choose one of ${p.urls.length} pages for "${p.queries[0]}"` : `Choose between two pages for "${p.queries[0]}"`, why: `Google splits this search between ${p.urls.map(pathOf).join(' and ')}. Give each its own job, or fold the weaker into the stronger and redirect it.`, page: p.urls[0], clicks: p.clicks, sure: 0.6, hours: HOURS.Merge, evidence: `${p.queries.length > 1 ? `${p.queries.length} searches, shown` : 'Shown'} ${short(p.impressions)} times between them, ${range}`, from: 'Search Console' });
      for (const f of runSingleCheck(dataDir, siteUrl, 'near-duplicate-content', 40).findings) {
        const e = f.evidence as { duplicateOf: string; similarity: number }, key = [f.urlKey as string, e.duplicateOf].sort().join(' ');
        if (pairs.has(key)) continue;
        pairs.set(key, { urls: [], queries: [], clicks: 0, impressions: 0 });
        rows.push({ type: 'Merge', pages: [f.urlKey as string, e.duplicateOf], what: 'Choose between two pages that say the same', why: `${pathOf(f.urlKey as string)} and ${pathOf(e.duplicateOf)} read almost alike. Fold one into the other and redirect it, or give each its own subject.`, page: f.urlKey as string, clicks: null, sure: 0.4, hours: HOURS.Merge, evidence: `${Math.round(e.similarity * 100)}% alike by meaning`, from: 'Near-duplicate check' });
      }
      // ── From the paid looks at AI answers ──
      const ai = buildAiSearch(adb.db, end, DAYS, 1)?.surfaces.ai_web, rate = ai && ai.impressions >= 1000 ? ai.clicks / ai.impressions : null;
      const from = (g: Gap & { foundAt: string; view: string }): string => `${g.view === 'followups' ? 'AI follow-up searches' : 'Gaps in AI Overviews'}, ${day(g.foundAt)}`;
      const clicksOf = adb.db.prepare(`SELECT SUM(clicks) c FROM ${T} WHERE page_key = ? AND date > date(?, ?) AND date <= ?`);
      for (const g of gaps) {
        if (g.needs) { waiting.push({ what: g.what, needs: g.needs, from: from(g) }); continue; }
        if (g.kind === 'fact') { const c = (clicksOf.get(g.page, end, `-${DAYS} days`, end) as { c: number | null }).c ?? 0; rows.push({ type: 'Update', what: g.what, why: g.why, page: g.page, clicks: c * WRONG_FACT, sure: 0.9, hours: 1, evidence: `${g.seen} of ${g.of} facts checked. The page had ${short(c)} clicks in ${range}`, from: `Facts to check, ${day(g.foundAt)}` }); continue; }
        if (g.kind === 'followup') rows.push({ type: 'Extend', what: g.what, why: g.why, page: g.page, clicks: g.volume == null ? null : g.volume * (end ? clickRates(adb.db, siteUrl) : PUBLISHED).at(TARGET) * usual, sure: 0.4, hours: HOURS.Extend, evidence: `In ${g.seen} of ${g.of} ChatGPT answers. "${g.query}": ${g.volume == null ? 'searches not measured' : `${short(g.volume)} searches a month`}`, from: from(g) });
        else rows.push({ type: 'Fill an AI gap', what: g.what, why: g.why, page: g.page, clicks: g.volume == null || rate == null ? null : g.volume * rate, sure: 0.3, hours: HOURS['Fill an AI gap'], evidence: `In ${g.seen} of ${g.of} readings of Google's answer. "${g.query}": ${g.volume == null ? 'searches not measured' : `${short(g.volume)} searches a month`}`, from: from(g) });
      }
      if (rate == null && gaps.some(g => g.kind === 'ai')) said.push("There is too little of your own data on clicks from Google's AI answers to say what filling a gap is worth.");
    } else said.push('This site holds no Search Console data yet, so there is nothing to rank by. Sync it first: it is free.');
    if (!own.size) said.push('The site has no crawled text, so new pages and sections are not suggested: what you already answer is unknown. Crawl it first.');
    const out = rows.map((r): QueueRow => ({ ...r, clicks: r.clicks == null ? null : Math.round(r.clicks * 100) / 100, score: r.clicks == null ? null : (r.clicks * r.sure) / r.hours }));
    out.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    // Less than a click a month isn't worth hours of work. A job with no fair estimate can't be judged by one.
    const rank = out.filter(r => r.clicks == null || r.clicks >= 1), small = out.filter(r => !rank.includes(r));
    if (!gaps.length) said.push('Run "AI follow-up searches" and "Gaps in AI Overviews" to add what AI answers leave open.');
    return { rows: rank, how: `Times shown, multiplied by the click rate at a place you could reach, less the rate where you are now. ${usualRateText(end ? clickRates(adb.db, siteUrl) : null)}`, small, waiting, left, tested, notes: notes(...said) };
  });
}

const surely = (s: number): string => (s >= 0.6 ? 'Likely' : s >= 0.5 ? 'Fairly' : 'A lead');
export const next: View = {
  id: 'next', group: 'Your plan', label: 'What to do next', question: 'What should I write, fix or merge next?', free: true, live: true, needsSite: true, fields: [],
  title: a => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, ''),
  plan: () => [],
  run: async (a, ctx) => {
    const q = await buildQueue(ctx.dataDir, a.siteUrl!, ctx.store, { say: ctx.say, score: ctx.score });
    if (!q) throw new Error('This site has no data here yet. Sync and crawl it first.');
    const columns: Column[] = [{ key: 'type', label: 'Job', kind: 'text' }, { key: 'what', label: 'What to do', kind: 'text' }, { key: 'why', label: 'Why', kind: 'text' }, { key: 'page', label: 'On this page', kind: 'url' }, { key: 'clicks', label: 'Clicks a month it could add', kind: 'num', explain: q.how }, { key: 'sure', label: 'How sure', kind: 'text' }, { key: 'hours', label: 'Hours of work', kind: 'num' }, { key: 'evidence', label: 'Evidence', kind: 'text' }, { key: 'from', label: 'Where it comes from', kind: 'text' }];
    const cells = (r: QueueRow): Cell[] => [r.type, r.what, r.why, r.page, r.clicks == null ? null : r.clicks < 1 ? r.clicks : Math.round(r.clicks), surely(r.sure), r.hours, r.evidence, r.from];
    const of = (t: Job): number => q.rows.filter(r => r.type === t).length, first = q.rows[0];
    return {
      verdict: first ? `Start here: ${first.what.charAt(0).toLowerCase()}${first.what.slice(1)}${first.page ? `, on ${pathOf(first.page)}` : ''}.` : null,
      facts: (['Create', 'Extend', 'Fill an AI gap', 'Update', 'Merge'] as Job[]).map(t => ({ label: t, value: of(t), kind: 'num' })),
      charts: [],
      tables: [
        { id: 'queue', label: 'In order', read: true, facet: 'type', about: 'Best return for your time first.', columns, rows: q.rows.map(cells), empty: q.small.length ? 'Nothing here would add a click a month or more. The small jobs are in the next table.' : 'Nothing to suggest from what is stored.' },
        ...(q.small.length ? [{ id: 'small', label: 'Small jobs', read: true as const, facet: 'type', about: 'Each would add less than one click a month. Do them when you are on the page anyway.', columns, rows: q.small.map(cells) }] : []),
        ...(q.waiting.length ? [{ id: 'waiting', label: 'Needs evidence first', read: true as const, about: 'Gaps in AI answers you could fill, once you have something to fill them with.', columns: [{ key: 'what', label: 'What to do', kind: 'text' as const }, { key: 'needs', label: 'What it takes', kind: 'text' as const }, { key: 'from', label: 'Where it comes from', kind: 'text' as const }], rows: q.waiting.map((w): Cell[] => [w.what, w.needs, w.from]) }] : []),
        ...(q.left.length ? [{ id: 'left', label: 'Lost clicks, but not to content', read: true as const, about: 'These pages lost at least two in five of their clicks. Rewriting them is unlikely to bring them back.', columns: [{ key: 'page', label: 'Page', kind: 'url' as const }, { key: 'why', label: 'What happened', kind: 'text' as const }, { key: 'numbers', label: 'Evidence', kind: 'text' as const }], rows: q.left.map((l): Cell[] => [l.page, l.why, l.numbers]) }] : []),
      ],
      notes: notes('The order is the clicks a month it could add, times how sure we are, divided by the hours it takes. The hours are our assumption: 8 for a new page, 4 to update or merge, 2 for a section, 1 to correct facts.', 'The clicks are what a normal result at a realistic place earns. They compare jobs with each other and are not a promise.', ...q.notes, 'Whether your site answers something is judged by a small model on this computer. Read the page before you write.'),
    };
  },
};
