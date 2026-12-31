import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, expect, it } from 'vitest';
import { cleanEnv, removeCopy, ROOT } from '../shared/demo.mjs';

// The server started on folders and settings that are not right. It has to start, and say what is wrong.
const made: string[] = [], open: Client[] = [];
afterEach(async () => { for (const c of open.splice(0)) await c.close(); made.splice(0).forEach(removeCopy); });
const KEYS = { DATAFORSEO_USERNAME: 'made-up', DATAFORSEO_PASSWORD: 'made-up', MAJESTIC_API_KEY: 'k1234567' };
const folder = (): string => { const base = mkdtempSync(path.join(os.tmpdir(), 'sac-start-')); made.push(base); mkdirSync(path.join(base, 'home')); mkdirSync(path.join(base, 'data')); return base; };
async function start(base: string, more: Record<string, string> = {}): Promise<{ client: Client; call: (name: string, args?: Record<string, unknown>) => Promise<{ isError: boolean; text: string; data: any }> }> {
  const client = new Client({ name: 'tests', version: '1' }); open.push(client);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'dist/index.js')], env: { ...cleanEnv(path.join(base, 'data'), path.join(base, 'home')), ...KEYS, ...more } as Record<string, string>, stderr: 'ignore' }));
  return { client, call: async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); return { isError: r.isError === true, text: (r.content as { text?: string }[]).map(c => c.text ?? '').join('\n'), data: r.structuredContent }; } };
}

it('damaged files of stored answers: it starts, keeps them, and says so once', async () => {
  const base = folder(), data = path.join(base, 'data'), files = ['_sources.db', 'dataforseo-cache.db', 'majestic-cache.db'];
  for (const f of files) writeFileSync(path.join(data, f), 'cut off part way '.repeat(400));
  const { call } = await start(base), r = await call('data_storage');
  for (const f of files) { expect(r.text).toContain(`${f} was damaged`); expect(readdirSync(data).some(x => x.startsWith(`${f}.damaged-`)), f).toBe(true); }
  expect(r.data.notice).toContain('was damaged'); expect((await call('data_storage')).text).not.toContain('was damaged');
});
it('a data folder that cannot be reached: it starts, the help works, and every other tool names the folder', async () => {
  const base = folder(), gone = path.join(base, 'a-file', 'data'); writeFileSync(path.join(base, 'a-file'), 'x');
  const { client, call } = await start(base, { SAC_DATA_DIR: gone });
  expect(client.getInstructions()).toContain(`${gone} can't be reached`);
  const help = await call('seo_audit_help'); expect(help.isError).toBe(false); expect(help.text).toContain(`${gone} can't be reached`);
  for (const [name, args] of [['list_properties', {}], ['run_audit', { siteUrl: 'sc-domain:shop.example' }], ['keyword_volume', { keywords: ['tents'] }], ['check_sync_status', {}]] as const) expect(await call(name, args), name).toMatchObject({ isError: true, text: expect.stringContaining(`${gone} can't be reached`) });
});
