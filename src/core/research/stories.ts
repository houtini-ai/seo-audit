/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { cosine } from '../embeddings.js';
import { fetchGoogleNews } from '../googleNews.js';
import { gscFreshness } from '../gscFreshness.js';
import { GSC_ROWS, gscTotalsSource } from '../gscRows.js';
import { LOCATION_ISO } from '../PortfolioStore.js';
import { each } from '../politeReader.js';
import { getSiteProfile } from '../siteProfile.js';
import { readSite } from '../siteKind.js';
import { notes, round, short, shortTitle, type RunCtx, type View } from './base.js';
import { cleanKeyword, withSite, words } from './lists.js';
import { readFeed } from './podcasts.js';
import { DASH_NOTE, languageFor, type Cell } from './types.js';

/**
 * News a site could react to: from feeds the user picks, official newsrooms and GDELT, put in order by
 * how close each story is to the site's topics and pages. The order is worked out on this computer;
 * whether there is an angle is for the user, or Claude in chat, to say.
 */
const DAY = 86400000, CLOSE = 0.4, SHOWN = 80, MOST_TOPICS = 5;
export interface NewsItem { title: string; about: string; url: string; from: string; at: number | null; via: 'Your feeds' | 'Official newsroom' | 'Google News' | 'World news' }

/** Official newsrooms that publish a feed and allow it to be read, by country. Checked live 22 Dec 2026. */
export const OFFICIAL_FEEDS: Record<string, { name: string; url: (topic: string) => string }[]> = {
  GB: [{ name: 'GOV.UK', url: t => `https://www.gov.uk/search/news-and-communications.atom?${new URLSearchParams({ keywords: t, order: 'updated-newest' })}` }],
  US: [{ name: 'Federal Register', url: t => `https://www.federalregister.gov/api/v1/documents.rss?${new URLSearchParams({ 'conditions[term]': `"${t}"`, order: 'newest', per_page: '40' })}` }, { name: 'Consumer Product Safety Commission', url: () => 'https://www.cpsc.gov/Newsroom/CPSC-RSS-Feed/Recalls-RSS' }],
};
const EU = new Set(['DE', 'FR', 'ES', 'IT', 'NL', 'BE', 'AT', 'IE', 'PT', 'PL', 'SE', 'DK', 'FI']);
export const officialFeeds = (cc: string, topics: string[]): { name: string; url: string }[] => {
  const l = [...(OFFICIAL_FEEDS[cc] ?? []), ...(EU.has(cc) ? [{ name: 'European Commission', url: () => 'https://ec.europa.eu/commission/presscorner/api/rss?language=en' }] : [])];
  return [...new Map(l.flatMap(f => topics.map(t => ({ name: f.url('a') === f.url('b') ? f.name : `${f.name}: ${t}`, url: f.url(t) }))).map(f => [f.url, f])).values()];
};
export const gdeltDay = (s: string): number | null => { const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/.exec(s); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null; };
const LANG: Record<string, string> = { en: 'english', de: 'german', fr: 'french', es: 'spanish', it: 'italian', nl: 'dutch', pl: 'polish', pt: 'portuguese', sv: 'swedish', da: 'danish', fi: 'finnish', nb: 'norwegian', ja: 'japanese' };

