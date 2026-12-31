import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanEnv, removeCopy, ROOT } from '../shared/demo.mjs';

// What a paid tool does with a wrong request and with a budget. The vendor is a stand-in that writes down each purchase.
interface Reply { isError: boolean; text: string; data: any }
const SITE = 'sc-domain:tents.example', made: string[] = [];
async function place(cost: number): Promise<{ data: string; env: Record<string, string>; bought: () => number }> {
  const base = mkdtempSync(path.join(os.tmpdir(), 'sac-spend-')), data = path.join(base, 'data'), home = path.join(base, 'home'), book = path.join(base, 'book.txt'); made.push(base); mkdirSync(data); mkdirSync(home); writeFileSync(book, '');
  const { AuditDatabase } = await import(pathToFileURL(path.join(ROOT, 'dist/core/AuditDatabase.js')).href), { dbPathFor } = await import(pathToFileURL(path.join(ROOT, 'dist/core/paths.js')).href);
  const db = new AuditDatabase(dbPathFor(data, SITE)); db.upsertProperty(SITE, 'apex'); db.db.prepare("UPDATE property_meta SET last_synced_at = datetime('now')").run(); db.close();
  const clean = cleanEnv(data, home);
  return { data, bought: () => readFileSync(book, 'utf8').split('\n').filter(Boolean).length, env: { ...clean, DATAFORSEO_USERNAME: 'made-up', DATAFORSEO_PASSWORD: 'made-up', PURCHASES: book, VENDOR_COST: String(cost), NODE_OPTIONS: `${clean.NODE_OPTIONS} --import ${pathToFileURL(path.join(ROOT, 'tests/mcp/vendor.mjs')).href}` } as Record<string, string> };
}
async function connect(env: Record<string, string>): Promise<{ client: Client; call: (name: string, args?: Record<string, unknown>) => Promise<Reply>; ended: (id: string) => Promise<Reply> }> {
  const client = new Client({ name: 'tests', version: '1' }); await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'dist/index.js')], env, stderr: 'ignore' }));
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Reply> => { const r = await client.callTool({ name, arguments: args }); return { isError: r.isError === true, text: (r.content as { text?: string }[]).map(c => c.text ?? '').join('\n'), data: r.structuredContent }; };
  const ended = async (jobId: string): Promise<Reply> => { for (let i = 0; i < 100; i++) { const r = await call('check_sync_status', { jobId }); if (!/running|queued/.test(r.data.state)) return r; await new Promise(x => setTimeout(x, 100)); } throw new Error(`${jobId} never ended`); };
  return { client, call, ended };
}
afterAll(() => made.splice(0).forEach(removeCopy));

