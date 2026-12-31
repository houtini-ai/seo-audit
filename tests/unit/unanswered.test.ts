/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataForSeoClient } from '../../src/core/DataForSeoClient.js';
import { runKeywordCheck, addTrackedKeywords } from '../../src/core/keywordTracking.js';
import { addPrompts, runPanel } from '../../src/core/aiPromptPanel.js';
import { runSuggest } from '../../src/core/competitorSuggest.js';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { askFirst, readBudget } from '../../src/core/paidGate.js';
import { dbPathFor } from '../../src/core/paths.js';
import { PortfolioStore } from '../../src/core/PortfolioStore.js';
import { tmpDir } from './tmp.js';

// A vendor that takes the request and never replies: it does the work, and charges for it, all the same.
const never = ((_u: string, init: RequestInit) => new Promise((_yes, no) => { init.signal!.addEventListener('abort', () => no(init.signal!.reason)); })) as unknown as typeof fetch;
const half = ((_u: string, init: RequestInit) => Promise.resolve({ ok: true, status: 200, json: () => new Promise((_yes, no) => { init.signal!.addEventListener('abort', () => no(init.signal!.reason)); }) })) as unknown as typeof fetch;
const client = (dir: string, fetchImpl = never): DataForSeoClient => { vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => { const c = new AbortController(); setTimeout(() => c.abort(new DOMException('timeout', 'TimeoutError')), 20); return c.signal; }); return new DataForSeoClient('u', 'p', path.join(dir, 'c.db'), 20, { guard: true, fetchImpl }); };
const last = (dir: string): any => { const s = new PortfolioStore(dir); try { return s.db.prepare('SELECT * FROM portfolio_run ORDER BY id DESC LIMIT 1').get(); } finally { s.close(); } };
afterEach(() => { vi.restoreAllMocks(); });

describe('a paid lookup that is not answered in time', () => {
  for (const [when, fetchImpl] of [['before the reply', never], ['half way through it', half]] as const) it(`${when}: counts at its estimate, and the user is told it may be charged`, async () => {
    const dir = tmpDir('unanswered'), c = client(dir, fetchImpl), t = askFirst({ dataDir: () => dir, tool: 't', what: () => 'It' }, async () => { await c.searchVolume(['tents']); return { content: [] }; });
    const e: Error = await t({}).catch((x: Error) => x); expect(e.message).toBe("DataForSEO did not answer in time. It may still charge about $0.0900 for this, so that is counted in this month's spending as an estimate, and asking again may be charged again.");
    expect(readBudget(dir).spent).toBeCloseTo(0.09); expect(last(dir).note).toMatch(/about \$0\.0900 of this is an estimate/);
  });
  it('a real charge before it is told apart from the estimate', async () => {
    const dir = tmpDir('unanswered2'), c = client(dir, ((u: string, i: RequestInit) => (String(i.body).includes('first') ? Promise.resolve(Response.json({ status_code: 20000, cost: 0.2, tasks: [{ status_code: 20000, result: [{}] }] })) : never(u, i))) as typeof fetch);
    const t = askFirst({ dataDir: () => dir, tool: 't', what: () => 'It' }, async () => { await c.searchVolume(['first']); await c.searchVolume(['second']); return { content: [] }; });
    await expect(t({})).rejects.toThrow(/about \$0\.0900.*again\. \$0\.20 was spent before it stopped\.$/); expect(readBudget(dir).spent).toBeCloseTo(0.29);
  });
  it('in a keyword check, an AI panel run and a competitor search', async () => {
    const dir = tmpDir('unanswered3'), c = client(dir), stop = new AbortController().signal, { agreed } = await import('../../src/core/spendGuard.js'), site = 'sc-domain:tents.example';
    const db = new AuditDatabase(dbPathFor(dir, site)); db.upsertProperty(site, 'apex'); db.db.prepare("UPDATE property_meta SET last_synced_at = datetime('now')").run(); db.close();
    const s = new PortfolioStore(dir); addTrackedKeywords(s, ['tents'], 2840, 'en'); addPrompts(s, ['Which tent is best?'], 2840, 'en'); s.close();
    await expect(agreed(() => runKeywordCheck(dir, c, {}, () => {}, stop))).rejects.toThrow(/did not answer/); expect(last(dir).spent_usd).toBeGreaterThan(0.01); expect(last(dir).note).toMatch(/is an estimate/);
    await expect(agreed(() => runPanel(dir, c, { engines: ['chatgpt'] }, () => {}, stop))).rejects.toThrow(/did not answer/); expect(last(dir).spent_usd).toBeGreaterThan(0.01); expect(last(dir).note).toMatch(/is an estimate/);
    await expect(agreed(() => runSuggest(dir, c, 'tents.example'))).rejects.toThrow(/did not answer/); expect(last(dir)).toMatchObject({ tier: 'suggest', status: 'failed' }); expect(last(dir).spent_usd).toBeGreaterThan(0.01);
  });
});
