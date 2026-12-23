/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { newestSchemaDate } from '../../audit/checks.js';
import type { AuditDatabase } from '../AuditDatabase.js';
import { writerName } from '../article.js';
import { gscFreshness } from '../gscFreshness.js';
import { pageRowsFor } from '../gscPageTotals.js';
import { notes, short, shortTitle, type View } from './base.js';
import { withSite } from './lists.js';
import { DASH_NOTE, type Cell } from './types.js';

/**
 * Which of the site's own pages hold a story a publication could use: something only this site knows,
 * with what a writer needs to trust it. Fixed rules over the crawled words; whether anyone would care
 * is a person's call.
 */
interface Chunk { heading?: string; text?: string }
export interface Story { page: string; title: string; signals: { what: string; quote: string }[]; missing: string[]; verdict: 'Ready' | 'Nearly' | 'Not a story' }

// A count, a share, a price or a measure. Not a year, and not part of a name (G29).
const NUMBER = String.raw`(?:(?<![A-Za-z\d])\d[\d,.]*\s?(?:%|per cent\b|percent\b|x\b|times\b|ms\b|fps\b|hz\b|k?w\b|nm\b|[gmt]b\b|[mck]m\b|kg\b)|[$£€]\s?\d[\d,.]*|(?<![A-Za-z\d.,-])(?!(?:19|20)\d\d(?![\d,]))\d[\d,]*(?:\.\d+)?(?![A-Za-z\d]))`;
/** "the Logitech 920" and "March 14" are names and dates, not findings. */
const unnamed = (s: string): string => s.replace(/\b(?!(?:We|I|Our)\b)[A-Z][\w-]*\s\d[\d.]*(?!\s?%|[\d.])/g, ' ');
/** "We tested 40 ...", "our data shows 31% ...": a figure the site found itself. */
const FIRST_PARTY = new RegExp(String.raw`\b(?:we|i)(?:'ve| have)?\s+(?:\w+ly\s+)?(?:surveyed|analy[sz]ed|tested|measured|benchmarked|timed|tracked|counted|collected|studied|polled|logged|recorded|compared|ran|scraped|crawled|sampled)\b[^.!?]{0,160}${NUMBER}|\bour (?:own )?(?:data|survey|tests?|testing|analysis|benchmarks?|measurements?|research|study|figures|results|customers|records)\b[^.!?]{0,160}${NUMBER}`, 'i');
const FINDING = /\b\d+(?:\.\d+)?\s?(?:x|times) (?:faster|slower|higher|lower|more|less|cheaper|bigger|better)\b|\b(?:rose|fell|grew|dropped|increased|decreased|jumped|up|down) (?:by )?\d+(?:\.\d+)?\s?(?:%|per cent|percent)/i;
const SAMPLE = /\b(?:n\s?=\s?\d+|sample (?:of|size)|respondents|participants|(?:surveyed|analy[sz]ed|tested|measured|sampled|polled|compared|tracked|counted)\s+(?:\w+\s){0,3}\d[\d,]*|\d[\d,]*\s+(?:\w+\s){0,2}(?:runs|tests|samples|responses|listings|pages|sites|products|respondents|people|customers|queries|records|models))\b/i;
const METHOD = /\b(?:methodology|how we (?:tested|measured|did|chose|got|collected)|our method|test (?:setup|rig|bench|method)|testing method|we (?:tested|measured|surveyed|analy[sz]ed|collected|sampled) (?:\w+\s){0,6}(?:using|with|on|by|from|over|between))\b/i;
const RANKING = /^\s*(?:the )?(?:top|best|most|worst|fastest|cheapest)\s+\d+\b|\b(?:ranked|ranking|league table|index)\b/i;
const PERIOD = /\b(?:20[12]\d|january|february|march|april|may \d|june|july|august|september|october|november|december)\b/i;
const sentence = (text: string, re: RegExp, clean = (s: string): string => s): string | null => text.split(/(?<=[.!?])\s+/).find(s => re.test(clean(s)))?.trim().slice(0, 260) ?? null;

export function judge(p: { page: string; title: string; h1: string | null; chunks: Chunk[]; dated: string | null; author: boolean; noindex: boolean; rising: string | null }): Story {
  const say = p.chunks.map(c => ({ h: c.heading ?? '', t: (c.text ?? '').replace(/\s+/g, ' ').trim() })), body = say.map(c => `${c.h ? `${c.h}. ` : ''}${c.t}`).join(' ');
  const signals: Story['signals'] = [], add = (what: string, quote: string | null): void => { if (quote) signals.push({ what, quote }); };
  const own = sentence(body, FIRST_PARTY, unnamed), find = sentence(body, FINDING);
  add('Your own figures', own);
  if (own) add('A clear finding', find);
  const dense = say.map(c => ({ c, n: (c.t.match(new RegExp(NUMBER, 'g')) ?? []).length, w: c.t.split(' ').length })).filter(x => x.n >= 15 && x.n / x.w > 0.08).sort((a, b) => b.n - a.n)[0];
  if (own && dense) add('A table or list of data', `${dense.n} figures under "${dense.c.h || p.title}"`);
  if (own && RANKING.test(`${p.h1 ?? p.title}`)) add('A ranking', p.h1 ?? p.title);
  if (own && p.rising) add('More people are searching for this', p.rising);
  // Without figures of its own, a page is an article like any other.
  if (!own) return { page: p.page, title: p.title, signals, missing: [], verdict: 'Not a story' };
  const missing: string[] = [], before = body.slice(0, body.indexOf(own)).split(/\s+/).length;
  if (!SAMPLE.test(body)) missing.push('Say how many were tested, counted or asked');
  if (!METHOD.test(body)) missing.push('Say how it was done');
  if (!p.dated && !PERIOD.test(body)) missing.push('Say when the data is from');
  if (before > 300 && !/\b(key (?:findings|takeaways|points)|at a glance|in short|tl;?dr|summary)\b/i.test(say.slice(0, 4).map(c => c.h).join(' '))) missing.push(`Put the finding first: it starts about ${Math.round(before / 50) * 50} words in`);
  if (!p.author) missing.push('Name the person behind it, who can be quoted');
  if (p.noindex) missing.push('Let search engines show the page');
  return { page: p.page, title: p.title, signals, missing, verdict: missing.length === 0 ? 'Ready' : missing.length <= 3 ? 'Nearly' : 'Not a story' };
}

