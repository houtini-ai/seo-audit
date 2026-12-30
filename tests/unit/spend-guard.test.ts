/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DataForSeoClient } from '../../src/core/DataForSeoClient.js';
import { askFirst, readBudget } from '../../src/core/paidGate.js';
import { agreed, fromStored, NotAgreedError, priceOf } from '../../src/core/spendGuard.js';
import { tmpDir } from './tmp.js';

const dir = tmpDir('guard'); let calls = 0, n = 0;
const open = (): DataForSeoClient => new DataForSeoClient('u', 'p', path.join(dir, `${++n}.db`), 20, { guard: true, fetchImpl: (async () => { calls++; return new Response(JSON.stringify({ status_code: 20000, cost: 0.09, tasks: [{ status_code: 20000, result: [{}] }] })); }) as typeof fetch });

describe('the client', () => {
  it('buys nothing outside a yes, and gives back what it holds', async () => {
    const c = open(); calls = 0;
    await expect(c.searchVolume(['a'])).rejects.toThrow(NotAgreedError); expect(calls).toBe(0);
    const spent: number[] = []; await agreed(() => c.searchVolume(['a']), cost => spent.push(cost)); expect(calls).toBe(1); expect(spent).toEqual([0.09]);
    expect((await c.searchVolume(['a'])).cached).toBe(true); expect(calls).toBe(1);
  });
  it('is not fooled by work that hides the refusal', async () => {
    const c = open(); calls = 0; const r = await fromStored(async () => { try { await c.searchVolume(['b']); } catch { /* swallowed */ } return 'all fine'; });
    expect(r.wanted).toEqual([{ endpoint: '/v3/keywords_data/google_ads/search_volume/live', usd: 0.09 }]); expect(calls).toBe(0);
  });
  it('keeps one yes to its own work', async () => {
    const c = open(); calls = 0; const [yes, no] = await Promise.allSettled([agreed(() => c.searchVolume(['c'])), c.searchVolume(['d'])]); expect(yes.status).toBe('fulfilled'); expect(no.status).toBe('rejected'); expect(calls).toBe(1);
  });
});
describe('a price', () => {
  // The dearest real charge seen for each, up to 29 December 2026.
  it('is never under what the same call has cost', () => {
    const seen: [string, Record<string, unknown>, number][] = [
      ['keywords_data/google_ads/search_volume/live', { keywords: ['a'] }, 0.09], ['dataforseo_labs/google/ranked_keywords/live', { limit: 1000 }, 0.132], ['dataforseo_labs/google/search_intent/live', { keywords: Array(19).fill('k') }, 0.01428],
      ['serp/google/organic/live/advanced', { depth: 20, load_async_ai_overview: true, resolve_poisoned_results: true }, 0.0075], ['dataforseo_labs/google/historical_rank_overview/live', { date_from: '2020-10-01' }, 0.21], ['serp/youtube/organic/live/advanced', { block_depth: 20 }, 0.002],
      ['dataforseo_labs/google/competitors_domain/live', { limit: 25 }, 0.015], ['dataforseo_labs/google/relevant_pages/live', { limit: 100 }, 0.024], ['keywords_data/google_trends/explore/live', {}, 0.011], ['backlinks/summary/live', {}, 0.024036], ['backlinks/domain_pages_summary/live', { limit: 1000 }, 0.033756],
      ['backlinks/referring_domains/live', { limit: 1000 }, 0.049776], ['backlinks/anchors/live', { limit: 500 }, 0.042], ['backlinks/history/live', {}, 0.024468], ['serp/google/news/live/advanced', { depth: 10 }, 0.002], ['on_page/lighthouse/live/json', {}, 0.005],
    ];
    for (const [at, body, cost] of seen) { const p = priceOf(`/v3/${at}`, [body]); expect(p, at).toBeGreaterThanOrEqual(cost - 1e-9); expect(p, at).toBeLessThan(cost * 2); }
  });
  it('that is not known stops the lookup', async () => {
    const c = open(), t = askFirst({ dataDir: () => dir, tool: 't', what: () => 'It' }, async () => { await c.call('/v3/something/new/live', [{}]); return { content: [] }; }); calls = 0;
    await expect(t({ confirm: true })).rejects.toThrow(/No price could be worked out/); expect(calls).toBe(0);
  });
});
it('a purchase in the chat says its cost and counts towards the month', async () => {
  const c = open(), t = askFirst({ dataDir: () => dir, tool: 't', what: () => 'It' }, async () => { await c.searchVolume(['z']); return { content: [{ type: 'text' as const, text: 'done' }] }; });
  expect((await t({ confirm: false })).structuredContent.confirmed).toBe(false); expect(readBudget(dir).spent).toBe(0); expect((await t({})).content.map((x: { text: string }) => x.text)).toEqual(['done', 'This cost $0.0900.']); expect(readBudget(dir).spent).toBeCloseTo(0.09);
});