/** Shopping deals are adverts, not news to react to. */
export const isDeal = (t: string): boolean => /^(save|score|get|grab|snag)\b.*[$£€]\s?\d|[$£€]\s?\d[\d,.]* (off|saving)|\b\d+% off\b|\b(black friday|cyber monday|prime day)\b.*\bdeals?\b|\b(best|today'?s) .*\bdeals\b/i.test(t);
/** One story told by many sites is one row: titles that share most of their words. The topic's own words are in every story about it, so they don't count. */
export function oneEach(items: NewsItem[], topics: string[] = []): (NewsItem & { also: string[] })[] {
  const common = words(topics.join(' ')), out: (NewsItem & { also: string[]; w: Set<string> })[] = [];
  for (const i of items) {
    const w = new Set([...words(i.title)].filter(x => !common.has(x))), same = w.size < 3 ? undefined : out.find(o => { const n = [...w].filter(x => o.w.has(x)).length; return n / Math.min(w.size, o.w.size) >= 0.7 && n >= 3; });
    if (same) { if (same.from !== i.from && !same.also.includes(i.from)) same.also.push(i.from); } else out.push({ ...i, also: [], w });
  }
  return out.map(({ w: _, ...x }) => x);
}
/** Your own searches that grew by half or more, 28 days against the 28 before: an angle nobody else can see. */
export function risingSearches(adb: AuditDatabase): { query: string; growth: number; shown: number }[] {
  const end = gscFreshness(adb.db).effectiveMax; if (!end) return [];
  const src = gscTotalsSource(adb.db) === GSC_ROWS ? GSC_ROWS : 'search_analytics';
  if (!adb.db.prepare(`SELECT 1 FROM ${src} WHERE date <= date(?, '-55 days') LIMIT 1`).get(end)) return []; // two full spells, or no comparison
  return (adb.db.prepare(`SELECT query q, SUM(CASE WHEN date > date(@e, '-28 days') THEN impressions ELSE 0 END) now, SUM(CASE WHEN date <= date(@e, '-28 days') THEN impressions ELSE 0 END) was FROM ${src} WHERE query IS NOT NULL AND date > date(@e, '-56 days') AND date <= @e GROUP BY query HAVING now >= 50 AND was >= 20 AND now >= was * 1.5 ORDER BY now - was DESC LIMIT 200`).all({ e: end }) as { q: string; now: number; was: number }[]).map(r => ({ query: r.q, growth: Math.round((r.now / r.was - 1) * 100), shown: r.now }));
}

/** GDELT answers a query it can't run with a sentence instead of data. */
export async function worldNews(ctx: Pick<RunCtx, 'sources'>, url: string): Promise<{ articles?: { url: string; title: string; seendate: string; domain: string }[] }> {
  const { body } = await ctx.sources.get('gdelt', url);
  if (!/^\s*\{/.test(body)) throw new Error(`World news could not be searched: ${body.trim().slice(0, 160) || 'an empty reply'}`);
  // Some titles arrive with stray control characters, which are not valid JSON.
  return JSON.parse(body.replace(/[\u0000-\u001f]+/g, ' '));
}
export const tidyTitle = (t: string): string => t.replace(/\s+([:;,.!?%])/g, '$1').replace(/\s+/g, ' ').trim();

/** Google's own feed, asked only when a person searches. Its titles end with the publisher's name, which is kept apart. */
export async function googleStories(ctx: Pick<RunCtx, 'sources'>, about: string, days: number, locationCode: number): Promise<{ title: string; from: string; url: string; at: number | null }[]> {
  const lang = languageFor(locationCode), cc = LOCATION_ISO[locationCode] ?? 'US', q = `${about.includes(' ') ? `"${about.replace(/"/g, '')}"` : about} when:${days}d`;
  return (await fetchGoogleNews(ctx.sources, q, { hl: `${lang}-${cc}`, gl: cc, limit: 100 })).articles.filter(x => /^https?:/.test(x.url)).map(x => {
    const from = x.source ?? 'Unknown', end = ` - ${from}`, t = Date.parse(x.timestamp ?? '');
    return { title: tidyTitle(x.title.endsWith(end) ? x.title.slice(0, -end.length) : x.title), from, url: x.url, at: Number.isFinite(t) ? t : null };
  });
}

