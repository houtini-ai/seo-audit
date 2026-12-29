import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { demoCopy, removeCopy, ROOT, SITE } from '../shared/demo.mjs';

interface Reply { isError?: boolean; text: string; data: any }
type Tool = Awaited<ReturnType<Client['listTools']>>['tools'][number];
const S = { siteUrl: SITE }, TYPO = 'sc-domain:larchmer.example';
let client: Client, tools: Tool[], copy: ReturnType<typeof demoCopy>, noise = '';
const call = async (name: string, args: Record<string, unknown> = {}): Promise<Reply> => { const r = await client.callTool({ name, arguments: args }); return { isError: r.isError as boolean | undefined, text: (r.content as { text?: string }[]).map(c => c.text ?? '').join('\n'), data: r.structuredContent }; };
beforeAll(async () => {
  copy = demoCopy('mcp');
  const t = new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'dist/index.js')], env: copy.env as Record<string, string>, stderr: 'pipe' }); t.stderr?.on('data', d => { noise += d; });
  client = new Client({ name: 'tests', version: '1' }); client.onerror = e => { noise += `PROTOCOL ${e.message}`; };
  await client.connect(t); tools = (await client.listTools()).tools;
});
afterAll(async () => { await client?.close(); if (copy) removeCopy(copy.base); });

describe('the list of tools', () => {
  it('is all there, described, and small enough for the apps that read it', () => {
    expect(tools.length).toBeGreaterThanOrEqual(60); expect(new Set(tools.map(t => t.name)).size).toBe(tools.length); expect(Buffer.byteLength(JSON.stringify({ tools }))).toBeLessThan(80_000);
    for (const t of tools) { expect(t.description?.length, t.name).toBeGreaterThan(20); expect(t.inputSchema.type, t.name).toBe('object'); expect(t.annotations?.readOnlyHint === true || typeof t.annotations?.destructiveHint === 'boolean', t.name).toBe(true); }
  });
});

// Every tool marked free and read only, with what a good answer holds. One without a line here fails the test below.
const GOOD: Record<string, [Record<string, unknown>, (r: Reply) => void]> = {
  seo_audit_help: [{}, r => expect(r.text).toMatch(/Search Console: off/)],
  composition_cookbook: [{}, r => expect(r.text).toMatch(/url_key/)],
  list_checks: [{}, r => expect(r.data.checks.length).toBeGreaterThanOrEqual(196)],
  research: [{ action: 'run', report: 'sections', ...S }, r => { expect(r.text).toContain('This was free'); expect(r.data.id).toBeGreaterThan(0); }],
  list_templates: [S, r => { expect(r.data.count).toBeGreaterThan(3); expect(JSON.stringify(r.data.templates)).toContain('/products/'); }],
  query_audit: [{ ...S, check: 'duplicate-title' }, r => { expect(r.data.total).toBeGreaterThan(0); expect(r.data.findings.length).toBeGreaterThan(0); }],
  query_data: [{ ...S, table: 'pages', mode: 'rows', limit: 3 }, r => { expect(r.data.rows).toHaveLength(3); expect(r.data.rowsTotal).toBeGreaterThan(250); }],
  detect_changes: [S, r => { expect(r.data.summary).toBeTruthy(); expect(r.text).toMatch(/URLs changed/); }],
  fix_finding: [{ ...S, check: 'redirect-chain', url: 'https://larchmere.example/' }, r => expect(r.text.length).toBeGreaterThan(20)],
  normalize_url: [{ ...S, url: 'http://www.larchmere.example/a/?utm_source=x#y' }, r => expect(r.data.key).toBe('https://larchmere.example/a')],
  check_sync_status: [{}, r => expect(r.data.jobs).toEqual([])],
  check_crawl_status: [{}, r => expect(r.data.jobs).toEqual([])],
  triage_404s: [{ ...S, verify: false }, r => { expect(r.data.rows.length).toBeGreaterThan(3); expect(r.text).toMatch(/redirect/); }],
  suggest_pages: [S, r => expect(r.data.proposals.length).toBeGreaterThan(3)],
  content_opportunities: [S, r => expect(r.data.writeNext.length).toBeGreaterThan(0)],
  keyword_list: [S, r => { expect(r.data.totalKeywords).toBeGreaterThan(100); expect(r.data.clusters.length).toBeGreaterThan(20); }],
  get_portfolio: [{}, r => expect(r.text).toMatch(/1 owned/)],
  get_portfolio_data: [{}, r => expect(r.data.rows).toHaveLength(1)],
  get_domain_overview: [{ domain: 'larchmere.example' }, r => expect(r.data.row.domain).toBe('larchmere.example')],
  get_dashboard: [S, r => { expect(r.data.siteUrl).toBe(SITE); expect(r.text.length).toBeLessThan(5000); }],
  get_dashboard_data: [S, r => { expect(r.data.siteUrl).toBe(SITE); expect(r.data.crawlHealth).toBeTruthy(); }],
  list_findings: [{ ...S, limit: 5 }, r => { expect(r.data.rows).toHaveLength(5); expect(r.data.total).toBeGreaterThan(1000); }],
  // Free, and marked otherwise because they can also change something.
  data_storage: [{}, r => expect(JSON.stringify(r.data.properties)).toContain(SITE)],
  data_location: [{}, r => expect(r.data.active).toBe(copy.data)],
  recon_todos: [S, r => expect(Array.isArray(r.data.todos)).toBe(true)],
  portfolio: [{}, r => expect(r.data.rows).toBe(1)],
  track_keywords: [{}, r => expect(r.data.keywords).toBe(0)],
  ai_prompt_panel: [{}, r => expect(r.data.prompts).toBe(0)],
};
/** Scores the page's passages with a model it would have to download, and there is no network here: it says so. */
const OFFLINE = { draft_content: { ...S, urlKey: 'https://larchmere.example/guides/leave-no-trace' } };
/** Read only, but they ask Google or DataForSEO. */
const NEED_KEYS: Record<string, [Record<string, unknown>, RegExp]> = { list_properties: [{}, /GOOGLE_APPLICATION_CREDENTIALS is not set/], trend_categories: [{ query: 'sport' }, /DATAFORSEO_USERNAME/], keyword_volume: [{ keywords: ['tents'] }, /DATAFORSEO_USERNAME/], ranked_keywords: [{ target: 'larchmere.example' }, /DATAFORSEO_USERNAME/] };

