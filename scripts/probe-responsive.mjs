// The dashboard keeps answering while a report runs, however big the site. One report once held the server for a
// minute on a real site. Here: a large made-up site, a report that takes a while, and the server's own clock.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { DataForSeoClient } from '../dist/core/DataForSeoClient.js';
import { ensureSurfaceSchema } from '../dist/core/gscSurfaces.js';
import { gscFreshness } from '../dist/core/gscFreshness.js';
import { PortfolioStore } from '../dist/core/PortfolioStore.js';
import { dbPathFor } from '../dist/core/paths.js';
import { researchHandlers } from '../dist/core/research/service.js';
import { fakeDataForSeo } from './fixtures/research/fake-dataforseo.mjs';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 600)}`); } };
const dir = mkdtempSync(path.join(os.tmpdir(), 'responsive-')), siteUrl = 'sc-domain:big.test', file = dbPathFor(dir, siteUrl);
const MOST = 250; // ms the server may be busy at once

// 70 days of 5,000 searches each, across 400 pages.
{
  const a = new AuditDatabase(file);
  a.db.prepare(`INSERT INTO property_meta (site_url) VALUES (?)`).run(siteUrl);
  a.db.exec('BEGIN');
  a.db.exec(`WITH RECURSIVE d(n) AS (SELECT 3 UNION ALL SELECT n + 1 FROM d WHERE n < 72), q(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM q WHERE n < 4999)
    INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, position)
    SELECT date('now', '-' || d.n || ' days'), 'made up search ' || q.n, 'https://big.test/p' || (q.n % 400), 'https://big.test/p' || (q.n % 400), (q.n + d.n) % 3, 20 + q.n % 50, 3 + q.n % 20 FROM d, q`);
  ensureSurfaceSchema(a.db);
  a.db.exec(`WITH RECURSIVE d(n) AS (SELECT 3 UNION ALL SELECT n + 1 FROM d WHERE n < 72), q(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM q WHERE n < 399)
    INSERT INTO gsc_surface_totals (surface, date, page, page_key, clicks, impressions) SELECT 'ai_web', date('now', '-' || d.n || ' days'), 'https://big.test/p' || q.n, 'https://big.test/p' || q.n, 1, 40 FROM d, q`);
  a.db.prepare(`INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status, started_at) VALUES ('c1', 'https://big.test/', 'big.test', 'completed', datetime('now'))`).run();
  const page = a.db.prepare(`INSERT INTO pages (crawl_id, url, url_key, status_code, content_type, title, h1, indexable, is_internal, json_ld) VALUES ('c1', @u, @u, 200, 'text/html', @t, @t, 1, 1, @j)`);
  for (let i = 0; i < 400; i++) page.run({ u: `https://big.test/p${i}`, t: `Made up page ${i}`, j: JSON.stringify([{ '@type': 'Article', headline: `Made up page ${i}`, dateModified: '2024-01-01', author: { '@type': 'Person', name: `Writer ${i % 7}` } }]) });
  a.db.exec('COMMIT'); a.close();
}
// The gap between two ticks of a clock that should tick every 5 ms. (Node's own event-loop monitor leaves out the first gap after a reset.)
let last = performance.now(), busy = 0; setInterval(() => { const now = performance.now(); busy = Math.max(busy, now - last - 5); last = now; }, 5);
const timed = async (h, view, input) => {
  const q = await h.research_quote({ view, input, fresh: true }); last = performance.now(); busy = 0;
  const t = performance.now(), { runId } = await h.research_run({ quoteId: q.quoteId }); let s;
  do { await new Promise(r => setTimeout(r, 10)); s = await h.research_progress({ runId }); } while (s.state === 'running' && performance.now() - t < 60000);
  return { s, q, ms: Math.round(performance.now() - t), busy: Math.round(busy) };
};
const vendor = fakeDataForSeo(), dfs = new DataForSeoClient('u', 'p', path.join(dir, 'dataforseo-cache.db'), 20, { fetchImpl: vendor.fetchImpl });
const real = researchHandlers({ dataDir: () => dir, dfs: () => dfs });

// 1. The same report on this thread holds it: the measure sees a freeze when there is one.
const held = await timed(researchHandlers({ dataDir: () => dir, score: async (_q, p) => p.map(() => 0) }), 'next', { siteUrl });
ok(`on the server's own thread this report holds it for ${held.busy} ms, so the measure works`, held.s.state === 'done' && held.busy > MOST, held);
// 2. As it really runs.
for (const view of ['next', 'traffic', 'authors', 'sections', 'aipages']) {
  const r = await timed(real, view, { siteUrl });
  ok(`${view}: ${r.ms} ms of work, the server never busy for more than ${r.busy} ms`, r.s.state === 'done' && r.busy <= MOST, r);
}
const both = await Promise.all([timed(real, 'next', { siteUrl }), timed(real, 'sections', { siteUrl })]);
ok('two at once both finish, with their own answers', both.every(r => r.s.state === 'done') && both[0].s.resultId !== both[1].s.resultId, both);
ok('a report that can\'t be made says why, as before', /not been crawled|crawl|no /i.test((await timed(real, 'jobs', { siteUrl })).s.error ?? ''));
// 3. A paid lookup asked for on the other thread is made and recorded on this one.
{
  const r = await timed(real, 'ideas', { keyword: 'running shoes', limit: '100' }), p = new PortfolioStore(dir), row = p.db.prepare(`SELECT * FROM portfolio_run WHERE tier = 'research'`).all(); p.close();
  ok('a paid report runs, and its cost is in the spend record', r.s.state === 'done' && vendor.calls.length > 0 && row.length === 1 && Math.abs(row[0].spent_usd - r.s.spentUsd) < 1e-9 && r.s.spentUsd > 0 && r.s.spentUsd <= r.q.usd, { r, row, calls: vendor.calls.length });
}
// 4. The last full day is worked out once, and again as soon as the data changes.
{
  const a = new AuditDatabase(file), first = gscFreshness(a.db).effectiveMax, t = performance.now();
  for (let i = 0; i < 200; i++) gscFreshness(a.db);
  const ms = performance.now() - t; ok(`asking 200 times more takes ${Math.round(ms)} ms`, ms < 200);
  const drop = (db, d) => db.prepare('DELETE FROM search_analytics WHERE date = ?').run(d);
  drop(a.db, first); const second = gscFreshness(a.db).effectiveMax;
  ok('a change made here is seen', second < first, [first, second]);
  const other = new Database(file); drop(other, second); other.close();
  ok('a change made by another program is seen', gscFreshness(a.db).effectiveMax < second);
  a.close();
}
console.log(`\n${pass} passed, ${fail} failed`);
try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* a handle is still closing: the system clears its temporary files */ }
process.exit(fail ? 1 : 0);
