/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { existsSync } from 'node:fs';
import { gscFreshness } from '../gscFreshness.js';
import { buildAiSearch, type AiPage } from '../gscSurfaces.js';
import { hasGscRows } from '../gscRows.js';
import { wholePct } from '../displayRules.js';
import { portfolioDbPath, PortfolioStore } from '../PortfolioStore.js';
import { targetForProperty } from '../portfolioTarget.js';
import { isOurSource } from '../serpFeatures.js';
import { getSiteProfile } from '../siteProfile.js';
import { hostFormForProperty, urlKey } from '../url-key.js';
import { coreWords, nearestSearch, ownSearches } from './aigaps.js';
import { notes, share, short, type View } from './base.js';
import { withSite } from './lists.js';
import { buildQueue } from './next.js';
import { DASH_NOTE, type Cell } from './types.js';

/** Which pages Google's AI answers show more, or less, than the month before. Free: Search Console and stored answers. */
const DAYS = 28;
/** Below this many views in both periods a change is noise. */
const ENOUGH = 100, MOVED = 0.2;
export type Move = 'Up' | 'Down' | 'About the same' | 'New' | 'Too few to say';
export function moveOf(p: Pick<AiPage, 'aiImpressions' | 'prevAiImpressions'>): Move | null {
  const now = p.aiImpressions, was = p.prevAiImpressions;
  if (was == null) return null;
  if (Math.max(now, was) < ENOUGH) return 'Too few to say';
  if (!was) return 'New';
  const c = wholePct((now - was) / was * 100) / 100;
  return c >= MOVED ? 'Up' : c <= -MOVED ? 'Down' : 'About the same';
}
const ENGINE: Record<string, string> = { chatgpt: 'ChatGPT', chat_gpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude', perplexity: 'Perplexity', google_ai_mode: 'Google AI Mode', 'google-ai-mode': 'Google AI Mode', ai_mode: 'Google AI Mode' };

interface Answer { prompt: string; engine: string; at: string; sources: { host: string | null; url: string | null; title: string }[]; unnamed: number }
function answers(dataDir: string): Answer[] {
  if (!existsSync(portfolioDbPath(dataDir))) return [];
  const s = new PortfolioStore(dataDir);
  try {
    return (s.db.prepare(`SELECT prompt, engine, answered_at at, citations_json c, unattributed u FROM ai_prompt_answer WHERE status = 'ok' ORDER BY answered_at`).all() as { prompt: string; engine: string; at: string; c: string; u: number }[])
      .map(r => ({ prompt: r.prompt, engine: ENGINE[r.engine] ?? r.engine, at: r.at, unnamed: r.u, sources: JSON.parse(r.c) as Answer['sources'] }));
  } finally { s.close(); }
}

export const aipages: View = {
  id: 'aipages', group: 'AI answers', label: 'AI winners and losers', question: "Which of my pages do Google's AI answers show more, or less?", free: true, live: true, needsSite: true, fields: [],
  title: a => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, ''),
  plan: () => [],
  run: async (a, ctx) => {
    const d = targetForProperty(a.siteUrl!), hostForm = hostFormForProperty(a.siteUrl!), key = (u: string): string => urlKey(u, { hostForm });
    const held = withSite(ctx.dataDir, a.siteUrl, adb => {
      const end = hasGscRows(adb.db) ? gscFreshness(adb.db).effectiveMax : null;
      return { ai: end ? buildAiSearch(adb.db, end, DAYS, 500) : null, brands: getSiteProfile(adb, a.siteUrl!).brandNames, searches: ownSearches(adb) };
    });
    if (!held?.ai) throw new Error("This site holds no figures on Google's AI answers yet. They arrive with a Search Console sync, which is free.");
    const { ai, brands } = held, everyAnswer = answers(ctx.dataDir), queue = await buildQueue(ctx.dataDir, a.siteUrl!, ctx.store, { say: ctx.say, score: ctx.score });
    // Tracked questions are shared by every site here: this site's are those near a search it is shown for.
    const said = everyAnswer.filter(x => nearestSearch(coreWords(x.prompt), held.searches)), others = new Set(everyAnswer.map(x => x.prompt)).size - new Set(said.map(x => x.prompt)).size;
    const todo = new Map<string, string>();
    for (const r of [...(queue?.rows ?? []), ...(queue?.small ?? [])]) if (r.page && !todo.has(key(r.page))) todo.set(key(r.page), r.what);
    const cited = new Map<string, number>();
    for (const x of said) for (const u of new Set(x.sources.filter(s => s.url && isOurSource(s, d, brands)).map(s => key(s.url!)))) cited.set(u, (cited.get(u) ?? 0) + 1);

    const pages = ai.pages.map(p => ({ p, move: moveOf(p), change: p.prevAiImpressions ? share(p.aiImpressions - p.prevAiImpressions, p.prevAiImpressions) : null }));
    const by = (m: Move): typeof pages => pages.filter(x => x.move === m), size = (x: (typeof pages)[number]): number => Math.abs(x.p.aiImpressions - (x.p.prevAiImpressions ?? 0));
    const up = by('Up').sort((x, y) => size(y) - size(x)), down = by('Down').sort((x, y) => size(y) - size(x));
    const all = ai.surfaces.ai_web, name = (u: string): string => { try { return new URL(u).pathname; } catch { return u; } };

    const groups = new Map<string, Answer[]>();
    for (const x of said) { const k = `${x.prompt}\n${x.engine}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(x); }
    const ours = (x: Answer): boolean | null => (x.sources.some(s => isOurSource(s, d, brands)) ? true : x.unnamed ? null : false);
    const hosts = new Map<string, { answers: number; prompts: Set<string> }>();
    for (const x of said) for (const h of new Set(x.sources.map(s => s.host).filter((h): h is string => !!h))) { const e = hosts.get(h) ?? { answers: 0, prompts: new Set<string>() }; e.answers++; e.prompts.add(x.prompt); hosts.set(h, e); }
    return {
      verdict: up.length || down.length ? `${short(up.length)} ${up.length === 1 ? 'page is' : 'pages are'} shown more in Google's AI answers than in the ${DAYS} days before, and ${short(down.length)} less.${down[0] ? ` The biggest loss is ${name(down[0].p.url)}.` : ''}` : null,
      facts: [
        { label: "Times shown in Google's AI answers", value: all.impressions, kind: 'num', note: all.prevImpressions == null ? undefined : `${short(all.prevImpressions)} in the ${DAYS} days before` },
        { label: 'Clicks from them', value: all.clicks, kind: 'num', note: all.prevClicks == null ? undefined : `${short(all.prevClicks)} in the ${DAYS} days before` },
        { label: 'Clicks for every 100 times shown', value: share(all.clicks, all.impressions), kind: 'num' },
        { label: 'Your stored AI answers that cite you', value: said.length ? `${said.filter(x => ours(x) === true).length} of ${said.length}` : null, kind: 'text' },
      ],
      charts: [{ label: "Times shown in Google's AI answers, by day", daily: true, points: ai.daily.map(x => ({ x: x.date, y: x.aiImpressions })) }],
      tables: [
        { id: 'pages', label: 'Pages', facet: 'move', about: `${DAYS} days to ${ai.to}, against the ${DAYS} before. Up or down means a change of a fifth or more on a page shown at least ${ENOUGH} times.`,
          columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'move', label: 'Change', kind: 'text' }, { key: 'shown', label: 'Times shown in AI answers', kind: 'num' }, { key: 'before', label: 'Times shown before', kind: 'num' }, { key: 'change', label: 'Change in times shown', kind: 'change' }, { key: 'clicks', label: 'Clicks from AI answers', kind: 'num' }, { key: 'rate', label: 'AI clicks for every 100 shown', kind: 'num' }, { key: 'web', label: 'All clicks from Google', kind: 'num' }, { key: 'cited', label: 'Stored answers that cite it', kind: 'num' }, { key: 'todo', label: 'What to do', kind: 'text' }],
          rows: [...pages].sort((x, y) => size(y) - size(x)).map(({ p, move, change }): Cell[] => [p.url, move, p.aiImpressions, p.prevAiImpressions, change, p.aiClicks, share(p.aiClicks, p.aiImpressions), p.webClicks, said.length ? cited.get(key(p.url)) ?? 0 : null, todo.get(key(p.url)) ?? null]), empty: "Google's AI answers showed none of your pages in this time." },
        { id: 'prompts', label: 'Questions you track', about: 'Each question is asked again on every run, because answers change. "4 of 10" says more than one yes or no.', columns: [{ key: 'prompt', label: 'Question', kind: 'text' }, { key: 'engine', label: 'Asked of', kind: 'text' }, { key: 'cited', label: 'Answers that cite you', kind: 'text' }, { key: 'unknown', label: 'Answers where we could not tell', kind: 'num' }, { key: 'last', label: 'Last asked', kind: 'text' }],
          rows: [...groups.values()].map((l): Cell[] => [l[0].prompt, l[0].engine, `${l.filter(x => ours(x) === true).length} of ${l.length}`, l.filter(x => ours(x) == null).length, l[l.length - 1].at.slice(0, 10)]), empty: 'None of the questions you track is about this site.' },
        { id: 'sources', label: 'Who AI answers cite', domains: true, about: 'Across every stored answer to the questions you track.', columns: [{ key: 'domain', label: 'Site', kind: 'domain' }, { key: 'answers', label: 'Answers that cite it', kind: 'num' }, { key: 'prompts', label: 'Questions', kind: 'num' }, { key: 'yours', label: 'Yours', kind: 'text' }],
          rows: [...hosts].sort((x, y) => y[1].answers - x[1].answers).map(([h, e]): Cell[] => [h, e.answers, e.prompts.size, isOurSource({ host: h }, d, brands) ? 'Yes' : 'No']), empty: 'No stored answers yet.' },
      ],
      notes: notes(
        'Search Console counts AI Overviews and AI Mode together, inside your normal web figures. It does not say which searches they were, or what share of answers show you.',
        'Search Console has a setting that keeps a site out of these answers. If a page is never shown, check that it is not switched on.',
        others > 0 && `${others} of the questions you track ${others === 1 ? 'is' : 'are'} left out: Google shows this site for nothing like ${others === 1 ? 'it' : 'them'}.`,
        ai.pages.length === 500 && 'Showing the 500 pages shown most.', all.prevImpressions == null && `There is no full ${DAYS} days before this to compare with yet.`, DASH_NOTE),
    };
  },
};
