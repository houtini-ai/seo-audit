import Database from 'better-sqlite3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

// The choice of folder is saved in the home folder, so this file gets a home of its own before anything reads it.
const root = mkdtempSync(path.join(os.tmpdir(), 'sac-unit-tools-')), home = path.join(root, 'home'), data = path.join(root, 'data'), SITE = 'sc-domain:larch.example';
let client: Client, stop: () => Promise<void>, whileAsked = (): void => { /* nothing happens */ };
type Reply = { content: { text: string }[]; structuredContent: Record<string, unknown> };
const call = (name: string, args: object): Promise<Reply> => client.callTool({ name, arguments: args as Record<string, unknown> }) as unknown as Promise<Reply>;
beforeAll(async () => {
  mkdirSync(home); mkdirSync(data); vi.stubEnv('HOME', home); vi.stubEnv('USERPROFILE', home); vi.stubEnv('SAC_DATA_DIR', data);
  const { CONFIG_PATH } = await import('../../src/core/paths.js'); if (path.dirname(CONFIG_PATH) !== home) throw new Error('stopped before the real settings were touched');
  const { createServer } = await import('../../src/server.js'), { server } = createServer(), [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' }, { capabilities: { elicitation: { form: {} } } });
  client.setRequestHandler(ElicitRequestSchema, async () => { whileAsked(); return { action: 'accept', content: { confirm: true } }; });
  await server.connect(b); await client.connect(a); stop = async () => { await client.close(); await server.close(); };
}, 60_000);
afterAll(async () => { await stop?.(); vi.unstubAllEnvs(); try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* the system clears its own temporary files */ } });

it('while SAC_DATA_DIR decides, a new folder is refused and nothing is saved', async () => {
  const to = path.join(root, 'new'), r = await call('data_location', { path: to, confirm: to });
  expect(r.structuredContent).toMatchObject({ refused: 'set_by_environment', env: data }); expect(r.content[0].text).toContain('SAC_DATA_DIR'); expect(existsSync(to) || existsSync(path.join(home, '.seo-audit-console.json'))).toBe(false);
});
it('"~" is the home folder, and the advice is to move every file', async () => {
  vi.stubEnv('SAC_DATA_DIR', ''); const r = await call('data_location', { path: '~/seo-data', confirm: '~/seo-data' }); vi.stubEnv('SAC_DATA_DIR', data);
  const to = path.join(home, 'seo-data'); expect(existsSync(to)).toBe(true); expect(JSON.parse(readFileSync(path.join(home, '.seo-audit-console.json'), 'utf8'))).toEqual({ dataDir: to });
  expect(r.content[0].text).toMatch(/quit Claude.*every file, not only the \.db files/);
});
it('a job that starts while the user is being asked stops the delete', async () => {
  const { JobManager, jobsDbPath } = await import('../../src/core/JobManager.js'), file = path.join(data, 'larch.example.db'), db = new Database(file);
  db.exec('CREATE TABLE property_meta (id INTEGER PRIMARY KEY, site_url TEXT, last_synced_at TEXT)'); db.prepare('INSERT INTO property_meta (site_url) VALUES (?)').run(SITE); db.close();
  const other = new JobManager({ dbPath: jobsDbPath(data) }); let end!: () => void; const work = new Promise<void>(done => { end = done; });
  whileAsked = () => { other.start('crawl', () => work, { scope: 'larch.example.db' }); };
  const remove = (): Promise<Reply> => call('data_storage', { prune: { siteUrl: SITE, action: 'delete-property' }, confirm: SITE });
  expect((await remove()).content[0].text).toMatch(/1 job\(s\) are running \(crawl/); expect(existsSync(file)).toBe(true);
  end(); await vi.waitFor(() => expect(other.possiblyRunning()).toEqual([])); whileAsked = () => { /* nothing happens */ };
  expect((await remove()).content[0].text).toMatch(/^Deleted/); expect(existsSync(file)).toBe(false); other.close();
});
