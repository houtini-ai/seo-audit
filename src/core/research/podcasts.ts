/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import * as cheerio from '../../vendor/cheerio.js';
import { each, type ReadPublic } from '../politeReader.js';
import type { SourceClient } from '../sources/SourceClient.js';

/** Podcasts on a topic: found in Apple's directory, then judged on each show's own feed. */
export interface Podcast {
  name: string; by: string | null; url: string | null; site: string | null; episodes: number | null; last: string | null;
  /** Days between recent episodes; null when the feed couldn't be read. */
  gapDays: number | null;
  /** Recent episodes about the topic, of those read. */
  onTopic: number | null; read: number | null;
  /** The searches of the directory that returned it. */
  found: string[]; example: string | null;
}
interface Listed { collectionId: number; collectionName: string; artistName?: string; collectionViewUrl?: string; feedUrl?: string; releaseDate?: string; trackCount?: number }

const RECENT = 30;
/** The newest episodes of a feed. A long feed is read only as far as it was downloaded. */
export function readFeed(xml: string): { site: string | null; episodes: { title: string; about: string; at: number | null; url: string | null }[] } {
  const $ = cheerio.load(xml, { xmlMode: true });
  const site = $('channel > link').first().text().trim() || null;
  const episodes = $('item, entry').slice(0, 60).map((_, e) => {
    const x = $(e), at = Date.parse(x.find('pubDate, published, updated').first().text().trim());
    return { title: x.children('title').first().text().replace(/\s+/g, ' ').trim(), about: x.find('description, summary, content').first().text().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400), at: Number.isFinite(at) ? at : null, url: x.children('link').first().text().trim() || x.children('link').first().attr('href') || null };
  }).get().filter(e => e.title).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, RECENT);
  return { site: site && /^https?:/.test(site) ? site : null, episodes };
}

export async function findPodcasts(sources: SourceClient, read: ReadPublic, o: { terms: string[]; country: string; about: (text: string) => boolean; say: (s: string) => void; max?: number }): Promise<{ shows: Podcast[]; listed: number; unread: number }> {
  const by = new Map<number, { l: Listed; found: string[]; best: number }>();
  for (const [i, term] of o.terms.entries()) {
    o.say(`Looking for podcasts: ${i + 1} of ${o.terms.length}`);
    const r = await sources.json<{ results?: Listed[] }>('itunes', `https://itunes.apple.com/search?${new URLSearchParams({ term, media: 'podcast', entity: 'podcast', country: o.country, limit: '50' })}`);
    (r.results ?? []).forEach((l, n) => { const x = by.get(l.collectionId); if (x) { x.found.push(term); x.best = Math.min(x.best, n); } else by.set(l.collectionId, { l, found: [term], best: n }); });
  }
  const top = [...by.values()].sort((a, b) => Number(o.about(b.l.collectionName)) - Number(o.about(a.l.collectionName)) || b.found.length - a.found.length || a.best - b.best).slice(0, o.max ?? 40);
  let done = 0;
  const feeds = await each(top, 6, async x => {
    try { return x.l.feedUrl ? readFeed((await read(x.l.feedUrl, { maxBytes: 1_500_000 })).text) : null; } finally { o.say(`Reading podcast feeds: ${++done} of ${top.length}`); }
  });
  const shows = top.map(({ l, found }, i): Podcast => {
    const f = feeds[i], eps = f?.episodes ?? [], dated = eps.filter(e => e.at != null).slice(0, 10), hits = eps.filter(e => o.about(`${e.title} ${e.about}`));
    const last = dated[0]?.at ?? (l.releaseDate ? Date.parse(l.releaseDate) : NaN);
    return {
      name: l.collectionName, by: l.artistName ?? null, url: l.collectionViewUrl?.split('?')[0] ?? null, site: f?.site ?? null, episodes: l.trackCount ?? null, found,
      last: Number.isFinite(last) ? new Date(last).toISOString().slice(0, 10) : null,
      gapDays: dated.length > 2 ? Math.round((dated[0].at! - dated[dated.length - 1].at!) / 86400000 / (dated.length - 1)) : null,
      onTopic: eps.length ? hits.length : null, read: eps.length || null, example: hits[0]?.title ?? null,
    };
  });
  return { shows: shows.filter(s => (s.onTopic ?? 0) > 0 || (s.onTopic == null && o.about(s.name))), listed: by.size, unread: shows.filter(s => s.onTopic == null).length };
}