describe('a wrong request buys nothing, and says what is wrong', () => {
  let p: Awaited<ReturnType<typeof place>>, s: Awaited<ReturnType<typeof connect>>;
  beforeAll(async () => { p = await place(0.01); s = await connect(p.env); }); afterAll(async () => { await s?.client.close(); });
  const WRONG: [string, string, Record<string, unknown>, RegExp][] = [
    ['a misspelt input', 'ranked_keywords', { target: 'rival.example', confrim: false }, /ranked_keywords has no input called "confrim", so nothing was run\. It takes: confirm, overBudget, target, scope/],
    ['an input that does not exist', 'refresh_portfolio', { dryRun: true }, /has no input called "dryRun"/],
    ['a blank keyword', 'keyword_volume', { keywords: ['tents', ' '] }, /A blank entry at keywords\[1\]/], ['a blank site', 'ranked_keywords', { target: '' }, /A blank entry at target/],
    ['a blank property', 'pull_backlinks', { siteUrl: '' }, /is not a website property/],
    ['51 pages to look into', 'recon_targets', { siteUrl: SITE, urls: Array.from({ length: 51 }, (_, i) => `https://tents.example/${i}`) }, /Too many pages, so nothing was run: 50 at most/],
    ['201 pages to render', 'render_pages', { siteUrl: SITE, urls: Array(201).fill('https://tents.example/') }, /200 at most/],
    ['a choice a report does not offer', 'research', { action: 'run', report: 'ideas', input: { keyword: 'tents', limit: 500 } }, /can't take 500 for input\.limit\. Choose one of "100", "300", "1000"/],
    ['a longer list than a report takes', 'research', { action: 'run', report: 'audience', input: { topic: 'tents', searches: Array.from({ length: 51 }, (_, i) => `tent ${i}`) } }, /takes 50 at most for input\.searches, and got 51/],
    ['an unknown country', 'portfolio', { action: 'location', domain: 'tents.example', location: 'Atlantis' }, /Nothing was changed: location "Atlantis"/],
  ];
  for (const [what, name, args, says] of WRONG) it(`${what}: ${name}`, async () => { const r = await s.call(name, args); expect(r.isError, r.text).toBe(true); expect(r.text).toMatch(says); expect(p.bought()).toBe(0); });
  for (const name of ['serp_features', 'market_sizing', 'topic_gaps', 'draft_content', 'score_passages', 'find_duplicates', 'render_pages', 'resolve_entities']) it(`a mistyped property: ${name}`, async () => {
    for (const confirm of name === 'serp_features' || name === 'market_sizing' ? [undefined, false] : [undefined]) {
      const r = await s.call(name, { siteUrl: 'sc-domain:tnets.example', ...(name === 'market_sizing' ? { competitors: ['rival.example'] } : {}), ...(confirm === false ? { confirm } : {}) });
      expect(r.isError, r.text).toBe(true); expect(r.text).toMatch(/Nothing is stored for "sc-domain:tnets\.example"/);
    }
    expect(p.bought()).toBe(0); expect(readdirSync(p.data).filter(f => f.startsWith('tnets'))).toEqual([]);
  });
  it('an unknown check, in fix_finding', async () => expect(await s.call('fix_finding', { siteUrl: SITE, check: 'nope', url: 'https://tents.example/' })).toMatchObject({ isError: true, text: expect.stringMatching(/Unknown check: nope\. See list_checks/) }));
  it('the list of tools is still small enough, and says which can change something agreed', async () => {
    const { tools } = await s.client.listTools(); expect(Buffer.byteLength(JSON.stringify({ tools }))).toBeLessThan(80_000);
    const hint = (n: string): unknown => tools.find(t => t.name === n)?.annotations; expect(hint('schedule_portfolio_refresh')).toEqual({ destructiveHint: true }); expect(hint('data_location')).toEqual({ destructiveHint: true }); expect(hint('draft_content')).toEqual({ destructiveHint: false });
  });
});

describe('what is spent is told', () => {
  it('when a lookup fails part way', async () => {
    const p = await place(0.1), s = await connect(p.env), r = await s.call('market_sizing', { siteUrl: SITE, competitors: ['fails.example'] }); await s.client.close();
    expect(r.isError).toBe(true); expect(p.bought()).toBe(1); expect(r.text).toMatch(/Invalid Field: target\. \$0\.10 was spent before it stopped\./);
  });
  it('and the price of a job that has nothing to buy starts nothing', async () => {
    const p = await place(0.01), s = await connect(p.env), first = await s.call('track_ranks', { siteUrl: SITE }); await s.ended(first.data.jobId);
    const r = await s.call('track_ranks', { siteUrl: SITE, confirm: false }), jobs = await s.call('check_sync_status'); await s.client.close();
    expect(r.text).toMatch(/it is free\..*nothing was started/); expect(r.data.confirmed).toBe(false); expect(jobs.data.jobs).toHaveLength(1);
  });
});

describe('the monthly budget', () => {
  const FOUR = [SITE, 'sc-domain:two.example', 'sc-domain:three.example', 'sc-domain:four.example'];
  it('holds when four jobs are asked for in one breath', async () => {
    const p = await place(0.21); { const s = await connect(p.env); await s.call('schedule_portfolio_refresh', { budgetUsd: 0.25, confirm: true }); await s.client.close(); }
    const run = spawn(process.execPath, [path.join(ROOT, 'dist/index.js')], { env: p.env, stdio: ['pipe', 'pipe', 'ignore'] }); let out = ''; run.stdout.on('data', d => { out += d; });
    const send = (...m: object[]): void => { run.stdin.write(m.map(x => `${JSON.stringify({ jsonrpc: '2.0', ...x })}\n`).join('')); }, seen = async (n: number): Promise<any[]> => { for (let i = 0; i < 200; i++) { const got = out.split('\n').filter(Boolean).map(l => JSON.parse(l)); if (got.length >= n) return got; await new Promise(r => setTimeout(r, 50)); } throw new Error('no answer'); };
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } }); await seen(1); send({ method: 'notifications/initialized' });
    send(...FOUR.map((siteUrl, i) => ({ id: 10 + i, method: 'tools/call', params: { name: 'track_ranks', arguments: { siteUrl } } })));
    const replies = (await seen(5)).filter(m => m.id >= 10).map(m => m.result); await new Promise(r => setTimeout(r, 500)); run.stdin.end(); await new Promise(r => run.once('exit', r));
    expect(replies.filter(r => r.structuredContent.jobId)).toHaveLength(1); expect(replies.filter(r => r.structuredContent.overBudget)).toHaveLength(3); expect(p.bought()).toBe(1);
  });
  it('counts jobs that wait for a runner, and not one that was stopped', async () => {
    const p = await place(0.21), s = await connect({ ...p.env, SAC_JOB_RUNNER: 'external' }); await s.call('schedule_portfolio_refresh', { budgetUsd: 0.25, confirm: true });
    const first = await s.call('track_ranks', { siteUrl: SITE }); expect(first.data.status).toBe('queued'); expect((await s.call('track_ranks', { siteUrl: FOUR[1] })).data.overBudget).toBe(true);
    const stopped = await s.call('refresh_property', { siteUrl: SITE, cancel: true }); expect(stopped.data.stopping).toEqual([first.data.jobId]);
    expect((await s.call('track_ranks', { siteUrl: FOUR[1] })).data.status).toBe('queued'); expect((await s.call('refresh_property', { siteUrl: SITE, cancel: true })).text).toMatch(/Nothing is running/); await s.client.close();
  });
  it('covers every paid lookup, stays when the schedule goes, and is removed when asked', async () => {
    const p = await place(0.01), s = await connect(p.env), look = (k: string): Promise<Reply> => s.call('keyword_volume', { keywords: [k] });
    expect((await s.call('schedule_portfolio_refresh', { budgetUsd: 0.05 })).text).toMatch(/The cap covers every paid lookup/); await s.call('schedule_portfolio_refresh', { budgetUsd: 0.05, confirm: true });
    const off = await s.call('schedule_portfolio_refresh', { enabled: false, confirm: true }); expect(off.text).toMatch(/Your limit of \$0\.05 a month still applies to every paid lookup.*removeBudget:true/); expect((await look('tents')).data.overBudget).toBe(true);
    expect((await s.call('schedule_portfolio_refresh', { removeBudget: true, confirm: true })).isError).toBe(true);
    expect((await s.call('schedule_portfolio_refresh', { enabled: false, removeBudget: true, confirm: true })).text).toMatch(/No monthly limit is set/); expect((await look('tents')).text).toMatch(/This cost/);
    expect((await s.call('schedule_portfolio_refresh', { enabled: false, budgetUsd: 0.02, confirm: true })).data.budgetUsd).toBe(0.02); expect((await look('boots')).data.overBudget).toBe(true); await s.client.close();
  });
  it('does not stand in the way of an answer already held', async () => {
    const p = await place(0.01), s = await connect(p.env), ask = (): Promise<Reply> => s.call('portfolio', { action: 'suggest', domain: 'tents.example' }); await ask(); expect(p.bought()).toBe(1);
    await s.call('track_keywords', { action: 'add', keywords: ['tents'] }); await s.ended((await s.call('track_keywords', { action: 'check' })).data.jobId); const n = p.bought();
    await s.call('schedule_portfolio_refresh', { enabled: false, budgetUsd: 0, confirm: true }); expect((await ask()).text).toMatch(/from cache, \$0/);
    expect((await s.call('track_keywords', { action: 'check', confirm: false })).text).toMatch(/is free\. Nothing was started/); expect((await s.ended((await s.call('track_keywords', { action: 'check' })).data.jobId)).data.state).toBe('completed'); expect(p.bought()).toBe(n); await s.client.close();
  });
});