/** Pages whose searches grew by half or more, 28 days against the 28 before. */
export function risingPages(adb: AuditDatabase): Map<string, string> {
  const end = gscFreshness(adb.db).effectiveMax, out = new Map<string, string>(); if (!end) return out;
  const T = pageRowsFor(adb.db, end, 56).table;
  if (!adb.db.prepare(`SELECT 1 FROM ${T} WHERE date <= date(?, '-55 days') LIMIT 1`).get(end)) return out; // two full spells, or no comparison
  for (const r of adb.db.prepare(`SELECT page_key p, SUM(CASE WHEN date > date(@e, '-28 days') THEN impressions ELSE 0 END) now, SUM(CASE WHEN date <= date(@e, '-28 days') THEN impressions ELSE 0 END) was FROM ${T} WHERE page_key IS NOT NULL AND date > date(@e, '-56 days') AND date <= @e GROUP BY page_key`).all({ e: end }) as { p: string; now: number; was: number }[])
    if (r.was >= 100 && r.now >= r.was * 1.5) out.set(r.p, `Shown ${Math.round((r.now / r.was - 1) * 100)}% more in Google than in the 28 days before`);
  return out;
}
const hasPerson = (jl: string | null): boolean => { try { const walk = (x: any): boolean => typeof x === 'string' && /^\s*[[{]/.test(x) ? walk(JSON.parse(x)) : !!x && typeof x === 'object' && (Array.isArray(x) ? x.some(walk) : (x.author && [x.author].flat().some((a: any) => !!writerName(typeof a === 'string' ? a : a?.['@type'] === 'Organization' ? null : a?.name))) || Object.values(x).some(walk)); return walk(JSON.parse(jl ?? 'null')); } catch { return false; } };

export const pitchable: View = {
  id: 'pitchable', group: 'Stories and PR', label: 'Pages worth pitching', question: 'Which of my pages could a publication use?', free: true, needsSite: true, live: true, fields: [],
  title: a => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, ''),
  plan: () => [],
  run: async (a, ctx) => {
    const r = withSite(ctx.dataDir, a.siteUrl, adb => {
      const up = risingPages(adb), out: Story[] = [];
      for (const p of adb.db.prepare('SELECT url_key page, title, h1, body_chunks b, json_ld jl, indexable i FROM pages WHERE status_code = 200 AND body_chunks IS NOT NULL').iterate() as Iterable<{ page: string; title: string | null; h1: string | null; b: string; jl: string | null; i: number }>) {
        let chunks: Chunk[]; try { chunks = JSON.parse(p.b); } catch { continue; }
        out.push(judge({ page: p.page, title: p.title ?? '', h1: p.h1, chunks, dated: newestSchemaDate(p.jl)?.slice(0, 10) ?? null, author: hasPerson(p.jl), noindex: !p.i, rising: up.get(p.page) ?? null }));
      }
      return out;
    });
    if (!r?.length) throw new Error('This site has no pages here yet. Crawl it first.');
    const has = r.filter(s => s.signals.length).sort((x, y) => x.missing.length - y.missing.length || y.signals.length - x.signals.length), of = (v: Story['verdict']): Story[] => has.filter(s => s.verdict === v), ready = of('Ready'), nearly = of('Nearly'), best = ready[0] ?? nearly[0];
    return {
      verdict: ready.length ? `${ready.length === 1 ? 'One page is' : `${short(ready.length)} pages are`} ready to pitch, starting with "${shortTitle(best.title)}".` : nearly.length ? `Nothing is ready yet. The closest is "${shortTitle(best.title)}": ${best.missing.map(m => m.toLowerCase()).join('; ')}.` : 'No page has figures of your own in it. A small test, count or survey would give you something to pitch.',
      facts: [{ label: 'Ready', value: ready.length, kind: 'num' }, { label: 'Nearly', value: nearly.length, kind: 'num' }, { label: 'Pages with your own figures', value: has.length, kind: 'num', note: `of ${short(r.length)} read` }],
      charts: [],
      tables: [{ id: 'pages', label: 'Pages', facet: 'verdict', read: true, columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'verdict', label: 'Verdict', kind: 'text' }, { key: 'has', label: 'What it has', kind: 'text' }, { key: 'quote', label: 'In its own words', kind: 'text' }, { key: 'missing', label: 'What is missing', kind: 'text' }],
        rows: has.map((s): Cell[] => [s.page, s.verdict, s.signals.map(x => x.what).join(', '), s.signals[0].quote, s.missing.join('; ') || 'Nothing']), empty: 'No page says it measured, counted or surveyed anything.' }],
      notes: notes('"Not a story" here means too much is missing to send to anyone yet.', 'These rules read words, not meaning: they find figures you say are yours and check for what writers ask for. Whether it is interesting is for you to judge.', `${short(r.length - has.length)} pages have no figures of your own and are not listed.`, 'Check that a figure is yours to share before you pitch it. Never pitch customer data without permission.', DASH_NOTE),
    };
  },
};
