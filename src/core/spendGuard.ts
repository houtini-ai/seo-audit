/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { DFS_PRICES } from './portfolioPlan.js';

/**
 * Nothing is bought from DataForSEO without a yes. The rule is kept where the money goes out: the client
 * refuses a live call unless the work it belongs to runs inside `agreed`. A stored answer is always free.
 * So a tool that forgets to ask cannot spend: it fails, and says why.
 */
export interface Wanted { endpoint: string; usd: number }
interface Scope { agreed: boolean; wanted: Wanted[]; onSpend?: (cost: number, cached: boolean, guess?: boolean) => void }
const scope = new AsyncLocalStorage<Scope>();

export class NotAgreedError extends Error {
  constructor(public readonly endpoint: string) { super('This needs a paid DataForSEO lookup that nobody has agreed to, so it was not made. Nothing was spent.'); this.name = 'NotAgreedError'; }
}

/** Work the user has said yes to, with its jobs and everything they start. `onSpend` hears of each answer and what it cost. */
export const agreed = <T>(work: () => T, onSpend?: Scope['onSpend']): T => scope.run({ agreed: true, wanted: [], ...(onSpend ? { onSpend } : {}) }, work);

/** Do it from stored answers alone. If one is missing, what it would buy comes back instead, whatever the work made of the refusal. */
export async function fromStored<T>(work: () => Promise<T>): Promise<{ value: T; wanted: null } | { wanted: Wanted[] }> {
  const s: Scope = { agreed: false, wanted: [] };
  try { const value = await scope.run(s, work); return s.wanted.length ? { wanted: s.wanted } : { value, wanted: null }; } catch (e) { if (s.wanted.length) return { wanted: s.wanted }; throw e; }
}

/** The client asks this before each live call. */
export function mustBeAgreed(endpoint: string, body: unknown[]): void {
  const s = scope.getStore(); if (s?.agreed) return;
  s?.wanted.push({ endpoint, usd: priceOf(endpoint, body) }); throw new NotAgreedError(endpoint);
}
/** `guess`: the call was never answered, so the cost is our estimate. */
export const tellSpent = (cost: number, cached: boolean, guess = false): void => scope.getStore()?.onSpend?.(cost, cached, guess);

/** A paid call that was sent and not answered. The vendor finishes it, and charges for it, all the same. `usd`: the estimate, or null when there is none. */
export class UnansweredError extends Error {
  constructor(public readonly usd: number | null) {
    super(`DataForSEO did not answer in time. It may still charge ${usd == null ? 'for this' : `about $${usd.toFixed(4)} for this, so that is counted in this month's spending as an estimate`}, and asking again may be charged again.`); this.name = 'UnansweredError';
  }
}
export function unanswered(endpoint: string, body: unknown[]): UnansweredError {
  const p = priceOf(endpoint, body), usd = Number.isFinite(p) ? p : null;
  tellSpent(usd ?? 0, false, true); return new UnansweredError(usd);
}

/** The most one call should cost, from what the same calls have really been charged (up to 29 Dec 2026). NaN when it is not known, which the gate refuses. */
export function priceOf(endpoint: string, body: unknown[]): number {
  const b = (body[0] ?? {}) as Record<string, any>, rows = Number(b.limit) || 100, P = DFS_PRICES;
  const labs = (n: number): number => P.labsCompetitorsTask + n * P.labsCompetitorsRow, links = (n: number): number => 0.024 + n * 0.000036, pages = (n: unknown): number => Math.max(1, Math.ceil((Number(n) || 10) / 10));
  const at = endpoint.replace(/^\/v3\//, '');
  switch (at) {
    case 'keywords_data/google_ads/search_volume/live': return 0.09; // one price for up to 700 keywords
    case 'keywords_data/google_trends/explore/live': return 0.011;
    case 'serp/google/organic/live/advanced': return P.serpFirstPage + (pages(b.depth) - 1) * P.serpExtraPage + (b.resolve_poisoned_results === false ? 0 : P.serpResolvePoisoned) + (b.load_async_ai_overview ? 0.002 : 0) + (Number(b.people_also_ask_click_depth) || 0) * 0.00015;
    case 'serp/google/news/live/advanced': return 0.002 * pages(b.depth);
    case 'serp/youtube/organic/live/advanced': return 0.002 * Math.max(1, Math.ceil((Number(b.block_depth) || 20) / 20));
    case 'on_page/lighthouse/live/json': return 0.005;
    case 'dataforseo_labs/google/search_intent/live': return labs(b.keywords?.length ?? 1000);
    case 'dataforseo_labs/google/ranked_keywords/live': case 'dataforseo_labs/google/competitors_domain/live': case 'dataforseo_labs/google/relevant_pages/live': case 'dataforseo_labs/google/page_intersection/live': return labs(rows);
    case 'dataforseo_labs/google/historical_rank_overview/live': { const from = new Date(b.date_from ?? '2020-10-01'), now = new Date(); return 0.12 + 0.0012 * Math.max(1, (now.getUTCFullYear() - from.getUTCFullYear()) * 12 + now.getUTCMonth() - from.getUTCMonth() + 1); }
    case 'backlinks/summary/live': return links(1);
    case 'backlinks/domain_pages_summary/live': case 'backlinks/referring_domains/live': case 'backlinks/anchors/live': case 'backlinks/domain_intersection/live': return links(rows);
    case 'backlinks/history/live': return links(36);
    default: return NaN;
  }
}
