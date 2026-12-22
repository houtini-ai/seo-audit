/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { DfsResponse } from '../DataForSeoClient.js';
import { readAnswer, type AiAnswer } from '../aiAnswer.js';
import { featureEntries, type FeatureEntry } from '../serpFeatures.js';
import { organicHost } from '../serpHost.js';
import { parseSerpForRecon } from '../serpRecon.js';
import { urlKey } from '../url-key.js';

/** A Google results page, reduced to what Research shows and compares. */
export interface SerpPage {
  organic: { position: number; host: string | null; url: string | null; shownAs: string | null; title: string; /** Who posted it, on a site that carries other people's work (a channel, a subreddit). Absent on pages stored before 1.3. */ by?: string | null; /** What Google says of it there: replies or views, and its age. */ stats?: string | null }[];
  /** Everything on the page that isn't a normal result, in page order. */
  features: { type: string; position: number | null }[];
  ai: { present: boolean; /** False when Google's sources didn't come back: nothing is known about who is cited. */ read: boolean; /** Google altered this page for automated reading: its sources are real, but another reader may see others. */ repaired: boolean; sources: { host: string | null; /** The source as Google names it ("Semrush"). */ name?: string | null; url: string | null; title: string }[]; /** What it says, with the sources of each statement. Null when Google did not return its text; absent before 1.3. */ answer?: AiAnswer | null };
  questions: { question: string; after: string | null }[];
  related: string[];
  /** What each feature shows. Absent on pages stored before 1.3. */
  shown?: FeatureEntry[];
}

export function readSerp(resp: DfsResponse): SerpPage {
  const items: any[] = (resp.tasks?.[0]?.result?.[0]?.items ?? []).filter(Boolean);
  const r = parseSerpForRecon(resp, '');
  const ai = items.find(i => i.type === 'ai_overview' && i.markdown), refs = ai ? [...(ai.references ?? []), ...(ai.items ?? []).flatMap((x: any) => x?.references ?? [])] : [];
  const page: SerpPage = {
    organic: [], features: [], questions: [], related: [], shown: featureEntries(items),
    ai: { present: r.aioPresent, read: r.aioResolved, repaired: r.restoredFromWeb, sources: r.aioReferences.map(x => ({ host: x.domain || null, name: x.shownAs ?? null, url: x.url || null, title: x.title })), answer: ai ? readAnswer(ai.markdown, refs) : null },
  };
  /** Site name to site, from the results that show both. A name used by two sites names neither. */
  const named = new Map<string, string | null>();
  for (const it of items) {
    if (it.type === 'organic') {
      const h = organicHost(it);
      page.organic.push({ position: Number(it.rank_group) || page.organic.length + 1, host: h.host, url: h.url, shownAs: h.via === 'platform' ? null : h.shownAs, title: it.title ?? '', by: h.via === 'platform' ? String(it.website_name ?? '').split('·')[1]?.trim() || null : null, stats: h.via === 'platform' && it.breadcrumb ? String(it.breadcrumb).replace(/\s+/g, ' ').trim() : null });
      const n = String(it.website_name ?? '').trim().toLowerCase();
      if (n && h.host && h.via !== 'platform') named.set(n, named.has(n) && named.get(n) !== h.host ? null : h.host);
      continue;
    }
    page.features.push({ type: String(it.type), position: Number(it.rank_absolute) || null });
    if (it.type === 'people_also_ask') {
      for (const q of it.items ?? []) if (q?.title) page.questions.push({ question: q.title, after: q.seed_question ?? null });
    } else if (it.type === 'related_searches') {
      for (const t of it.items ?? []) { const s = typeof t === 'string' ? t : t?.title; if (s) page.related.push(s); }
    }
  }
  for (const s of [...page.ai.sources, ...(page.ai.answer?.sources ?? [])]) s.host ??= named.get((s.name ?? '').toLowerCase()) ?? null;
  return page;
}

/**
 * What makes two results the same page. Google mostly hides the address behind a redirect now, so a
 * result is known by its address when there is one and by its site and title when there isn't.
 */
const idsOf = (o: SerpPage['organic'][number]): string[] => {
  const site = o.host ?? o.shownAs ?? '';
  const title = o.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return [...(o.url ? [`u:${urlKey(o.url)}`] : []), ...(site && title ? [`t:${site.toLowerCase()}|${title}`] : [])];
};
export const topIds = (p: SerpPage, top = 10): string[][] => p.organic.filter(o => o.position <= top).map(idsOf).filter(x => x.length);

/** How many of the first page's results two searches share. */
export function sharedResults(a: string[][], b: string[][], ignore: ReadonlySet<string> = new Set()): number {
  const inB = new Set(b.flat());
  return a.filter(ids => !ids.some(i => ignore.has(i)) && ids.some(i => inB.has(i))).length;
}

/** Pages that rank for a large share of all the searches say nothing about which belong together. */
export function everywhere(pages: string[][][], share = 0.4, atLeast = 5): Set<string> {
  const n = new Map<string, number>();
  for (const p of pages) for (const id of new Set(p.flat())) n.set(id, (n.get(id) ?? 0) + 1);
  return new Set([...n].filter(([, c]) => c >= atLeast && c > pages.length * share).map(([id]) => id));
}

/**
 * Whether two searches are answered by the same pages, as a score (0 = no): `need` results in common
 * leaving out those that rank everywhere, or half the first page in common counting them. Without the
 * second rule a list about one narrow topic falls apart, because there the right pages do rank everywhere.
 */
export function likeness(a: string[][], b: string[][], need: number, skip: ReadonlySet<string>): number {
  const all = sharedResults(a, b);
  return all >= Math.max(5, need) || sharedResults(a, b, skip) >= need ? all : 0;
}
