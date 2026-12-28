/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { brandPredicate, loadBrandQueries } from '../brand.js';
import { queryRowsFor } from '../gscQueryTotals.js';
import type { SourceClient } from '../sources/SourceClient.js';
import { words, wordOverlap } from './lists.js';

/** The words of a topic: which searches to study, which phrases name it, and what people keep saying. */

const SMALL = new Set('a an and or of for to in on with is are my your i it the that this from at by be as you we our can do does did not no if so but how what when where why which who will would should could vs versus than then into out up about have has had was were get got more most all any just they them their its me us one new now'.split(' '));
/** What someone wants from a topic, not what the topic is. */
const INTENT = new Set('best top review cheap cheapest buy price pricing cost good better guide tutorial free online near deal sale discount list idea example tip beginner 2023 2024 2025 2026 2027 reddit youtube video'.split(' '));
export const ANSWER_WORDS = /^(who|what|when|where|why|how|which|can|could|is|are|do|does|did|should|will|would|anyone|has anyone)\b/i;
const single = (w: string): string => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w);
const tokens = (s: string): string[] => s.toLowerCase().replace(/[’']/g, '').split(/[^\p{L}\p{N}.+-]+/u).map(w => w.replace(/^[.+-]+|[.-]+$/g, '')).filter(Boolean);

/** Whether a text says a phrase: all its words, in any order, plural or not. */
export function says(text: string, phrase: string): boolean {
  const t = words(text), p = words(phrase);
  if (!p.size) return false;
  for (const w of p) if (!t.has(w)) return false;
  return true;
}

/** The two or three words that name the topic: what was typed when short, and pairs that keep coming back in the searches. */
export function corePhrases(topic: string, searches: string[]): string[] {
  const out: string[] = [], t = tokens(topic).filter(w => !SMALL.has(w));
  if (t.length && t.length <= 3) out.push(tokens(topic).join(' '));
  const pairs = new Map<string, { as: string; n: number }>(), ones = new Map<string, { as: string; n: number }>();
  const add = (m: typeof pairs, key: string, as: string, seen: Set<string>): void => { if (seen.has(key)) return; seen.add(key); const x = m.get(key); if (x) x.n++; else m.set(key, { as, n: 1 }); };
  for (const s of searches) {
    const w = tokens(s), seen = new Set<string>();
    w.forEach((x, i) => {
      const ok = (v: string | undefined): v is string => !!v && !SMALL.has(v) && !INTENT.has(single(v)) && !/^\d+$/.test(v);
      if (ok(x)) add(ones, single(x), x, seen);
      if (ok(x) && ok(w[i + 1])) add(pairs, `${single(x)} ${single(w[i + 1])}`, `${x} ${w[i + 1]}`, seen);
    });
  }
  const need = Math.max(2, Math.ceil(searches.length * 0.12));
  for (const p of [...pairs.values()].filter(p => p.n >= need).sort((a, b) => b.n - a.n)) if (out.length < 6 && !out.some(o => says(o, p.as) || says(p.as, o))) out.push(p.as);
  if (!out.length) { const best = [...ones.values()].sort((a, b) => b.n - a.n)[0]; if (best && best.n >= searches.length * 0.3) out.push(best.as); }
  return out.length ? out : searches.slice(0, 3);
}

export interface Said { phrase: string; times: number; kinds: number; from: string; example: string }
/** Phrases of 2 to 4 words said in at least 3 different texts and 2 kinds of place. A phrase that only ever appears inside a longer one is left out. */
export function phrasesIn(texts: { t: string; from: string }[], max = 150): Said[] {
  const seen = new Set<string>(), by = new Map<string, { as: Map<string, number>; from: Map<string, number>; n: number; example: string }>();
  for (const { t, from } of texts) {
    const w = tokens(t), id = w.join(' ');
    if (!w.length || seen.has(id)) continue; // the same title again says nothing new
    seen.add(id);
    const here = new Set<string>();
    for (let n = 2; n <= 4; n++) for (let i = 0; i + n <= w.length; i++) {
      const g = w.slice(i, i + n);
      if (SMALL.has(g[0]) || SMALL.has(g[n - 1]) || g.every(x => /^[\d.]+$/.test(x)) || g.some(x => x.length < 2 && !/\d/.test(x)) || g.filter(x => !SMALL.has(x) && !INTENT.has(single(x))).length < 2) continue;
      const key = g.map(single).join(' ');
      if (here.has(key)) continue;
      here.add(key);
      const x = by.get(key) ?? { as: new Map(), from: new Map(), n: 0, example: t };
      x.n++; x.as.set(g.join(' '), (x.as.get(g.join(' ')) ?? 0) + 1); x.from.set(from, (x.from.get(from) ?? 0) + 1);
      by.set(key, x);
    }
  }
  const l = [...by].filter(([, x]) => x.n >= 3 && x.from.size >= 2), top = (m: Map<string, number>): string => [...m].sort((a, b) => b[1] - a[1])[0][0];
  return l.filter(([k, x]) => !l.some(([o, y]) => o !== k && y.n >= x.n * 0.8 && ` ${o} `.includes(` ${k} `)))
    .map(([, x]) => ({ phrase: top(x.as), times: x.n, kinds: x.from.size, from: top(x.from), example: x.example })).sort((a, b) => b.times - a.times || b.kinds - a.kinds).slice(0, max);
}

/** The site's own searches about a topic, most shown first and without its brand. An empty topic takes them all. */
export function suggestFree(adb: AuditDatabase, siteUrl: string, topic: string, core: string[], max: number): string[] {
  const db = adb.db, brand = loadBrandQueries(db, siteUrl), last = db.prepare('SELECT MAX(date) FROM search_analytics').pluck().get() as string | null;
  const l = db.prepare(`SELECT query q, SUM(impressions) i FROM ${queryRowsFor(db, last, 91).table} WHERE query IS NOT NULL AND date >= date((SELECT MAX(date) FROM search_analytics), '-90 days')${brand ? ` AND NOT (${brandPredicate()})` : ''} GROUP BY query HAVING i >= 5 ORDER BY i DESC LIMIT 5000`).all() as { q: string }[];
  const near = [topic, ...core].filter(Boolean);
  return l.map(x => x.q).filter(q => !near.length || near.some(p => says(q, p))).slice(0, max);
}

/** Different enough searches, most important first: near-repeats ("shoe size", "shoes sizes") are dropped. */
export function varied(searches: string[], max: number): string[] {
  const out: { s: string; w: Set<string> }[] = [];
  for (const s of searches) { const w = words(s); if (w.size && s.split(' ').length <= 9 && !/["']|site:|\.(com|net|org)\b/.test(s) && !out.some(o => wordOverlap(o.w, w) >= 0.8)) out.push({ s, w }); if (out.length >= max) break; }
  return out.map(o => o.s);
}

/** Wikipedia articles whose title is the topic, not merely about it. */
export async function articleTerms(sources: SourceClient, lang: string, core: string[]): Promise<string[]> {
  const out = new Set<string>();
  for (const t of core.slice(0, 5)) {
    const r = await sources.json<{ query?: { search?: { title: string; redirecttitle?: string }[] } }>('wikipedia', `https://${lang}.wikipedia.org/w/api.php?${new URLSearchParams({ action: 'query', list: 'search', srsearch: t, srlimit: '5', srprop: 'redirecttitle', format: 'json', formatversion: '2', maxlag: '5' })}`);
    const hit = (r.query?.search ?? []).find(s => [s.title, s.redirecttitle].some(x => x && wordOverlap(words(x.replace(/\s*\(.*\)$/, '')), words(t)) >= 0.99));
    if (hit) out.add(hit.title);
  }
  return [...out];
}
