/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { ResearchStore } from './store.js';
import { createHash } from 'node:crypto';
import type { AuditDatabase } from '../AuditDatabase.js';
import { ModelMissingError } from '../localModel.js';
import { embed } from '../embeddings.js';
import { scorePassages } from '../reranker.js';
import { ownPages, words } from './lists.js';

/**
 * Whether one of the site's own passages answers a question. A small model on this computer scores
 * each passage against it (free, nothing leaves the machine); the bands are the ones the audit uses.
 * It judges the subject, not whether the answer is right.
 */
export type Answered = 'yes' | 'partly' | 'no';
export interface Coverage { state: Answered; score: number | null; page: string | null; title: string | null; heading: string | null; text: string }
export const ANSWERED: Record<Answered, string> = { yes: 'Answered', partly: 'Partly answered', no: 'Not answered' };
export const bandOf = (score: number): Answered => (score >= 3 ? 'yes' : score >= 0 ? 'partly' : 'no');
const PAGES_TRIED = 8;

/**
 * The small model, asked once about each passage: the queue, the site plan and the AI pages ask the same things, and
 * a page rarely changes. A site of a few hundred pages is twenty thousand passages, and a minute's work, the first time.
 */
type Memory = Pick<ResearchStore, 'scores' | 'saveScores' | 'vectors' | 'saveVectors' | 'forgetOldScores'>;
async function once<T>(keys: Buffer[], known: (k: Buffer[]) => (T | null)[], work: (at: number[]) => Promise<T[]>, save: (l: [Buffer, T][]) => void): Promise<T[]> {
  const out = known(keys), fresh = out.flatMap((v, i) => (v === null ? [i] : []));
  if (fresh.length) {
    const got = await work(fresh); fresh.forEach((i, n) => { out[i] = got[n]; });
    try { save(fresh.map((i, n) => [keys[i], got[n]])); } catch { /* another program is writing: worked out again next time */ }
  }
  return out as T[];
}
const keyOf = (s: string): Buffer => createHash('sha1').update(s).digest();
export function scorerFor(store: Memory, model: Scorer = scorePassages): Scorer {
  try { store.forgetOldScores(); } catch { /* next time */ }
  return (query, passages) => once(passages.map(p => keyOf(`${query}\n${p}`)), store.scores, at => model(query, at.map(i => passages[i])), l => store.saveScores(l));
}
export const embedderFor = (store: Memory, model: (texts: string[]) => Promise<Float32Array[]> = embed) => (texts: string[]): Promise<Float32Array[]> =>
  once(texts.map(keyOf), store.vectors, at => model(at.map(i => texts[i])), l => store.saveVectors(l));
export const localScorer: Scorer = scorePassages;
export type Scorer = (query: string, passages: string[]) => Promise<number[]>;
interface Passage { heading: string | null; text: string }
interface Page { page: string; title: string | null; passages: Passage[]; said: Set<string> }

/** Loads the scoring model before anything is paid for: without it, a paid answer could not be compared with the site. */
export async function modelReady(score: Scorer): Promise<void> {
  try { await score('is it ready', ['Yes, it is ready.']); } catch (e) { if (e instanceof ModelMissingError) throw new Error(`${e.message}. Nothing was spent.`); console.error('[research] scoring model:', e); throw new Error('The small model that reads your pages could not be loaded. It is downloaded once, so check the internet connection and try again. Nothing was spent.'); }
}

export class OwnPassages {
  private readonly pages = new Map<string, Page>();
  constructor(private readonly adb: AuditDatabase, private readonly score: Scorer = localScorer) {
    for (const r of adb.db.prepare(`SELECT url_key page, title, h1, body_chunks chunks FROM pages WHERE indexable = 1 AND status_code = 200 AND body_chunks IS NOT NULL`).iterate() as Iterable<{ page: string; title: string | null; h1: string | null; chunks: string }>) {
      let c: { heading?: string; text?: string }[] = [];
      try { c = JSON.parse(r.chunks); } catch { /* unreadable: no passages */ }
      const passages = c.map(x => ({ heading: x.heading || null, text: (x.text ?? '').trim() })).filter(x => x.text.length > 20);
      if (passages.length) this.pages.set(r.page, { page: r.page, title: r.title, passages, said: words([r.title, r.h1, ...passages.map(p => `${p.heading ?? ''} ${p.text}`)].join(' ')) });
    }
  }
  get size(): number { return this.pages.size; }
  has(page: string): boolean { return this.pages.has(page); }
  /**
   * The best passage for a question among: the pages given, those Google shows for it, and those that
   * use most of its words. No page comes near it: "no", with no page. Null = it can't be told: nothing was
   * read here, or Google shows a page whose words we don't have.
   */
  async best(query: string, first: string[] = []): Promise<Coverage | null> {
    const w = words(query), shown = ownPages(this.adb, [query.toLowerCase()])?.get(query.toLowerCase()) ?? [];
    const near = [...this.pages.values()].map(p => ({ p, n: [...w].filter(x => p.said.has(x)).length / Math.max(1, w.size) })).filter(x => x.n >= 0.5).sort((a, b) => b.n - a.n || a.p.passages.length - b.p.passages.length);
    const tried = [...new Set([...first, ...shown.map(s => s.page), ...near.map(x => x.p.page)])].map(k => this.pages.get(k)).filter((p): p is Page => !!p).slice(0, PAGES_TRIED);
    const all = tried.flatMap(p => p.passages.map(x => ({ p, x })));
    if (!all.length) return !this.pages.size || [...first, ...shown.map(s => s.page)].some(k => !this.pages.has(k)) ? null : { state: 'no', score: null, page: null, title: null, heading: null, text: '' };
    const s = await this.score(query, all.map(({ x }) => `${x.heading ? `${x.heading}. ` : ''}${x.text}`));
    let i = 0; s.forEach((v, n) => { if (v > s[i]) i = n; });
    return { state: bandOf(s[i]), score: Math.round(s[i] * 100) / 100, page: all[i].p.page, title: all[i].p.title, heading: all[i].x.heading, text: all[i].x.text };
  }
}
