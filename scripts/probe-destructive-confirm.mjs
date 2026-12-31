// The "are you sure" gate on destructive data_storage prunes: the USER decides, not the model.
//   npm run build:server && node scripts/probe-destructive-confirm.mjs
// Real server over the SDK's in-memory transport, three clients: one that answers the elicitation
// yes, one that declines, one without elicitation (typed-name confirmation instead).
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const dataDir = mkdtempSync(path.join(tmpdir(), 'sac-confirm-'));
process.env.SAC_DATA_DIR = dataDir;
// The saved choice of data folder lives in the home folder: give this run one of its own.
const home = path.join(dataDir, 'home'); mkdirSync(home); process.env.USERPROFILE = home; process.env.HOME = home;
const { createServer } = await import('../dist/server.js');
const { AuditDatabase } = await import('../dist/core/AuditDatabase.js');
const { CONFIG_PATH, dbPathFor } = await import('../dist/core/paths.js');

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? ` :: ${detail}` : ''}`); cond ? pass++ : fail++; };

const SITE = 'sc-domain:gate.test';
const make = () => { const a = new AuditDatabase(dbPathFor(dataDir, SITE)); a.upsertProperty(SITE, 'apex'); a.close(); };
const exists = () => existsSync(dbPathFor(dataDir, SITE));

async function connect({ elicit } = {}) {
  const { server } = createServer();
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'probe', version: '0' }, { capabilities: elicit ? { elicitation: { form: {} } } : {} });
  const asked = [];
  if (elicit) client.setRequestHandler(ElicitRequestSchema, async (req) => { asked.push(req.params.message); return elicit(req); });
  await server.connect(st);
  await client.connect(ct);
  return { client, asked, close: async () => { await client.close(); await server.close(); } };
}
const del = (client, confirm) => client.callTool({ name: 'data_storage', arguments: { prune: { siteUrl: SITE, action: 'delete-property' }, ...(confirm === undefined ? {} : { confirm }) } });
const text = (r) => r.content?.map(c => c.text).join('\n') ?? '';

try {
  // 1. A client that can ask the user, and the user says no.
  make();
  {
    const c = await connect({ elicit: async () => ({ action: 'accept', content: { confirm: false } }) });
    const r0 = await del(c.client);
    ok(/REFUSED/.test(text(r0)) && exists() && c.asked.length === 0, 'no confirm: a dry run that names what would go; the user is not asked yet');
    const r = await del(c.client, true);
    ok(c.asked.length === 1 && /cannot be undone/.test(c.asked[0]) && c.asked[0].includes(SITE), 'confirm:true asks the user, naming the property and that it is irreversible', c.asked[0]);
    ok(exists() && r.structuredContent?.refused === 'user_declined', 'the user unticked "Yes": nothing deleted', text(r));
    await c.close();
  }
  {
    const c = await connect({ elicit: async () => ({ action: 'decline' }) });
    await del(c.client, true);
    ok(exists(), 'the user declined the form: nothing deleted');
    await c.close();
  }
  // 2. The user says yes.
  {
    const c = await connect({ elicit: async () => ({ action: 'accept', content: { confirm: true } }) });
    const r = await del(c.client, true);
    ok(!exists() && /Deleted/.test(text(r)), 'the user confirmed: deleted', text(r));
    await c.close();
  }
  // 3. A client without elicitation: confirm:true alone is not enough; the typed name is.
  make();
  {
    const c = await connect();
    const r = await del(c.client, true);
    ok(exists() && r.structuredContent?.refused === 'typed_confirm_required' && text(r).includes(`confirm:"${SITE}"`), 'no elicitation: confirm:true is refused and asks for the typed property name', text(r));
    const wrong = await del(c.client, 'sc-domain:other.test');
    ok(exists() && /REFUSED/.test(text(wrong)), 'a different name does not confirm');
    const r2 = await del(c.client, SITE);
    ok(!exists() && /Deleted/.test(text(r2)), 'the typed property name confirms', text(r2));
    await c.close();
  }
  // 4. vacuum is not destructive: no gate.
  make();
  {
    const c = await connect({ elicit: async () => ({ action: 'decline' }) });
    const r = await c.client.callTool({ name: 'data_storage', arguments: { prune: { siteUrl: SITE, action: 'vacuum' } } });
    ok(/Vacuumed/.test(text(r)) && c.asked.length === 0, 'vacuum runs without asking', text(r));
    await c.close();
  }
  // 5. Moving the data folder is the user's decision too. The choice is saved in the home folder, which is a temporary one here.
  // The folder in use is already settled by now. While SAC_DATA_DIR is set, a choice is refused: tests/unit/local-files.test.ts.
  delete process.env.SAC_DATA_DIR;
  {
    const to = path.join(dataDir, 'moved'), saved = path.join(home, '.seo-audit-console.json'), untouched = () => !existsSync(to) && !existsSync(saved);
    ok(CONFIG_PATH === saved, 'the setting is written to the temporary home, not the real one', CONFIG_PATH);
    if (CONFIG_PATH !== saved) throw new Error('stopped before the real setting was touched');
    const move = (c, args) => c.client.callTool({ name: 'data_location', arguments: args });
    const clean = () => { rmSync(to, { recursive: true, force: true }); rmSync(saved, { force: true }); };
    const no = await connect({ elicit: async () => ({ action: 'accept', content: { confirm: false } }) });
    const r = await move(no, { path: to });
    ok(untouched() && r.structuredContent?.refused === 'user_declined' && no.asked[0]?.includes(to), 'not asked for by the user, who then says no: no folder made, nothing saved', text(r));
    const told = await move(no, { path: to, confirm: to });
    ok(existsSync(to) && JSON.parse(readFileSync(saved, 'utf8')).dataDir === to && no.asked.length === 1, 'the user asked Claude for it: done at once, with no question', text(told));
    clean();
    // 192.0.2.1 is an address reserved for documents: nothing answers there.
    for (const p of ['\\\\192.0.2.1\\share', '//192.0.2.1/share', '  \\\\192.0.2.1\\share']) {
      const before = no.asked.length, t = Date.now(), n = await move(no, { path: p, confirm: path.resolve(p) });
      ok(n.structuredContent?.refused === 'user_declined' && no.asked.length === before + 1 && /another computer/.test(no.asked.at(-1)) && Date.now() - t < 1000 && !existsSync(saved), `a folder on another computer is always put to the user, and not touched before the answer: ${p}`, text(n));
    }
    await no.close();
    const mute = await connect(), first = await move(mute, { path: to });
    ok(untouched() && first.structuredContent?.refused === 'confirm_required', 'an app that cannot ask: the model is told to check with the user', text(first));
    const other = await move(mute, { path: to, confirm: `${to}x` });
    ok(untouched() && other.structuredContent?.refused === 'confirm_required', 'a yes to another folder does not count');
    const done = await move(mute, { path: to, confirm: to });
    ok(existsSync(to) && done.structuredContent?.restartRequired, 'the same folder, confirmed, is saved', text(done));
    await mute.close(); clean();
    const yes = await connect({ elicit: async () => ({ action: 'accept', content: { confirm: true } }) });
    await move(yes, { path: to });
    ok(existsSync(to) && existsSync(saved), 'the user said yes in the app: saved');
    await yes.close();
  }
} finally {
  try { rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* temp */ }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
