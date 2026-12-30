import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { demoCopy, removeCopy, ROOT, SITE } from '../shared/demo.mjs';

// DataForSEO connected, with a stand-in that counts what is bought. Asking runs it, asking the price buys nothing, and nothing free buys.
let client: Client, copy: ReturnType<typeof demoCopy>, book: string, names: { name: string; description?: string }[];
const call = async (name: string, args: Record<string, unknown>): Promise<{ text: string; data: any; isError: boolean }> => { const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 60_000 }); return { text: (r.content as { text?: string }[]).map(c => c.text ?? '').join('\n'), data: r.structuredContent, isError: r.isError === true }; };
const bought = (): string[] => (existsSync(book) ? readFileSync(book, 'utf8').split('\n').filter(Boolean) : []);
const finished = async (jobId: string): Promise<any> => { for (let i = 0; i < 150; i++) { const r = await call('check_sync_status', { jobId }); const state = r.data?.state ?? r.data?.status; if (!/running|queued/.test(String(state))) return r; await new Promise(x => setTimeout(x, 200)); } throw new Error(`${jobId} never ended`); };
beforeAll(async () => {
  copy = demoCopy('ask'); book = path.join(copy.base, 'purchases.txt'); writeFileSync(book, '');
  const env = { ...copy.env, DATAFORSEO_USERNAME: 'made-up', DATAFORSEO_PASSWORD: 'made-up', PURCHASES: book, NODE_OPTIONS: `${copy.env.NODE_OPTIONS} --import ${pathToFileURL(path.join(ROOT, 'tests/mcp/vendor.mjs')).href}` } as Record<string, string>;
  client = new Client({ name: 'tests', version: '1' }); await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'dist/index.js')], env, stderr: 'ignore' }));
  names = (await client.listTools()).tools;
});
afterAll(async () => { await client?.close(); if (copy) removeCopy(copy.base); });

const S = { siteUrl: SITE }, page = 'https://larchmere.example/guides/best-waterproof-jackets';
/** Each tool that buys, a fair question for it, and how many lookups it makes (for a job, at least). */
const PAID: Record<string, [Record<string, unknown>, number, 'job'?]> = {
  keyword_volume: [{ keywords: ['tents', 'boots'] }, 1], related_terms: [{ keyword: 'tents' }, 1], youtube_discovery: [{ keyword: 'tents' }, 1], topic_trend: [{ keywords: ['tents'] }, 1],
  news_discovery: [{ keyword: 'tents', source: 'dataforseo' }, 1], search_intent: [{ keywords: ['tents'], ...S }, 1], page_lighthouse: [{ url: page }, 1], competitors_domain: [{ target: 'larchmere.example', limit: 30 }, 1],
  page_intersection: [{ competitorUrls: ['https://rival.example/a'] }, 1], domain_visibility: [{ target: 'larchmere.example' }, 1], top_pages: [{ target: 'larchmere.example' }, 1], ranked_keywords: [{ target: 'larchmere.example' }, 1],
  serp_features: [S, 1], market_sizing: [{ ...S, competitors: ['a.example', 'b.example'], limitPerDomain: 200 }, 3], topic_gaps: [S, 2], link_intersect: [{ ...S, competitors: ['rival.example'] }, 1],
  recon_targets: [{ ...S, limit: 2 }, 1, 'job'], pull_backlinks: [{ ...S, statusLimit: 0 }, 5, 'job'], track_ranks: [S, 1, 'job'],
};
/** Marked as paid, with a price of their own, tested in the probes. */
const OWN_QUOTE = ['portfolio', 'refresh_portfolio', 'track_keywords', 'ai_prompt_panel', 'research'];

describe('a paid tool in the chat', () => {
  it('has a line here: a new one cannot arrive untested', () => { expect(names.filter(t => /^\[Paid/.test(t.description ?? '')).map(t => t.name).filter(n => !(n in PAID) && !OWN_QUOTE.includes(n))).toEqual([]); });
  for (const [name, [args, calls, job]] of Object.entries(PAID)) it(`${name}: the price when asked for, then the answer and its cost, then free`, async () => {
    const before = bought().length, q = await call(name, { ...args, confirm: false });
    expect(q.isError, q.text).toBe(false); expect(bought().length, 'bought when only the price was asked for').toBe(before);
    expect(q.data.confirmed).toBe(false); expect(q.data.quote.usd).toBeGreaterThan(0); expect(q.data.quote.usd).toBeLessThan(0.6); expect(q.text).toMatch(/costs up to \$\d/); expect(q.text).toMatch(/nothing has been spent/);
    const r = await call(name, args); expect(r.isError, r.text).toBe(false); if (job) expect((await finished(r.data.jobId)).text, 'a finished job says what it cost').toMatch(/\$0\.\d/);
    if (!job) { expect(r.text).toMatch(/This cost \$\d/); expect(r.data.spentUsd).toBeGreaterThan(0); }
    const made = bought().length - before; if (job) expect(made).toBeGreaterThanOrEqual(calls); else expect(made).toBe(calls);
    const again = await call(name, args); expect(again.data?.confirmed, 'a stored answer is free').not.toBe(false); if (!job) expect(again.text).not.toMatch(/This cost/); if (job) await finished(again.data.jobId);
    expect(bought().length, 'bought twice').toBe(before + made);
  });
});
describe('what used to spend without being asked', () => {
  it('an audit is free, and ranking history is bought only when named', async () => {
    const off = { ...S, gsc: false, crawl: false, inspect: false, crux: false, location: 'United Kingdom' }, before = bought().length;
    expect((await call('refresh_property', off)).data.status).toBe('noop');
    expect(bought().length).toBe(before); const q = await call('refresh_property', { ...off, ranks: true, confirm: false }); expect(q.data.confirmed).toBe(false); expect(q.text).toMatch(/The audit is free\. The ranking history asked for with it costs up to \$0\.2/); expect(bought().length).toBe(before);
    const r = await call('refresh_property', { ...off, ranks: true }); expect((await finished(r.data.jobId)).text).toMatch(/This cost \$/); expect(bought().length).toBe(before + 1);
  });
  it('a schedule is never set up without a yes', async () => { const r = await call('schedule_portfolio_refresh', { budgetUsd: 5 }); expect(r.text).toMatch(/Nothing saved/); });
  it('news comes from the free source unless the paid one is named', async () => { const before = bought().length, r = await call('news_discovery', { keyword: 'boots' }); expect(r.data.confirmed).toBeUndefined(); expect(bought().length).toBe(before); });
});
