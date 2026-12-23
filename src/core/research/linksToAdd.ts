/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { notes, round, short, type View } from './base.js';
import { withSite, words } from './lists.js';
import { notAQuestion } from './next.js';
import { EMPTY, near, pathOf, PLAN_DAYS, sitePages, type SitePage } from './siteText.js';
import type { Cell } from './types.js';

/**
 * Links the site could add between its own pages: a sentence that already says what another page is about,
 * on a page close to it in meaning that does not link to it. The words are the page's own, never written here.
 */
const RELATED = 0.35, PER_PAGE = 5, MOST = 300;

/** The searches each page is the site's main answer to, most shown first. One page owns a search, so two pages never want the same words. */
export function phrasesFor(adb: AuditDatabase, end: string, pages: ReadonlyMap<string, SitePage>): Map<string, { phrase: string; impressions: number; position: number }[]> {
  const out = new Map<string, { phrase: string; impressions: number; position: number }[]>(), taken = new Set<string>();
  for (const r of adb.db.prepare(`SELECT query, page_key page, SUM(impressions) impressions, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) position FROM gsc_rows
      WHERE query IS NOT NULL AND page_key IS NOT NULL AND date > date(@end, '-${PLAN_DAYS} days') AND date <= @end GROUP BY query, page_key HAVING SUM(impressions) >= 10 ORDER BY 3 DESC`).iterate({ end }) as Iterable<{ query: string; page: string; impressions: number; position: number }>) {
    if (taken.has(r.query)) continue; taken.add(r.query);
    const p = pages.get(r.page), n = r.query.split(' ').length;
    // Only words the page is plainly about: a search it is shown for by accident makes a misleading link.
    if (!p || n < 2 || n > 5 || notAQuestion(r.query) || [...words(r.query)].filter(w => !words(p.title).has(w)).length > (n > 3 ? 1 : 0)) continue;
    const l = out.get(r.page) ?? out.set(r.page, []).get(r.page)!; if (l.length < 12) l.push({ phrase: r.query, impressions: r.impressions, position: r.position });
  }
  return out;
}
/** What a page calls itself, when no other page's title says it too: "Gemini MCP" from "Gemini MCP: What It Does". */
export function ownNames(pages: SitePage[]): Map<string, string> {
  const out = new Map<string, string>(), titles = pages.map(p => words(p.title));
  for (const p of pages) {
    const w = p.title.split(/[:?!|(,]| - /)[0].trim().split(/\s+/); while (w.length && (EMPTY.test(w[0]) || !words(w[0]).size)) w.shift(); while (w.length && (EMPTY.test(w[w.length - 1]) || !words(w[w.length - 1]).size)) w.pop();
    const k = [...words(w.join(' '))]; if (k.length < 2 || w.length > 5 || titles.filter(t => k.every(x => t.has(x))).length > 1) continue;
    out.set(p.page, w.join(' ').toLowerCase());
  }
  return out;
}
const flat = (s: string): string => s.toLowerCase().replace(/[-–—‑]/g, ' ').replace(/[’]/g, "'");
const SPLIT = /(?<=[.!?])\s+(?=[\p{Lu}\d"“'])/u, tokens = (s: string): string[] => s.match(/[\p{L}\p{N}]+/gu) ?? [];
const usable = (s: string): boolean => s.length <= 320 && s.trim().split(/\s+/).length >= 6;
/** The words of a sentence that are the phrase, whole words only. */
function wordsIn(s: string, f: string, p: string): string | null {
  for (let i = f.indexOf(p); i >= 0; i = f.indexOf(p, i + 1)) if (!/[\p{L}\p{N}]/u.test(f[i - 1] ?? ' ') && !/[\p{L}\p{N}]/u.test(f[i + p.length] ?? ' ')) return s.slice(i, i + p.length);
  return null;
}
/** The sentence that says a phrase word for word, and the words as they are written there. */
export function sentenceWith(text: string, phrase: string): { sentence: string; as: string } | null {
  const p = flat(phrase);
  for (const s of text.split(SPLIT)) { const as = usable(s) ? wordsIn(s, flat(s), p) : null; if (as != null) return { sentence: s.trim(), as }; }
  return null;
}
const breathe = (): Promise<void> => new Promise(r => setImmediate(r));
export interface Said { page: string; heading: string | null; sentence: string; as: string }
/** Every sentence of every page by the words in it, so that a phrase is looked up and not searched for in all of them. Gives the first sentence of each page. */
export async function sayings(text: ReadonlyMap<string, { heading: string | null; text: string }[]>): Promise<(phrase: string) => Said[]> {
  const all: { page: string; heading: string | null; s: string; f: string }[] = [], by = new Map<string, number[]>(); let n = 0;
  for (const [page, l] of text) {
    for (const c of l) for (const s of c.text.split(SPLIT)) { if (!usable(s)) continue; const f = flat(s), i = all.push({ page, heading: c.heading, s, f }) - 1; for (const w of new Set(tokens(f))) (by.get(w) ?? by.set(w, []).get(w)!).push(i); }
    if (++n % 20 === 0) await breathe();
  }
  return phrase => {
    const p = flat(phrase), lists = tokens(p).map(w => by.get(w) ?? []); if (!lists.length) return [];
    const out = new Map<string, Said>();
    for (const i of lists.reduce((a, b) => (b.length < a.length ? b : a))) { const x = all[i]; if (out.has(x.page)) continue; const as = wordsIn(x.s, x.f, p); if (as != null) out.set(x.page, { page: x.page, heading: x.heading, sentence: x.s.trim(), as }); }
    return [...out.values()];
  };
}

export const linksToAdd: View = {
  id: 'links', group: 'Site plan', label: 'Links to add', question: 'Which of my pages should link to each other, and in which sentence?', free: true, needsSite: true, fields: [],
  title: a => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, ''),
  plan: () => [], seconds: () => 20,
  run: async (a, ctx) => {
    const d = withSite(ctx.dataDir, a.siteUrl, adb => {
      const s = sitePages(adb), content = s.pages.filter(p => p.kind === 'content'), by = new Map(content.map(p => [p.page, p]));
      const linked = new Map<string, Set<string>>(), said = new Map<string, string[]>();
      for (const l of adb.db.prepare(`SELECT source_key s, target_key t, anchor_text x, placement FROM links WHERE is_internal = 1`).iterate() as Iterable<{ s: string; t: string; x: string | null; placement: string | null }>) {
        if (!by.has(l.s)) continue; if (by.has(l.t)) (linked.get(l.s) ?? linked.set(l.s, new Set()).get(l.s)!).add(l.t); if (l.placement === 'body' && l.x) (said.get(l.s) ?? said.set(l.s, []).get(l.s)!).push(flat(l.x));
      }
      const text = new Map<string, { heading: string | null; text: string }[]>((adb.db.prepare(`SELECT url_key page, body_chunks c FROM pages WHERE body_chunks IS NOT NULL AND indexable = 1`).all() as { page: string; c: string }[]).filter(r => by.has(r.page)).map(r => { try { return [r.page, (JSON.parse(r.c) as { heading?: string; text?: string }[]).filter(x => x.text).map(x => ({ heading: x.heading ?? null, text: x.text! }))]; } catch { return [r.page, []]; } }));
      return { content, linked, said, text, names: ownNames(content), phrases: s.end ? phrasesFor(adb, s.end, by) : null, total: s.total };
    });
    if (!d || d.content.length < 3) throw new Error('This site has too few crawled pages. Crawl it first: it is free.');
    if (!d.phrases) throw new Error('This site holds no Search Console data yet, so the words to link from are not known. Sync it first: it is free.');
    ctx.say(`Comparing ${short(d.content.length)} pages`);
    const v = await ctx.embed(d.content.map(p => p.text)), rows: { from: SitePage; to: SitePage; phrase: string; as: string; sentence: string; heading: string | null; close: number; shown: number | null; position: number | null; score: number }[] = [];
    const say = await sayings(d.text), at = new Map(d.content.map((p, i) => [p.page, i]));
    for (const [ti, to] of d.content.entries()) {
      const name = d.names.get(to.page), phrases = [...(d.phrases.get(to.page) ?? []), ...(name ? [{ phrase: name, impressions: null, position: to.position }] : [])]; if (!phrases.length) continue;
      if (ti % 20 === 19) await breathe();
      const done = new Set<string>([to.page]);
      for (const ph of phrases) for (const s of say(ph.phrase)) {
        const fi = done.has(s.page) || d.linked.get(s.page)?.has(to.page) ? undefined : at.get(s.page); if (fi == null) continue;
        if ((d.said.get(s.page) ?? []).some(x => x.includes(flat(ph.phrase)))) continue; // those words are a link already
        const from = d.content[fi], close = near(v[ti], v[fi]); if (close < RELATED) continue;
        done.add(s.page);
        // Worth most: a page just short of the top, few links to it, from a strong page near in meaning.
        const room = ph.position != null && ph.position > 3 && ph.position <= 20 ? 1 : 0.4;
        rows.push({ from, to, phrase: ph.phrase, as: s.as, sentence: s.sentence, heading: s.heading, close, shown: ph.impressions, position: ph.position, score: Math.log2(2 + (ph.impressions ?? to.impressions ?? 0)) * room * (0.3 + from.strength / 100) * close / Math.sqrt(1 + to.links) });
      }
    }
    rows.sort((x, y) => y.score - x.score);
    const nTo = new Map<string, number>(), nFrom = new Map<string, number>(), keep = rows.filter(r => { const t = nTo.get(r.to.page) ?? 0, f = nFrom.get(r.from.page) ?? 0; if (t >= PER_PAGE || f >= PER_PAGE) return false; nTo.set(r.to.page, t + 1); nFrom.set(r.from.page, f + 1); return true; }).slice(0, MOST);
    // Pages Google shows, that few pages link to and no sentence fits: the nearest pages, so that a sentence can be written.
    const need = d.content.map((p, i) => ({ p, i })).filter(({ p }) => p.links <= 2 && (p.impressions ?? 0) >= 50 && !nTo.has(p.page)).sort((x, y) => (y.p.impressions ?? 0) - (x.p.impressions ?? 0)).slice(0, 100)
      .map(({ p, i }) => ({ p, from: d.content.map((q, j) => ({ q, n: j === i || d.linked.get(q.page)?.has(p.page) ? 0 : near(v[i], v[j]) })).filter(x => x.n >= 0.5).sort((x, y) => y.n - x.n).slice(0, 3) })).filter(x => x.from.length);
    const cells = (r: typeof rows[number]): Cell[] => [pathOf(r.from.page), r.sentence, r.as, r.to.page, `${r.shown == null ? `Shown ${short(r.to.impressions)} times in all` : `Shown ${short(r.shown)} times for "${r.phrase}", average place ${round(r.position, 1)}`}. ${r.to.links} ${r.to.links === 1 ? 'page links' : 'pages link'} to it now`, r.heading, Math.round(r.close * 100), Math.round(r.from.strength), r.from.page];
    const first = keep[0];
    return {
      verdict: first ? `${short(keep.length)} ${keep.length === 1 ? 'link' : 'links'} to add, all in sentences you have already written. Start on ${pathOf(first.from.page)}: link "${first.as}" to ${pathOf(first.to.page)}.` : 'No sentence on your pages names another page without linking to it.',
      facts: [{ label: 'Links to add', value: keep.length, kind: 'num', note: rows.length > keep.length ? `the best of ${short(rows.length)}` : undefined }, { label: 'Pages that would gain one', value: nTo.size, kind: 'num' }, { label: 'Pages compared', value: d.content.length, kind: 'num' }],
      charts: [],
      tables: [
        { id: 'links', label: 'Links to add', read: true, about: 'Most useful first.', rows: keep.map(cells), empty: 'Nothing found: no page names another one without linking to it.',
          columns: [{ key: 'on', label: 'On this page', kind: 'text' }, { key: 'sentence', label: 'In this sentence', kind: 'text' }, { key: 'as', label: 'Link these words', kind: 'text' }, { key: 'to', label: 'To this page', kind: 'url' }, { key: 'why', label: 'Why', kind: 'text' }, { key: 'heading', label: 'Under this heading', kind: 'text' }, { key: 'close', label: 'Closeness (0-100)', kind: 'num' }, { key: 'strength', label: 'Strength of the page (0-100)', kind: 'num' }, { key: 'from', label: 'Open the page', kind: 'url' }] },
        { id: 'write', label: 'Needs a new sentence', read: true, about: 'Pages Google shows that two pages or fewer link to, and where a sentence about them would fit best.', rows: need.map(({ p, from }) => [p.title, p.page, p.impressions, p.links, ...[0, 1, 2].map(i => from[i]?.q.page ?? null)]), empty: 'Every page Google shows has a link to add, or enough already.',
          columns: [{ key: 'title', label: 'Page', kind: 'text' }, { key: 'page', label: 'Address', kind: 'url' }, { key: 'impressions', label: `Times shown in ${PLAN_DAYS} days`, kind: 'num' }, { key: 'links', label: 'Pages linking to it', kind: 'num' }, { key: 'a', label: 'Closest page', kind: 'url' }, { key: 'b', label: 'Second closest', kind: 'url' }, { key: 'c', label: 'Third closest', kind: 'url' }] },
      ],
      notes: notes(`Up to ${PER_PAGE} links to any one page, and ${PER_PAGE} from any one page.`, 'A page counts as linked if any link to it exists there, menus included.', "Strength comes from your own links between pages, worked out from the crawl. It is not Google's figure.", 'The sentence is as it was at the last crawl. Read it before you link it: the words may mean something else there.', 'Closeness is worked out on this computer.'),
    };
  },
};
