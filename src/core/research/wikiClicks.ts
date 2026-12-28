/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */
import type Database from 'better-sqlite3';
import { gscFreshness } from '../gscFreshness.js';
import { queryRowsFor } from '../gscQueryTotals.js';
import { hasGscRows } from '../gscRows.js';
import { clickRates, RATE_DAYS } from '../clickRates.js';
import { WIKI_TEXT } from '../estimates.js';
import { getSiteProfile } from '../siteProfile.js';
import { CLICKSTREAM_LANGUAGES, getClickstream, readerPaths, type Visits } from '../sources/clickstream.js';
import { notes, round, short, type View } from './base.js';
import { cleanKeyword, withSite, words } from './lists.js';
import { articleFor } from './topicCover.js';
import { languageFor, type Cell } from './types.js';

/**
 * How many people reach Wikipedia from a search engine for the site's subjects, and which link they click
 * next. Both are Wikipedia's own published counts: real clicks, where search volumes are estimates. Held
 * against what the site is shown for, they say which subjects have readers it does not reach.
 */
const MOST = 10, NEXT = 25;
export interface WikiNext { name: string; clicks: number; search: number | null }
export interface WikiInterest { topic: string; article: string; lang: string; month: string; search: number; all: number; next: WikiNext[] }

export function ensureWikiSchema(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS wiki_interest (
    article TEXT NOT NULL, lang TEXT NOT NULL, month TEXT NOT NULL, topic TEXT NOT NULL,
    search_visits INTEGER NOT NULL, all_visits INTEGER NOT NULL,   -- to the article in the month: from search engines, and in all
    next TEXT NOT NULL,                                            -- JSON [{name, clicks, search}]: what its readers opened
    checked_at TEXT NOT NULL, PRIMARY KEY (article, lang, month)
  )`);
}
/** The newest month held for each article, most read first. */
export function wikiInterest(db: Database.Database): (WikiInterest & { was: { month: string; search: number } | null })[] {
  ensureWikiSchema(db);
  const l = db.prepare(`SELECT topic, article, lang, month, search_visits search, all_visits "all", next FROM wiki_interest ORDER BY month DESC`).all() as (Omit<WikiInterest, 'next'> & { next: string })[];
  const out = new Map<string, WikiInterest & { was: { month: string; search: number } | null }>();
  for (const r of l) { const k = `${r.lang}:${r.article}`, have = out.get(k); if (!have) out.set(k, { ...r, next: JSON.parse(r.next), was: null }); else have.was ??= { month: r.month, search: r.search }; }
  return [...out.values()].sort((a, b) => b.search - a.search);
}

export interface Shown { impressions: number; clicks: number; position: number; share: number | null }
/** What Google showed the site for, over searches that hold every word of each phrase. */
export function shownFor(db: Database.Database, phrases: string[]): Map<string, Shown> {
  const end = hasGscRows(db) ? gscFreshness(db).effectiveMax : null, out = new Map<string, Shown>();
  if (!end) return out;
  const asked = phrases.map(p => ({ p, w: [...words(p)] })).filter(x => x.w.length), sums = new Map(asked.map(x => [x.p, { i: 0, c: 0, pi: 0, si: 0, known: 0 }]));
  // How often Google's AI shows the pages that rank for a search: the one part that needs the page.
  const ai = db.prepare(`SELECT SUM(a.share * g.impressions) si, SUM(g.impressions) known FROM gsc_rows g JOIN temp.ai_share a ON a.page_key = g.page_key WHERE g.query = @query AND g.date > date(@end, '-${RATE_DAYS} days') AND g.date <= @end`);
  for (const r of db.prepare(`SELECT query, SUM(impressions) i, SUM(clicks) c, SUM(position * impressions) pi
      FROM ${queryRowsFor(db, end, RATE_DAYS).table} WHERE query IS NOT NULL AND date > date(@end, '-${RATE_DAYS} days') AND date <= @end GROUP BY query HAVING SUM(impressions) >= 3 ORDER BY 2 DESC LIMIT 50000`).all({ end }) as { query: string; i: number; c: number; pi: number }[]) {
    const w = words(r.query), of = asked.filter(x => x.w.every(y => w.has(y))); if (!of.length) continue;
    const a = ai.get({ query: r.query, end }) as { si: number | null; known: number | null };
    for (const x of of) { const s = sums.get(x.p)!; s.i += r.i; s.c += r.c; s.pi += r.pi; s.si += a.si ?? 0; s.known += a.known ?? 0; }
  }
  for (const [p, s] of sums) if (s.i) out.set(p, { impressions: s.i, clicks: s.c, position: s.pi / s.i, share: s.known ? s.si / s.known : null });
  return out;
}

export const wikiClicks: View = {
  id: 'wiki-clicks', group: 'Site plan', label: 'Wikipedia clicks', question: 'How many people read about my subjects on Wikipedia, and what do they click next?', free: true, live: true, needsSite: true, country: true,
  fields: [{ id: 'topics', kind: 'lines', what: 'topic', max: MOST, label: `Subjects, one per line, up to ${MOST}`, example: 'espresso machine', help: 'Leave empty to use the topics in your site profile. Each needs a Wikipedia article. The first run downloads a file of up to 450 MB, then once a month.' }],
  title: a => ((a.topics as string[] | null) ?? []).slice(0, 3).join(', ') || 'Topics in the site profile',
  plan: () => [], seconds: () => 90,
  run: async (a, ctx) => {
    const typed = ((a.topics as string[] | null) ?? []).map(cleanKeyword).filter(Boolean);
    const topics = [...new Set(typed.length ? typed : (withSite(ctx.dataDir, a.siteUrl, adb => getSiteProfile(adb, a.siteUrl!).topics) ?? []).map(cleanKeyword))].slice(0, MOST), lang = languageFor(a.locationCode);
    if (!topics.length) throw new Error('Type at least one subject, or add topics to your site profile.');
    if (!CLICKSTREAM_LANGUAGES.includes(lang)) throw new Error('Wikipedia does not publish reader clicks in this language.');
    const found: { topic: string; article: string }[] = [], none: string[] = [];
    for (const t of topics) { ctx.say(`Finding the Wikipedia article for "${t}"`); const at = await articleFor(ctx, lang, t); if (at && !found.some(f => f.article === at.title)) found.push({ topic: t, article: at.title }); else if (!at) none.push(t); }
    if (!found.length) throw new Error(`Wikipedia has no article that is plainly about ${topics.map(t => `"${t}"`).join(', ')}. Try broader or plainer names.`);
    const f = await getClickstream(ctx.sources, lang, ctx.say), visits: Visits = new Map();
    const hops = await readerPaths(f.file, found.map(x => x.article), ctx.say, visits);
    const nextOf = new Map(found.map(x => [x.article, hops.filter(h => h.article === x.article && h.to >= 10).sort((p, q) => q.to - p.to).slice(0, NEXT)]));
    // A second reading for the articles they went to: how many people search for those by themselves.
    const others = [...new Set([...nextOf.values()].flat().map(h => h.other))], theirs: Visits = new Map();
    if (others.length) await readerPaths(f.file, others, ctx.say, theirs);
    const list: WikiInterest[] = found.map(x => ({ ...x, lang, month: f.month, search: visits.get(x.article)?.search ?? 0, all: visits.get(x.article)?.all ?? 0, next: nextOf.get(x.article)!.map(h => ({ name: h.other, clicks: h.to, search: theirs.get(h.other)?.search ?? null })) })).sort((p, q) => q.search - p.search);
    const plain = (n: string): string => cleanKeyword(n.replace(/\s*\(.*\)$/, '').replace(/^(?:lists? of|comparison of|history of) (?=\S+ \S)/i, ''));
    const held = withSite(ctx.dataDir, a.siteUrl, adb => {
      ensureWikiSchema(adb.db);
      const put = adb.db.prepare(`INSERT OR REPLACE INTO wiki_interest (article, lang, month, topic, search_visits, all_visits, next, checked_at) VALUES (@article, @lang, @month, @topic, @search, @all, @next, datetime('now'))`);
      adb.db.transaction(() => { for (const x of list) put.run({ ...x, next: JSON.stringify(x.next) }); })();
      const rates = clickRates(adb.db, a.siteUrl!);
      return { rates, shown: shownFor(adb.db, [...list.map(x => x.topic), ...list.flatMap(x => x.next.map(n => plain(n.name)))]), any: hasGscRows(adb.db) };
    });
    const add = (s?: Shown): number | null => (!s || !held || s.position <= 3 ? null : Math.round(Math.max(0, s.impressions * held.rates.at(3, held.rates.groupFor(s.share)) - s.clicks) / 3));
    const mine = (s?: Shown): Cell[] => [held?.any ? s?.impressions ?? 0 : null, s ? round(s.position, 1) : null, add(s)];
    const link = (n: string): string => `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(n.replace(/ /g, '_'))}`, top = list[0];
    const open = list.flatMap(x => x.next.map(n => ({ x, n, s: held?.shown.get(plain(n.name)) }))), missed = held?.any ? open.filter(o => !o.s).sort((p, q) => q.n.clicks - p.n.clicks)[0] : undefined;
    const OWN = [{ key: 'ownShown', label: 'You were shown, 90 days', kind: 'num' as const }, { key: 'ownPlace', label: 'Your average place', kind: 'position' as const }, { key: 'ownAdd', label: 'Clicks a month to gain in 3rd place', kind: 'num' as const, explain: WIKI_TEXT.place3 }];
    return {
      verdict: top.search ? `${short(top.search)} people a month reach Wikipedia's "${top.article}" from a search engine.${missed ? ` Its readers go on to "${missed.n.name}", which you are not shown for.`.replace('Its readers', missed.x === top ? 'Its readers' : `Readers of "${missed.x.article}"`) : ''}` : `Too few people reached these articles from a search engine in ${f.month} to be counted.`,
      facts: [{ label: 'Visits from search engines, all subjects', value: list.reduce((s, x) => s + x.search, 0), kind: 'num', note: `in ${f.month}` }, { label: 'Subjects found', value: list.length, kind: 'num', note: none.length ? `${none.length} had no article` : undefined }, { label: 'Next clicks you are not shown for', value: held?.any ? open.filter(o => !o.s).length : null, kind: 'num', note: `of ${open.length}` }],
      charts: [],
      tables: [
        { id: 'subjects', label: 'Your subjects', columns: [{ key: 'topic', label: 'Subject', kind: 'keyword' }, { key: 'article', label: 'Wikipedia article', kind: 'url' }, { key: 'search', label: 'Visits from search engines a month', kind: 'num', explain: WIKI_TEXT.visits }, { key: 'all', label: 'All visits counted', kind: 'num' }, ...OWN], rows: list.map((x): Cell[] => [x.topic, link(x.article), x.search, x.all, ...mine(held?.shown.get(x.topic))]) },
        { id: 'next', label: 'What they click next', facet: 'topic', about: 'The articles readers opened from each one, most clicked first. One that people also search for, and that you are not shown for, may deserve a section or a page.',
          columns: [{ key: 'name', label: 'They click', kind: 'keyword' }, { key: 'topic', label: 'While reading about', kind: 'text' }, { key: 'clicks', label: 'Clicks a month', kind: 'num', explain: WIKI_TEXT.next }, { key: 'search', label: 'Its own visits from search engines', kind: 'num', explain: WIKI_TEXT.visits }, ...OWN],
          rows: open.map(({ x, n, s }): Cell[] => [plain(n.name), x.topic, n.clicks, n.search, ...mine(s)]), empty: 'No link was opened at least 10 times.' },
      ],
      notes: notes(`Wikipedia's reader clicks for ${f.month}, public domain. They show Wikipedia's readers, in every country that reads it in this language, not Google's searchers.`, none.length > 0 && `No article is plainly about ${none.map(t => `"${t}"`).join(', ')}.`,
        'A name can mean something else too. Look at the article before you write.', 'You were shown: searches that hold every word of the name, in your Search Console.', !held?.any && 'There is no Search Console data for this site yet, so your side is not known.', 'A dash means not measured, never zero.'),
    };
  },
};