export const stories: View = {
  id: 'stories', group: 'Stories and PR', label: 'Stories to react to', question: 'What is in the news that we could add something to?', free: true, country: true,
  fields: [
    { id: 'topics', kind: 'lines', label: `Topics (up to ${MOST_TOPICS}, one per line)`, example: 'running shoes', what: 'topic', max: MOST_TOPICS, help: 'Leave empty to use the topics in the site profile.' },
    { id: 'feeds', kind: 'lines', label: 'Sites or feeds to read (optional)', example: 'example.com', what: 'address', max: 30, help: 'Trade magazines, regulators and blogs you trust.' },
    { id: 'days', kind: 'choice', label: 'From the last', options: [{ value: '7', label: '7 days' }, { value: '2', label: '2 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' }] },
    { id: 'official', kind: 'tick', label: 'Official newsrooms', on: true, help: 'Government and safety notices for the UK, US and EU.' },
    { id: 'news', kind: 'tick', label: 'Google News', on: true, help: 'Asked only when you press the button.' },
    { id: 'world', kind: 'tick', label: 'World news from GDELT', on: false, help: 'Free, and often too busy to answer.' },
  ],
  title: a => (a.topics as string[] | null)?.length ? (a.topics as string[]).join(', ') : a.siteUrl ? String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, '') : 'Stories',
  plan: () => [],
  run: async (a, ctx) => {
    const mine = withSite(ctx.dataDir, a.siteUrl, adb => ({ profile: getSiteProfile(adb, a.siteUrl!).topics, rising: risingSearches(adb), pages: adb.db.prepare('SELECT url_key page, title FROM pages WHERE indexable = 1 AND status_code = 200 AND title IS NOT NULL ORDER BY ipr DESC LIMIT 400').all() as { page: string; title: string }[] }));
    const typed = (a.topics as string[] | null ?? []).map(cleanKeyword).filter(Boolean), topics = [...new Set(typed.length ? typed : mine?.profile ?? [])].slice(0, MOST_TOPICS);
    if (!topics.length) throw new Error('Add at least one topic, or set topics in the site profile in Settings.');
    const since = Date.now() - Number(a.days) * DAY, cc = LOCATION_ISO[a.locationCode] ?? 'US', items: NewsItem[] = [], problems: string[] = []; let done = 0;
    const addFeed = (xml: string, from: string, via: NewsItem['via']): number => { const l = readFeed(xml).episodes; for (const e of l) if (e.url) items.push({ title: e.title, about: e.about, url: e.url, from, at: e.at, via }); return l.length; };
    const feeds = (a.feeds as string[] | null ?? []).map(x => x.trim()).filter(Boolean), told: Cell[][] = [];
    await each(feeds, 6, async f => {
      const raw = /^https?:\/\//.test(f) ? f : `https://${f}`;
      if (!URL.canParse(raw)) { told.push([f, null, 'This is not a web address.']); done++; return; }
      const at = new URL(raw).href, name = new URL(at).hostname.replace(/^www\./, '');
      try {
        const p = await ctx.visit(at, { maxBytes: 3_000_000 });
        if (/<(rss|feed|rdf:RDF)[\s>]/i.test(p.text.slice(0, 2000))) told.push([name, addFeed(p.text, name, 'Your feeds'), null]);
        else { const l = readSite(p.text, p.url).feeds; if (!l.length) throw new Error('It names no feed on this page. Paste the address of its feed.'); told.push([name, addFeed((await ctx.visit(l[0], { maxBytes: 3_000_000 })).text, name, 'Your feeds'), null]); }
      } catch (e) { told.push([name, null, e instanceof Error ? e.message : String(e)]); } finally { ctx.say(`Reading your feeds: ${++done} of ${feeds.length}`); }
    });
    if (a.official) for (const f of officialFeeds(cc, topics)) {
      ctx.say(`Reading ${f.name}`);
      try { told.push([f.name, addFeed((await ctx.visit(f.url, { maxBytes: 3_000_000 })).text, f.name, 'Official newsroom'), null]); } catch (e) { told.push([f.name, null, e instanceof Error ? e.message : String(e)]); }
    }
    if (a.news) for (const t of topics) {
      ctx.say(`Searching Google News: ${t}`);
      try { const l = await googleStories(ctx, t, Number(a.days), a.locationCode); for (const x of l) items.push({ ...x, about: '', via: 'Google News' }); told.push([`Google News: ${t}`, l.length, null]); } catch (e) { told.push([`Google News: ${t}`, null, e instanceof Error ? e.message : String(e)]); }
    }
    if (a.world) for (const [i, t] of topics.entries()) {
      ctx.say(`Searching world news: ${i + 1} of ${topics.length}`);
      try {
        const q = `${t.includes(' ') ? `"${t}"` : t} sourcelang:${LANG[languageFor(a.locationCode)] ?? 'english'}`, r = await worldNews(ctx, `https://api.gdeltproject.org/api/v2/doc/doc?${new URLSearchParams({ query: q, mode: 'artlist', maxrecords: '100', timespan: `${a.days}d`, sort: 'hybridrel', format: 'json' })}`);
        for (const x of r.articles ?? []) if (/^https?:/.test(x.url)) items.push({ title: tidyTitle(x.title), about: '', url: x.url, from: x.domain, at: gdeltDay(x.seendate), via: 'World news' });
        told.push([`World news: ${t}`, r.articles?.length ?? 0, null]);
      } catch (e) { told.push([`World news: ${t}`, null, e instanceof Error ? e.message : String(e)]); }
    }
    const deals = items.filter(i => isDeal(i.title)).length, recent = items.filter(i => i.title && !isDeal(i.title) && (i.at == null ? i.via === 'Your feeds' : i.at >= since)), single = oneEach(recent, topics), failed = told.filter(t => t[2]);
    if (!items.length) throw new Error(failed.length ? `Nothing could be read. ${failed[0][0]}: ${failed[0][2]}` : 'No stories were found for these topics.');
    ctx.say('Comparing the stories with your topics and pages');
    const pages = mine?.pages ?? [], v = await ctx.embed([...topics, ...pages.map(p => shortTitle(p.title)), ...single.map(s => `${s.title}. ${s.about}`.slice(0, 500))]);
    const tv = v.slice(0, topics.length), pv = v.slice(topics.length, topics.length + pages.length), sv = v.slice(topics.length + pages.length), best = (x: Float32Array, l: Float32Array[]): { i: number; s: number } => l.reduce((b, y, i) => { const s = cosine(x, y); return s > b.s ? { i, s } : b; }, { i: -1, s: -1 });
    const rising = (mine?.rising ?? []).map(r => ({ ...r, w: words(r.query) }));
    const ranked = single.map((s, i) => {
      const t = best(sv[i], tv), p = best(sv[i], pv), w = words(`${s.title} ${s.about}`), up = rising.find(r => r.w.size > 0 && [...r.w].every(x => w.has(x)) && (r.w.size > 1 || [...r.w][0].length > 4));
      return { s, topic: t.s >= 0.3 ? topics[t.i] : null, close: Math.max(t.s, p.s * 0.9), page: p.s >= CLOSE ? pages[p.i].page : null, up };
    }).filter(r => r.close >= CLOSE).sort((x, y) => Number(!!y.up) - Number(!!x.up) || y.close - x.close);
    const shown = ranked.slice(0, SHOWN), withUp = ranked.filter(r => r.up).length;
    return {
      verdict: ranked.length ? `${short(ranked.length)} of ${short(single.length)} recent stories are close to your topics. The closest: "${shown[0].s.title.slice(0, 140)}".` : `None of the ${short(single.length)} recent stories is close to your topics.`,
      facts: [{ label: 'Stories read', value: single.length, kind: 'num' }, { label: 'Close to your topics', value: ranked.length, kind: 'num' }, { label: 'Match a rising search of yours', value: mine ? withUp : null, kind: 'num' }], charts: [],
      tables: [
        { id: 'stories', label: 'Stories', facet: 'topic', read: true, columns: [{ key: 'title', label: 'Story', kind: 'text' }, { key: 'from', label: 'Published by', kind: 'text' }, { key: 'at', label: 'Date', kind: 'text' }, { key: 'close', label: 'Closeness (0-100)', kind: 'num' }, { key: 'topic', label: 'Closest topic', kind: 'text' }, { key: 'also', label: 'Other sites with it', kind: 'num' }, ...(mine ? [{ key: 'up', label: 'Your rising search', kind: 'text' as const }, { key: 'page', label: 'Your closest page', kind: 'url' as const }] : []), { key: 'via', label: 'Found through', kind: 'text' }, { key: 'link', label: 'Link', kind: 'url' }],
          rows: shown.map((r): Cell[] => [r.s.title, r.s.from, r.s.at ? new Date(r.s.at).toISOString().slice(0, 10) : null, round(Math.min(1, r.close) * 100), r.topic, r.s.also.length, ...(mine ? [r.up ? `${r.up.query} (shown ${r.up.growth}% more)` : null, r.page] : []), r.s.via, r.s.url]), empty: 'Try other topics, more days, or add feeds from your field.' },
        ...(mine ? [{ id: 'rising', label: 'Your rising searches', about: 'Shown 50% more in Google or better, 28 days against the 28 before. A change only you can see can be the story itself.', keywords: true as const, columns: [{ key: 'keyword', label: 'Search', kind: 'keyword' as const }, { key: 'growth', label: 'Growth', kind: 'change' as const }, { key: 'shown', label: 'Times shown in 28 days', kind: 'num' as const }], rows: mine.rising.slice(0, 60).map((r): Cell[] => [r.query, r.growth, r.shown]) }] : []),
        { id: 'read', label: 'What was read', columns: [{ key: 'source', label: 'Source', kind: 'text' }, { key: 'n', label: 'Stories in it', kind: 'num' }, { key: 'problem', label: 'Problem', kind: 'text' }], rows: told },
      ],
      notes: notes('Closeness is worked out on this computer from the wording. It is not a view on whether the story suits you.', ranked.length > SHOWN && `Showing the closest ${SHOWN} of ${short(ranked.length)}.`, failed.length > 0 && `${failed.length} ${failed.length === 1 ? 'source' : 'sources'} could not be read. "What was read" says why.`,
        deals > 0 && `${deals} shopping ${deals === 1 ? 'deal was' : 'deals were'} left out.`, a.news ? 'News results from Google News.' : null, a.world ? 'World news from the GDELT Project (gdeltproject.org).' : null, !!a.official && !OFFICIAL_FEEDS[cc] && !EU.has(cc) && 'There is no official newsroom listed for this country yet. Add its feed yourself.', ...problems, 'Read the story itself before you react to it.', DASH_NOTE),
    };
  },
};
