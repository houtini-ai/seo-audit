/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { expect, it, vi } from 'vitest';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { runJobKind, type JobDeps } from '../../src/core/jobKinds.js';
import { dbPathFor } from '../../src/core/paths.js';
import { tmpDir } from './tmp.js';

vi.mock('../../src/core/reranker.js', () => ({ maxPassageScore: async (_q: string, p: string[]) => ({ max: p[0].includes('weak') ? 1 : 7 }), scorePassages: async () => [] }));
const site = 'sc-domain:tents.example', page = (n: string): string => `https://tents.example/${n}`;
function shop(): string {
  const dir = tmpDir('passages'), a = new AuditDatabase(dbPathFor(dir, site)); a.upsertProperty(site, 'apex');
  const day = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);
  a.db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, started_at, status) VALUES ('c', ?, 'tents.example', datetime('now'), 'completed')").run(page(''));
  for (const [n, text] of [['good', 'A clear answer about tents and how to pitch them.'], ['weak', 'weak words that never say how a tent is pitched.']]) {
    a.db.prepare('INSERT INTO pages (crawl_id, url, url_key, status_code, indexable, body_chunks) VALUES (?, ?, ?, 200, 1, ?)').run('c', page(n), page(n), JSON.stringify([{ heading: 'Pitching', text }]));
    a.db.prepare("INSERT INTO search_analytics (date, query, page, page_key, device, country, search_type, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, '', '', 'web', 1, 100, 0.01, 5)").run(day, `${n} tent`, page(n), page(n));
  }
  a.close(); return dir;
}
const run = (dir: string, more = {}, signal = new AbortController().signal, seen: object[] = []): Promise<any> => runJobKind('passages', { siteUrl: site, ...more }, { dataDir: () => dir } as unknown as JobDeps, p => { seen.push(p); }, signal);

it('scoring passages is a job: it says how far it is, and its result reads as text', async () => {
  const seen: object[] = [], r = await run(shop(), {}, undefined, seen); expect(seen.at(-1)).toMatchObject({ total: 2 }); expect(r).toMatchObject({ siteUrl: site, scored: 2, flagged: 1 }); expect(r.summary).toMatch(/Scored 2 ranking pages; 1 below/); expect(r.summary).toMatch(/weak\s+\/weak · "weak tent"/);
});
it('it can be stopped, and reports only the pages asked about', async () => {
  const stop = new AbortController(); stop.abort(); expect((await run(shop(), {}, stop.signal)).scored).toBe(0);
  const r = await run(shop(), { urls: ['http://www.tents.example/good/'] }); expect(r.pages.map((p: { url: string }) => p.url)).toEqual([page('good')]); expect(r.scored).toBe(2);
});
it('nothing to score is said, not shown as a clean site', async () => { const dir = shop(); expect((await run(dir, { minImpressions: 5000 })).summary).toMatch(/No page could be scored/); await expect(run(tmpDir('none'))).rejects.toThrow(/Nothing is stored/); });