it('a market that did not work is not kept for later lookups', async () => {
  const p = await place(0.01), s = await connect(p.env), saved = async (): Promise<unknown> => { const { default: Database } = await import('better-sqlite3'); const db = new Database(path.join(p.data, 'tents.example.db'), { readonly: true }); try { return db.prepare('SELECT dfs_location_name FROM property_meta').pluck().get(); } finally { db.close(); } };
  expect((await s.ended((await s.call('track_ranks', { siteUrl: SITE, location: 'fails.example' })).data.jobId)).data.state).toBe('failed'); expect(await saved()).toBeNull();
  await s.ended((await s.call('track_ranks', { siteUrl: SITE, location: 'United Kingdom' })).data.jobId); expect(await saved()).toBe('United Kingdom'); await s.client.close();
});
it('the price of a link comparison names the Majestic units, and uses none', async () => {
  const p = await place(0.01), s = await connect({ ...p.env, MAJESTIC_API_KEY: 'k1234567' }), args = { siteUrl: SITE, competitors: ['rival.example'] }; await s.call('link_intersect', args);
  const r = await s.call('link_intersect', { ...args, confirm: false }); expect(r.data).toMatchObject({ confirmed: false, quote: { usd: 0, majesticUnits: 100 } }); expect(r.text).toMatch(/Nothing was run/); await s.client.close();
});

