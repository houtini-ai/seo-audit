import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { Backlinks } from '../../src/core/Backlinks.js';
import { DataForSeoClient } from '../../src/core/DataForSeoClient.js';
import { GscClient } from '../../src/core/GscClient.js';
import { FULL_DIMENSIONS, GscSync } from '../../src/core/GscSync.js';
import { JobManager } from '../../src/core/JobManager.js';
import { dbPathFor } from '../../src/core/paths.js';
import type { FetchOptions, GscApiRow } from '../../src/core/types.js';
import { UrlInspector } from '../../src/core/UrlInspector.js';
import { tmpDir } from './tmp.js';

const dir = tmpDir('collection'), S = 'sc-domain:shop.example', quiet = (): void => { /* not followed */ }, go = new AbortController().signal;
const day = (n: number): string => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const db = <T>(s: string, f: (d: AuditDatabase['db']) => T): T => { const d = new AuditDatabase(dbPathFor(dir, s)); try { return f(d.db); } finally { d.close(); } };
const days = (o: FetchOptions): string[] => { const out: string[] = []; for (let t = Date.parse(o.startDate); t <= Date.parse(o.endDate); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10)); return out; };
const row = (o: FetchOptions, date: string, page: string, clicks: number, query = 'red mug'): GscApiRow => ({ keys: o.dimensions!.map(k => ({ date, query, page, device: 'MOBILE', country: 'gbr' } as Record<string, string>)[k]), clicks, impressions: clicks * 10, ctr: 0.1, position: 3 });
const google = (f: (o: FetchOptions) => GscApiRow[]): GscClient => ({ fetchSearchAnalytics: async (_s: string, o: FetchOptions, _g: unknown, on?: (p: unknown) => void) => { const rows = f(o); if (rows.length) on?.({ rows, totalSoFar: rows.length, startRow: 0 }); return rows.length; } }) as unknown as GscClient;
const sync = (s: string, g: GscClient, o: Partial<FetchOptions> = {}): Promise<any> => new GscSync(g, dir, { surfaces: false }).run(s, { startDate: day(30), endDate: day(0), ...o }, quiet, go);
afterEach(() => { vi.useRealTimers(); });