describe('a good question', () => {
  it('is asked of every free, read-only tool', () => expect(tools.filter(t => t.annotations?.readOnlyHint).map(t => t.name).filter(n => !(n in GOOD) && !(n in OFFLINE) && !(n in NEED_KEYS))).toEqual([]));
  for (const [name, [args, good]] of Object.entries(GOOD)) it(name, async () => { const r = await call(name, args); expect(r.isError, r.text).toBeFalsy(); expect(r.text).not.toMatch(/\bundefined\b|\bNaN\b|\[object /); good(r); });
});
describe('a wrong question gets a clear answer', () => {
  for (const [name, [args, says]] of Object.entries(NEED_KEYS)) it(`${name}: which key is missing, and where to get help`, async () => { const r = await call(name, args); expect(r.isError).toBe(true); expect(r.text).toMatch(says); expect(r.text).toMatch(/seo_audit_help/); });
  for (const name of ['run_audit', 'query_audit', 'list_templates', 'detect_changes', 'suggest_pages', 'triage_404s', 'keyword_list', 'content_opportunities']) it(`${name}: a mistyped property is refused, and nothing is made for it`, async () => {
    const r = await call(name, { siteUrl: TYPO, check: 'missing-title' }); expect(r.isError).toBe(true); expect(r.text).toMatch(/Nothing is stored for "sc-domain:larchmer\.example"\. Check the spelling/);
    expect(readdirSync(copy.data).filter(f => f.startsWith('larchmer.'))).toEqual([]);
  });
  it('query_data and get_dashboard: a mistyped property has no data, and nothing is made for it', async () => { expect((await call('query_data', { siteUrl: TYPO, table: 'pages' })).text).toMatch(/No database/); expect((await call('get_dashboard', { siteUrl: TYPO })).text).toMatch(/No synced data/); expect(existsSync(path.join(copy.data, 'larchmer.example.db'))).toBe(false); });
  for (const [name, args] of Object.entries(OFFLINE)) it(`${name}: a page that cannot be read`, async () => expect(await call(name, args)).toMatchObject({ isError: true, text: expect.stringMatching(/could not be downloaded/) }));
  it('an unknown check', async () => expect(await call('query_audit', { ...S, check: 'no-such-check' })).toMatchObject({ isError: true, text: expect.stringMatching(/Unknown check: no-such-check\. See list_checks/) }));
  it('an unknown job', async () => expect((await call('check_sync_status', { jobId: 'nope' })).text).toMatch(/No job nope/));
  it('an unknown table', async () => { const r = await call('query_data', { ...S, table: 'sqlite_master' }); expect(r.isError).toBe(true); expect(r.text).toMatch(/expected one of "pages"/); });
  it('a filter that is really SQL', async () => { const r = await call('query_data', { ...S, table: 'pages', mode: 'rows', orderBy: 'url; DROP TABLE pages' }); expect(r.isError || r.data?.error, r.text).toBeTruthy(); expect((await call('query_data', { ...S, table: 'pages', mode: 'rows', limit: 1 })).data.rowsTotal).toBeGreaterThan(250); });
  it('somebody else\'s site, in probe_urls', async () => { for (const u of ['https://other.example/', 'http://169.254.169.254/latest/', 'https://larchmere.example.evil.test/']) expect(await call('probe_urls', { ...S, urls: [u] }), u).toMatchObject({ isError: true, text: expect.stringMatching(/only fetches the property's own host/) }); });
  it('something that is not a site, in start_crawl', async () => { for (const siteUrl of ['file:///etc', 'larchmere']) expect(await call('start_crawl', { siteUrl })).toMatchObject({ isError: true, text: expect.stringMatching(/is not a website property/) }); });
  it('a delete without a yes changes nothing', async () => { await call('data_storage', { ...S, prune: { action: 'delete-property' } }); expect(existsSync(path.join(copy.data, 'larchmere.example.db'))).toBe(true); expect((await call('list_findings', { ...S, limit: 1 })).data.total).toBeGreaterThan(1000); });
});
it('nothing but the protocol was ever written to the channel', () => expect(noise).not.toMatch(/PROTOCOL/));
it('content opportunities: what is close to the top is at 4 to 20', async () => { const r = await call('content_opportunities', { ...S, limit: 30 }); for (const c of r.data.strengthen) { expect(c.bestPosition).toBeGreaterThanOrEqual(4); expect(c.bestPosition).toBeLessThanOrEqual(20); } });
