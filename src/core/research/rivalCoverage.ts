/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { itemsOf } from '../dfsTypes.js';
import { hostMatchesDomain } from '../serpHost.js';
import { domainArg, notes, num, ownHost, short, type Ask, type PlanLine, type View } from './base.js';
import { googleStories } from './stories.js';
import { AUTHORITY_NOTE, DASH_NOTE, type Cell } from './types.js';

/** Who has started linking to competitors, and who is writing about them: the shape of the campaigns they run. */
const ROWS = 200, DAY = 86400000, SPAM = 50, LINKS_PRICE = 0.024 + ROWS * 0.00004; // the task and row price seen on live runs, rounded up
const rivals = (a: Ask): string[] => {
  const l = [...new Set((a.rivals as string[] | null ?? []).filter(x => x.trim()).map(domainArg))].filter(d => !ownHost(a, d));
  if (!l.length) throw new Error('Add at least one competitor.');
  if (l.length > 5) throw new Error('Up to 5 competitors at a time.');
  return l;
};
export const rivalCoverage: View = {
  id: 'rival-coverage', group: 'Stories and PR', label: 'Competitor coverage', question: 'Who has started linking to or writing about my competitors?',
  fields: [
    { id: 'rivals', kind: 'lines', label: 'Competitors (up to 5, one per line)', example: 'example.com', what: 'domain', max: 5 },
    { id: 'names', kind: 'lines', label: 'Their names, as the press writes them (optional)', example: 'Example Ltd', what: 'topic', max: 5, help: 'For the news search. Free.' },
    { id: 'days', kind: 'choice', label: 'From the last', options: [{ value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '7', label: '7 days' }] },
  ],
  title: a => rivals(a).join(', '),
  plan: (a): PlanLine[] => rivals(a).map(d => ({ label: `Sites that started linking to ${d}`, usd: LINKS_PRICE })),
  run: async (a, ctx) => {
    const l = rivals(a), days = Number(a.days), from = new Date(Date.now() - days * DAY).toISOString().slice(0, 10), by = new Map<string, { to: Map<string, { seen: string; links: number | null }>; rank: number | null; spam: number | null }>(), totals = new Map<string, number>(), problems: string[] = []; let news: Cell[][] = [];
    for (const d of l) try {
      const r = await ctx.paid(`Looking up new links to ${d}`, (dfs, o) => dfs.call('/v3/backlinks/referring_domains/live', [{ target: d, limit: ROWS, order_by: ['rank,desc'], filters: ['first_seen', '>', `${from} 00:00:00 +00:00`], backlinks_status_type: 'live', exclude_internal_backlinks: true }], o));
      totals.set(d, num(r.tasks?.[0]?.result?.[0]?.total_count) ?? 0);
      for (const x of itemsOf(r) as any[]) { const h = String(x.domain ?? '').replace(/^www\./, ''); if (!h || hostMatchesDomain(h, d)) continue; const y = by.get(h) ?? { to: new Map(), rank: num(x.rank), spam: num(x.backlinks_spam_score) }; y.to.set(d, { seen: String(x.first_seen ?? '').slice(0, 10), links: num(x.backlinks) }); by.set(h, y); }
    } catch (e) { problems.push(`New links to ${d} could not be read: ${e instanceof Error ? e.message : String(e)}`); }
    if (!totals.size) throw new Error(problems[0]);
    const names = (a.names as string[] | null ?? []).map(x => x.trim()).filter(Boolean).slice(0, 5);
    for (const [i, n] of names.entries()) {
      ctx.say(`Searching Google News: ${i + 1} of ${names.length}`);
      try { news.push(...(await googleStories(ctx, n, days, a.locationCode)).map((x): Cell[] => [x.title, n, x.from, x.at ? new Date(x.at).toISOString().slice(0, 10) : null, x.url])); }
      catch (e) { problems.push(e instanceof Error ? e.message : String(e)); }
    }
    const once = new Set<string>(); news = news.filter(r => !once.has(`${r[0]}|${r[1]}`) && !!once.add(`${r[0]}|${r[1]}`));
    const good = [...by].filter(([, x]) => (x.spam ?? 0) < SPAM).sort((x, y) => (y[1].rank ?? 0) - (x[1].rank ?? 0) || y[1].to.size - x[1].to.size), spam = by.size - good.length, both = good.filter(([, x]) => x.to.size > 1), cut = [...totals.values()].some(n => n > ROWS), sum = l.length === 1 ? totals.get(l[0]) ?? by.size : by.size;
    return {
      verdict: good.length ? `${cut && l.length > 1 ? 'At least ' : ''}${short(sum)} sites started linking to ${l.length === 1 ? l[0] : 'these competitors'} in the last ${days} days. The strongest site is ${good[0][0]}.${both.length ? ` ${short(both.length)} linked to more than one of them.` : ''}` : `No site worth listing started linking to ${l.length === 1 ? l[0] : 'them'} in the last ${days} days.`,
      facts: [...l.map(d => ({ label: `New for ${d}`, value: totals.get(d) ?? null, kind: 'num' as const })), { label: 'Linked to more than one', value: both.length, kind: 'num' as const }, { label: 'News stories', value: names.length ? news.length : null, kind: 'num' as const }], charts: [],
      tables: [
        { id: 'links', label: 'New links', contacts: 'site', columns: [{ key: 'site', label: 'Site', kind: 'text' }, { key: 'to', label: 'Links to', kind: 'text' }, { key: 'n', label: 'Competitors', kind: 'num' }, { key: 'seen', label: 'First seen', kind: 'text' }, { key: 'links', label: 'Links', kind: 'num' }, { key: 'rank', label: 'Site rank', kind: 'num' }, { key: 'spam', label: 'Spam score', kind: 'num' }],
          rows: good.map(([h, x]): Cell[] => [h, [...x.to.keys()].join(', '), x.to.size, [...x.to.values()].map(v => v.seen).sort()[0], [...x.to.values()].reduce<number>((s, v) => s + (v.links ?? 0), 0), x.rank == null ? null : Math.round(x.rank / 10), x.spam]) },
        ...(names.length ? [{ id: 'news', label: 'In the news', facet: 'name', columns: [{ key: 'title', label: 'Story', kind: 'text' as const }, { key: 'name', label: 'About', kind: 'text' as const }, { key: 'from', label: 'Published by', kind: 'text' as const }, { key: 'at', label: 'Date', kind: 'text' as const }, { key: 'link', label: 'Link', kind: 'url' as const }], rows: news, empty: 'No story names them in this time.' }] : []),
      ],
      notes: notes('"First seen" is when DataForSEO found the link, which can be later than the day it was made.', [...totals].some(([, n]) => n > ROWS) && `At most ${ROWS} sites are fetched for each competitor, the strongest first.`, spam > 0 && `${short(spam)} sites with a spam score of ${SPAM} or more are left out.`, names.length > 0 && 'News results from Google News. A name shared with something else brings in stories about that too.', AUTHORITY_NOTE, ...problems, DASH_NOTE),
    };
  },
};
