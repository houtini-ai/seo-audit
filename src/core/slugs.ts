/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/** How alike two addresses are, for finding where a dead page's visitors should go. */
export const tokens = (path: string): string[] => path.toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length > 0);
export const pathOf = (u: string): string => { try { return decodeURIComponent(new URL(u).pathname).toLowerCase(); } catch { return u.toLowerCase(); } };

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Token weights: how many live URLs each token appears in. Built once per site by tokenWeights(). */
export type TokenWeights = { df: Map<string, number>; n: number };
export function tokenWeights(liveUrls: string[]): TokenWeights {
  const df = new Map<string, number>();
  for (const u of liveUrls) for (const t of new Set(tokens(pathOf(u)))) df.set(t, (df.get(t) ?? 0) + 1);
  return { df, n: liveUrls.length };
}
// A token shared by many live URLs (buyers, guide, review, settings) says little about WHICH page a
// slug meant; a token on one or two pages (a brand, a model) says a lot. Smoothed IDF, floored so a
// token common to the whole site still counts a little. (#40)
const weightOf = (t: string, w?: TokenWeights): number => {
  if (!w || !w.n) return 1;
  const df = w.df.get(t) ?? 0;
  // Normalised so a token on one live page weighs 1 and a token on every page weighs the floor.
  const denom = Math.log((1 + w.n) / 2) || 1;
  return Math.min(1, Math.max(0.15, Math.log((1 + w.n) / (1 + df)) / denom));
};

/** The most two addresses with different numbers in them can score: under every bar for a confident match. */
const OTHER_NUMBER = 0.55;

/** Slug similarity: the better of weighted token overlap (reordered/extra words, rare tokens count
 *  more) and edit similarity (typos). Dice form: a renamed post that gained or lost a word keeps a fair score. */
export function slugSimilarity(a: string, b: string, w?: TokenWeights): number {
  const pa = pathOf(a).replace(/\/+$/, ''), pb = pathOf(b).replace(/\/+$/, '');
  const ta = new Set(tokens(pa)), tb = new Set(tokens(pb));
  let inter = 0, sa = 0, sb = 0;
  for (const t of ta) { const x = weightOf(t, w); sa += x; if (tb.has(t)) inter += x; }
  for (const t of tb) sb += weightOf(t, w);
  const dice = sa + sb ? (2 * inter) / (sa + sb) : 0;
  const lev = 1 - levenshtein(pa, pb) / Math.max(pa.length, pb.length, 1), score = Math.max(dice, lev);
  // widget-1234 and widget-1235 are two products, however alike they are to read. A year may differ: last year's guide became this year's.
  const numbers = (own: Set<string>, other: Set<string>): string[] => [...own].filter(t => /\d/.test(t) && !/^(19|20)\d\d$/.test(t) && !other.has(t));
  return numbers(ta, tb).length && numbers(tb, ta).length ? Math.min(score, OTHER_NUMBER) : score;
}