it('Google is asked about a page once, at its most clicked address, so a redirecting twin never replaces its answer', async () => {
  await sync(S, google(o => days(o).flatMap(d => (o.dimensions!.includes('page') ? [row(o, d, 'http://shop.example/', 1), row(o, d, 'https://www.shop.example/', 50), row(o, d, 'https://www.shop.example/a', 5)] : [row(o, d, '', 56)]))));
  const asked: string[] = [], g = { inspectUrl: async (_: string, u: string) => { asked.push(u); return { indexStatusResult: u.startsWith('https') ? { verdict: 'PASS', coverageState: 'Submitted and indexed' } : { verdict: 'NEUTRAL', coverageState: 'Page with redirect' } }; } } as unknown as GscClient;
  await new UrlInspector(g, dir).run(S, { delayMs: 0 }, quiet, go);
  expect(asked).toEqual(['https://www.shop.example/', 'https://www.shop.example/a']);
  expect(db(S, d => d.prepare('SELECT verdict FROM url_inspection').pluck().all())).toEqual(['PASS', 'PASS']); expect(db(S, d => d.prepare('SELECT COUNT(*) FROM inspection_change').pluck().get())).toBe(0);
});
it('links to the http, https and www forms of a page add up, and a www property asks about the whole site', async () => {
  const targets: string[] = [], site = 'https://www.mugs.example/';
  const dfs = new DataForSeoClient('x', 'y', path.join(dir, 'dfs.db'), 20, { fetchImpl: (async (u: unknown, i: RequestInit) => {
    targets.push(JSON.parse(String(i.body))[0].target); const items = String(u).includes('domain_pages_summary') ? [{ url: 'http://mugs.example/', backlinks: 500, referring_domains: 80 }, { url: 'https://www.mugs.example/', backlinks: 40, referring_domains: 9 }] : [];
    return new Response(JSON.stringify({ status_code: 20000, cost: 0, tasks: [{ status_code: 20000, result: [{ backlinks: 540, referring_domains: 85, items }] }] }));
  }) as typeof fetch });
  db(site, d => d.exec(`INSERT INTO crawl_metadata (crawl_id, base_url, base_domain) VALUES ('c', 'x', 'x'); INSERT INTO pages (crawl_id, url, url_key, status_code) VALUES ('c', '${site}', '${site}', 200)`));
  await new Backlinks(dfs, dir).run(site, { profile: false }, quiet, go); dfs.close();
  expect(new Set(targets)).toEqual(new Set(['mugs.example'])); expect(db(site, d => d.prepare('SELECT backlinks b, referring_domains r FROM page_backlinks').all())).toEqual([{ b: 540, r: 80 }]);
});
describe('a Search Console sync', () => {
  it('stores country rows and the totals made from them together, or neither', async () => {
    const s = 'sc-domain:plates.example', g = google(o => (o.dimensions!.includes('query') && o.dimensions!.includes('page') ? days(o).map(d => row(o, d, 'https://plates.example/', 5)) : []));
    db(s, d => d.exec(`CREATE TRIGGER full BEFORE INSERT ON search_analytics BEGIN SELECT RAISE(ABORT, 'disk full'); END`));
    await expect(sync(s, g, { dimensions: FULL_DIMENSIONS })).rejects.toThrow('disk full'); db(s, d => d.exec('DROP TRIGGER full'));
    await sync(s, g, { dimensions: FULL_DIMENSIONS });
    const n = (t: string): unknown => db(s, d => d.prepare(`SELECT COUNT(DISTINCT date) FROM ${t}`).pluck().get()); expect(n('search_analytics_segments')).toBe(31); expect(n('search_analytics')).toBe(31);
  });
  it('says which days reached the most rows Google sends', async () => {
    const g = google(o => (o.dimensions!.includes('query') && o.dimensions!.includes('page') ? Array.from({ length: 50_000 }, (_, i) => row(o, day(5), 'https://bowls.example/', 1, `bowl ${i}`)).concat(row(o, day(6), 'https://bowls.example/', 1)) : []));
    const r = await sync('sc-domain:bowls.example', g); expect(r.daysAtGoogleLimit).toMatchObject({ searches: [day(5)] }); expect(r.daysAtGoogleLimit.pages).toBeUndefined();
  }, 60_000);
});
describe('the Search Console client', () => {
  const key = path.join(dir, 'key.json'); writeFileSync(key, JSON.stringify({ client_email: 'a@b.example', private_key: 'x' }));
  const client = (answers: unknown[]): { c: GscClient; asked: () => number } => { const c = new GscClient(key); let n = 0; (c as any).searchconsole = { searchanalytics: { query: async () => { const a = answers[Math.min(n++, answers.length - 1)]; if (a instanceof Error) throw a; return { data: { rows: a } }; } } }; return { c, asked: () => n }; };
  const quota = (m = 'Search Analytics load quota exceeded'): Error => Object.assign(new Error(m), { code: 429 }), range = { startDate: '2026-01-01', endDate: '2026-01-02', dimensions: ['date'] };
  it('waits minutes for Google\'s load limit and then goes on', async () => {
    vi.useFakeTimers(); const { c } = client([quota(), quota(), [{ keys: ['2026-01-01'], clicks: 1 }]]), waits: number[] = [];
    const p = c.fetchSearchAnalytics(S, range, go, undefined, ms => waits.push(ms)); await vi.advanceTimersByTimeAsync(200_000); expect(await p).toBe(1); expect(waits).toEqual([60_000, 120_000]);
  });
  it('but not for a spent daily allowance, and not once cancelled', async () => {
    const daily = client([quota('Quota exceeded: Queries per day')]); vi.useFakeTimers(); const p = daily.c.fetchSearchAnalytics(S, range, go).catch((e: Error) => e.message); await vi.advanceTimersByTimeAsync(10_000); expect(await p).toMatch(/per day/);
    vi.useRealTimers(); const stop = new AbortController(), q = client([quota()]); const w = q.c.fetchSearchAnalytics(S, range, stop.signal, undefined, () => stop.abort()); expect(await w).toBe(0); expect(q.asked()).toBe(1);
  });
  it('tries again after a connection that timed out', async () => {
    vi.useFakeTimers(); const { c, asked } = client([Object.assign(new Error('fetch failed'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }), []]); const p = c.fetchSearchAnalytics(S, range, go); await vi.advanceTimersByTimeAsync(5000); await p; expect(asked()).toBe(2);
  });
  it('names the key file it could not use, and why', async () => {
    const bad = path.join(dir, 'bad.json'), other = path.join(dir, 'other.json'); writeFileSync(bad, '{'); writeFileSync(other, '{"type":"authorized_user"}');
    await expect(new GscClient(path.join(dir, 'gone.json')).listProperties()).rejects.toThrow(/gone\.json could not be read: ENOENT/); await expect(new GscClient(bad).listProperties()).rejects.toThrow(/bad\.json could not be read: it is not valid JSON/); await expect(new GscClient(other).listProperties()).rejects.toThrow(/other\.json is not a service account key/);
  });
});
it('a job that has been silent for minutes still keeps a second one off its tables; after half an hour it does not', () => {
  const dbPath = path.join(dir, '_jobs.db'), a = new JobManager({ dbPath, heartbeatMs: 1e9 }), b = new JobManager({ dbPath }); a.submit('sync', {}, () => new Promise(() => { /* never ends */ }), { scope: 'x.db' });
  const silent = (min: number): void => { (a as any).db.prepare('UPDATE jobs SET heartbeat_at = ?').run(new Date(Date.now() - min * 60_000).toISOString()); };
  silent(5); expect(() => b.submit('crawl', {}, async () => 1, { scope: 'x.db' })).toThrow(/sync job is already running/); silent(31); expect(b.submit('crawl', {}, async () => 1, { scope: 'x.db' })).toBeTruthy(); a.close(); b.close();
});
