/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { notes, short, type RunCtx, type View } from './base.js';
import { cleanKeyword, pageChoices, withSite } from './lists.js';
import { articleFor } from './topicCover.js';
import { languageFor, type Cell } from './types.js';

/**
 * When interest in a subject rises each year, from several years of views of its Wikipedia article: the week it
 * starts, the week it peaks, and the day to have the page ready.
 */
export const YEARS = 5, AHEAD_WEEKS = 5;
const DAY = 86400000, iso = (d: Date): string => d.toISOString().slice(0, 10), middle = (l: number[]): number => { const s = [...l].sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
export interface Season { rises: number; peak: number; ends: number; /** Times the usual week, at the peak. */ times: number; agree: number; years: number }

/** Views by week of the year (0 to 51), each year measured against its own middle week, so growth and one-off news don't count. */
export function weekly(days: { date: string; views: number }[]): Map<number, number[]> {
  const y = new Map<number, number[]>(), n = new Map<number, number[]>();
  for (const d of days) { const t = new Date(`${d.date}T00:00:00Z`), yr = t.getUTCFullYear(), w = Math.min(51, Math.floor((t.getTime() - Date.UTC(yr, 0, 1)) / (7 * DAY))); (y.get(yr) ?? y.set(yr, new Array(52).fill(0)).get(yr)!)[w] += d.views; (n.get(yr) ?? n.set(yr, new Array(52).fill(0)).get(yr)!)[w]++; }
  const out = new Map<number, number[]>();
  for (const [yr, v] of y) { const c = n.get(yr)!; if (c.filter(x => x > 0).length < 52) continue; const mean = v.map((x, i) => x / c[i]), m = middle(mean); if (m > 0) out.set(yr, mean.map(x => x / m)); }
  return out;
}
export const typical = (y: Map<number, number[]>): number[] => Array.from({ length: 52 }, (_, w) => middle([...y.values()].map(v => (v[(w + 51) % 52] + v[w] + v[(w + 1) % 52]) / 3)));
/** A season is a rise of a quarter or more over the usual week, near the same time in most years. Null = none that is clear. */
export function seasonOf(y: Map<number, number[]>): Season | null {
  if (y.size < 3) return null;
  const t = typical(y), usual = middle(t), peak = t.indexOf(Math.max(...t)), times = t[peak] / usual;
  if (times < 1.25) return null;
  const apart = (a: number, b: number): number => { const d = Math.abs(a - b); return Math.min(d, 52 - d); };
  const agree = [...y.values()].filter(v => { const s = v.map((_, w) => (v[(w + 51) % 52] + v[w] + v[(w + 1) % 52]) / 3), top = Math.max(...s); return s.some((x, w) => x >= top * 0.9 && apart(w, peak) <= 4) && s[peak] >= 1.15; }).length;
  if (agree < Math.ceil(y.size * 2 / 3)) return null;
  const line = usual * (1 + (times - 1) * 0.25); let a = peak, b = peak;
  for (let i = 0; i < 40 && t[(a + 51) % 52] >= line; i++) a = (a + 51) % 52;
  for (let i = 0; i < 40 && t[(b + 1) % 52] >= line; i++) b = (b + 1) % 52;
  return { rises: a, peak, ends: b, times, agree, years: y.size };
}
/** The dates for the next peak still to come: ready before the rise, or now when that has passed. */
export function datesOf(s: Season, now: Date): { ready: Date; rises: Date; peak: Date } {
  const at = (yr: number): Date => new Date(Date.UTC(yr, 0, 1) + s.peak * 7 * DAY), y = now.getUTCFullYear(), peak = at(y).getTime() >= now.getTime() ? at(y) : at(y + 1);
  const rises = new Date(peak.getTime() - ((s.peak - s.rises + 52) % 52) * 7 * DAY);
  return { peak, rises, ready: new Date(rises.getTime() - AHEAD_WEEKS * 7 * DAY) };
}

async function views(ctx: RunCtx, lang: string, title: string, now: Date): Promise<{ date: string; views: number }[]> {
  const ymd = (d: Date): string => iso(d).replace(/-/g, ''), end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - DAY);
  const r = await ctx.sources.json<{ items?: { timestamp: string; views: number }[] }>('pageviews', `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${lang}.wikipedia/all-access/user/${encodeURIComponent(title.replace(/ /g, '_'))}/daily/${end.getUTCFullYear() - YEARS}0101/${ymd(end)}`);
  return (r.items ?? []).map(x => ({ date: `${x.timestamp.slice(0, 4)}-${x.timestamp.slice(4, 6)}-${x.timestamp.slice(6, 8)}`, views: x.views }));
}