describe('Search Console', () => {
  it('a key file that is not there is named, before any job starts', async () => {
    const p = await place(0.01), s = await connect({ ...p.env, GOOGLE_APPLICATION_CREDENTIALS: path.join(p.data, 'no-key.json') });
    for (const [name, args] of [['list_properties', {}], ['sync_gsc', { siteUrl: SITE }], ['inspect_urls', { siteUrl: SITE }]] as const) expect(await s.call(name, args), name).toMatchObject({ isError: true, text: expect.stringMatching(/no-key\.json/) }); await s.client.close();
  });
  it('a date that is not one, or the wrong way round, is refused before a job starts', async () => {
    const p = await place(0.01), key = path.join(p.data, 'key.json'); writeFileSync(key, JSON.stringify({ type: 'service_account', client_email: 'reader@project.example', private_key: 'none' })); const s = await connect({ ...p.env, GOOGLE_APPLICATION_CREDENTIALS: key });
    for (const name of ['sync_gsc', 'refresh_property']) for (const [dates, says] of [[{ startDate: 'last year' }, /startDate "last year" is not a date\. Write it as YYYY-MM-DD/], [{ startDate: '2026-02-30' }, /is not a date/], [{ startDate: '2026-06-01', endDate: '2026-05-01' }, /is after endDate 2026-05-01/], [{ endDate: '2020-01-01' }, /90 days ago, as none was given\) is after/]] as const) expect(await s.call(name, { siteUrl: SITE, ...dates }), name).toMatchObject({ isError: true, text: expect.stringMatching(says) });
    expect((await s.call('check_sync_status')).data.jobs).toEqual([]); await s.client.close();
  });
});