export const seasons: View = {
  id: 'seasons', group: 'Site plan', label: 'Seasons', question: 'When does interest in my subjects rise each year?', free: true, country: true,
  fields: [{ id: 'topics', kind: 'lines', must: true, what: 'topic', max: 10, label: 'Topics (up to 10, one per line)', example: "father's day\nsunscreen\nskiing", help: 'Subjects Wikipedia has an article on.' }],
  title: a => (a.topics as string[] | null ?? []).map(cleanKeyword).filter(Boolean).slice(0, 3).join(', '),
  plan: a => { if (!(a.topics as string[] | null)?.some(t => cleanKeyword(t))) throw new Error('Add at least one topic.'); return []; },
  run: async (a, ctx) => {
    const topics = [...new Set((a.topics as string[]).map(cleanKeyword).filter(Boolean))].slice(0, 10), lang = languageFor(a.locationCode), now = new Date();
    const l: { topic: string; article: string | null; why: string | null; s: Season | null; curve: number[] | null }[] = [];
    for (const [i, topic] of topics.entries()) {
      ctx.say(`Reading ${YEARS} years of interest: ${i + 1} of ${topics.length}`);
      try {
        const at = await articleFor(ctx, lang, topic); if (!at) { l.push({ topic, article: null, why: 'Wikipedia has no article plainly about it. Try a plainer name.', s: null, curve: null }); continue; }
        const y = weekly(await views(ctx, lang, at.title, now)), s = seasonOf(y);
        l.push({ topic, article: at.title, s, curve: y.size >= 3 ? typical(y) : null, why: y.size < 3 ? `Only ${y.size} full ${y.size === 1 ? 'year' : 'years'} of views, and three are needed.` : s ? null : 'No clear season: interest is much the same all year, or its peaks move.' });
      } catch (e) { l.push({ topic, article: null, why: e instanceof Error ? e.message : String(e), s: null, curve: null }); }
    }
    const mine = withSite(ctx.dataDir, a.siteUrl, adb => pageChoices(adb, l.map(x => ({ name: x.topic, keywords: [x.topic] }))).map(c => c[0]?.page ?? null));
    const year = now.getUTCFullYear();
    const rows = l.map((x, i) => ({ x, i, ...(x.s ? datesOf(x.s, now) : { ready: null, rises: null, peak: null }) })).sort((p, q) => (p.ready?.getTime() ?? 9e15) - (q.ready?.getTime() ?? 9e15));
    const first = rows.find(r => r.ready), shown = first ?? rows.find(r => r.x.curve);
    const cells = (r: typeof rows[number]): Cell[] => [r.x.topic, r.ready ? (r.ready < now ? 'Now' : iso(r.ready)) : null, r.rises ? iso(r.rises) : null, r.peak ? iso(r.peak) : null, r.x.s ? Math.round((r.x.s.times - 1) * 100) : null, r.x.s ? `${r.x.s.agree} of ${r.x.s.years}` : null, r.x.s ? null : r.x.why, r.x.article, ...(mine ? [mine[r.i]] : [])];
    return {
      verdict: first ? `Next: have "${first.x.topic}" ready ${first.ready! < now ? 'now' : `by ${iso(first.ready!)}`}. ${first.rises! < now ? `Interest is rising already, to a peak around ${iso(first.peak!)}` : `Interest starts to rise around ${iso(first.rises!)}`}.` : 'None of these has a clear season, so publish when it suits you.',
      facts: [{ label: 'With a clear season', value: rows.filter(r => r.x.s).length, kind: 'num', note: `of ${short(topics.length)}` }],
      charts: shown?.x.curve ? [{ label: `A typical year for "${shown.x.topic}" (100 = its usual week)`, points: shown.x.curve.map((v, w) => ({ x: iso(new Date(Date.UTC(year, 0, 1) + w * 7 * DAY)), y: Math.round(v * 100) })) }] : [],
      tables: [{ id: 'seasons', label: 'When to be ready', read: true, rows: rows.map(cells), columns: [{ key: 'topic', label: 'Topic', kind: 'text' }, { key: 'ready', label: 'Have the page ready by', kind: 'text' }, { key: 'rises', label: 'Interest starts to rise', kind: 'text' }, { key: 'peak', label: 'Peak', kind: 'text' }, { key: 'times', label: 'Above its usual week, %', kind: 'num' }, { key: 'agree', label: 'Years that agree', kind: 'text' }, { key: 'why', label: 'Why there is no date', kind: 'text' }, { key: 'article', label: 'Wikipedia article', kind: 'text' }, ...(mine ? [{ key: 'page', label: 'Your page', kind: 'url' as const }] : [])] }],
      notes: notes('Keep one permanent address and update it each year. A new page every year starts from nothing.', `"Ready" is ${AHEAD_WEEKS} weeks before the rise, to give Google time to read the changes.`, 'Interest is how often people open the Wikipedia article in this language, in every country that reads it. It is a sign of when, not of how many will search or buy.', 'Dates that move, such as Easter, blur the weeks around them.', 'Views from Wikimedia, CC0.'),
    };
  },
};
