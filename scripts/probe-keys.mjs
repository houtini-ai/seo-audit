// The Settings keys table: what each service's answer means, what is remembered, and where a key goes.
// Nothing real is asked: every service is a stand-in, answering in the shapes the real ones used on 23 December 2026.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { configFiles } from '../dist/core/configFiles.js';
import { GoogleError } from '../dist/core/googleApi.js';
import { checkKey, KEYS, keyRows, merchantGoogle } from '../dist/core/keys.js';
import { MajesticClient } from '../dist/core/MajesticClient.js';
import { Merchant, readOnly } from '../dist/core/MerchantClient.js';
import { PLUGIN_OPTION_ENV } from '../dist/core/pluginOptions.js';
import { PAID_CALLS } from '../dist/core/research/types.js';
import { placeholderReason } from '../dist/core/secrets.js';
import { setupStatus, setupStatusText } from '../dist/core/setupStatus.js';
import { buildWebCallHandlers } from '../dist/core/webHandlers.js';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 900)}`); } };
const root = mkdtempSync(path.join(os.tmpdir(), 'keys-')), dir = path.join(root, 'data'); mkdirSync(dir);
const SECRETS = { DATAFORSEO_USERNAME: 'someone@agency.co.uk', DATAFORSEO_PASSWORD: 'SECRETdfsPASS', MAJESTIC_API_KEY: 'SECRETmajKEY', CRUX_API_KEY: 'SECRETcruxKEY', GEMINI_API_KEY: 'SECRETgemKEY' };
const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const file = path.join(root, 'sa.json'), saveFile = (o = {}) => writeFileSync(file, JSON.stringify({ type: 'service_account', client_email: 'robot@project.test', private_key: pem, private_key_id: 'SECRETkid', ...o })); saveFile();
const env = { ...SECRETS, GOOGLE_APPLICATION_CREDENTIALS: file }, asked = [], everything = [];
const say = (status, body) => ({ status, json: async () => { if (body === undefined) throw new Error('not JSON'); return body; } });
const row = async (id, answer, e = env) => { const r = (await checkKey(dir, id, { env: e, fetcher: async (u, o) => { asked.push({ u: String(u), o }); if (answer instanceof Error) throw answer; return answer; }, google: null })).find(k => k.id === id); everything.push(r); return r; };
const viaGoogle = async (id, f, e = env) => { const g = { email: 'robot@project.test', call: async (u, o) => { asked.push({ u, o }); return f(); } }, r = (await checkKey(dir, id, { env: e, google: g, merchant: g, fetcher: async () => { throw new Error('no'); } })).find(k => k.id === id); everything.push(r); return r; };
const gErr = (code, status, reason) => ({ error: { code, status, message: `bad SECRETcruxKEY SECRETgemKEY`, details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason }] } });
const dfs = (money, extra = {}) => say(200, { status_code: 20000, tasks: [{ status_code: 20000, result: [{ login: 'x', money: { balance: money }, ...extra }] }] });
const maj = { Code: 'OK', SubscriptionIsActive: 1, TotalIndexItemInfoResUnits: 504986 }, majNo = { Code: 'FailedRequestViaAPI', ErrorMessage: "API Key does not appear to be correct: API_KEY - 'SECRETmajKEY'", FullError: '' };

{ // 1. Before anything is pressed
  const r = keyRows(dir, env), none = keyRows(dir, {});
  ok('set, not checked, and nobody was asked', r.every(k => k.state === 'unchecked' && k.checkedAt === null) && !asked.length, r);
  ok('missing ones say so, with where to get them', none.every(k => k.state === 'missing' && !k.canCheck && /^https:\/\//.test(k.get)) && none.filter(k => k.required).length === 1);
  ok('example text is not a key', keyRows(dir, { MAJESTIC_API_KEY: 'your-majestic-key-here' }).find(k => k.id === 'majestic').detail.includes('example text'));
  ok('every example we show is recognised as one', KEYS.every(k => Object.values(k.example).every(v => placeholderReason(v) === 'placeholder') && Object.keys(k.example).join() === k.settings.join()));
  ok('half a login is missing the other half', /DATAFORSEO_PASSWORD is missing/.test(keyRows(dir, { DATAFORSEO_USERNAME: 'someone@agency.co.uk' }).find(k => k.id === 'dataforseo').detail));
  await checkKey(dir, 'majestic', { env: {}, fetcher: async () => { asked.push(1); } }); ok('a missing key is never sent anywhere', !asked.length);
}
{ // 2. DataForSEO
  const r = await row('dataforseo', dfs(12.5, { backlinks_subscription_expiry_date: '2099-01-02 00:00:00 +00:00' })); ok('credit and Backlinks access', r.state === 'working' && r.detail === '$12.50 of credit left. Backlinks access until 2099-01-02.', r); ok('and when', !!r.checkedAt);
  ok('no Backlinks plan', /No Backlinks access/.test((await row('dataforseo', dfs(5, { backlinks_subscription_expiry_date: null }))).detail)); ok('not told, not claimed', !/Backlinks/.test((await row('dataforseo', dfs(5))).detail));
  ok('no credit', (await row('dataforseo', dfs(0))).state === 'refused' && (await row('dataforseo', say(402, { status_code: 40200 }))).state === 'refused');
  ok('refused', (await row('dataforseo', say(401, { status_code: 40100, tasks: null }))).state === 'refused');
  ok('only the free account call', asked.every(a => a.u === 'https://api.dataforseo.com/v3/appendix/user_data' && !a.o.body && a.o.redirect === 'error'));
}
{ // 3. Majestic
  ok('units left', (await row('majestic', say(200, maj))).detail === '504,986 lookup units left.'); ok('no active plan', (await row('majestic', say(200, { ...maj, SubscriptionIsActive: 0 }))).state === 'refused');
  const r = await row('majestic', say(200, majNo)); ok('refused, without repeating the key it echoes', r.state === 'refused' && !r.detail.includes('SECRET'), r);
  ok('anything else is not a refusal', (await row('majestic', say(200, { Code: 'FailedRequestViaAPI', ErrorMessage: 'Index is being rebuilt' }))).state === 'unknown');
  const last = asked.at(-1); ok('the call its documents say uses no units, key not in the address', /cmd=GetSubscriptionInfo/.test(last.o.body) && !last.u.includes('SECRET'));
  const real = globalThis.fetch; globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => majNo }); const c = new MajesticClient('SECRETmajKEY', path.join(root, 'm.db')); let m = ''; try { await c.subscriptionInfo(); } catch (e) { m = e.message; } globalThis.fetch = real; c.close();
  ok('nor does the Majestic client itself', /does not appear to be correct/.test(m) && !m.includes('SECRET'), m);
}
for (const [id, good] of [['crux', say(200, { record: {} })], ['gemini', say(200, { models: [{ name: 'models/gemini-flash-latest' }] })]]) { // 4. Google API keys
  ok(`${id}: working`, (await row(id, good)).state === 'working');
  ok(`${id}: refused`, (await row(id, say(400, gErr(400, 'INVALID_ARGUMENT', 'API_KEY_INVALID')))).state === 'refused');
  ok(`${id}: API not switched on`, /isn't turned on/.test((await row(id, say(403, gErr(403, 'PERMISSION_DENIED', 'SERVICE_DISABLED')))).detail));
  ok(`${id}: the key's own restrictions`, /restrictions/.test((await row(id, say(403, gErr(403, 'PERMISSION_DENIED', 'API_KEY_SERVICE_BLOCKED')))).detail));
  ok(`${id}: key not in the address`, !asked.at(-1).u.includes('SECRET') && asked.at(-1).o.headers['x-goog-api-key'].startsWith('SECRET'));
}
ok('no data for the test site still means the key works', (await row('crux', say(404, gErr(404, 'NOT_FOUND')))).state === 'working'); ok('but a missing page does not', (await row('crux', say(404, undefined))).state === 'unknown');
ok('a key without the model used here', (await row('gemini', say(200, { models: [{ name: 'models/other' }] }))).state === 'refused');
for (const id of ['dataforseo', 'majestic', 'crux', 'gemini']) { // 5. Not the key's fault
  const s = []; for (const a of [new TypeError(`fetch failed https://x/?key=${SECRETS.CRUX_API_KEY}`), say(503, undefined), say(500, {}), say(429, {}), say(200, undefined)]) s.push((await row(id, a)).state);
  ok(`${id}: an outage, a limit or an unreadable page is "couldn't check"`, s.every(x => x === 'unknown'), s);
}
for (const id of ['searchConsole', 'merchant']) { // 6. The key files
  const field = id === 'merchant' ? { accounts: [{}, {}] } : { siteEntry: [{ permissionLevel: 'siteOwner' }, { permissionLevel: 'siteFullUser' }, { permissionLevel: 'siteUnverifiedUser' }] }, no = (status, reason, m = 'x') => viaGoogle(id, () => { throw new GoogleError(m, status, reason); });
  ok(`${id}: how many it sees`, /^2 /.test((await viaGoogle(id, () => field)).detail)); const e = await viaGoogle(id, () => ({})); ok(`${id}: none is its own message, with the address to add`, e.state === 'empty' && e.detail.includes('robot@project.test'));
  ok(`${id}: refused, no permission, API off`, (await no(400, 'invalid_grant')).state === 'refused' && /no permission/.test((await no(403, 'PERMISSION_DENIED')).detail) && /isn't turned on/.test((await no(403, 'accessNotConfigured')).detail));
  ok(`${id}: outage and limit`, (await no(503, null)).state === 'unknown' && (await no(429, 'RESOURCE_EXHAUSTED')).state === 'unknown' && (await no(403, 'rateLimitExceeded')).state === 'unknown' && (await no(null, 'ENOTFOUND', 'getaddrinfo ENOTFOUND')).state === 'unknown');
}
{ // 7. The file itself
  const gsc = e => keyRows(dir, e).find(k => k.id === 'searchConsole'); const gone = gsc({ GOOGLE_APPLICATION_CREDENTIALS: 'SECRETpastedKEYinstead' });
  ok('no file there, and what was typed is not repeated', gone.state === 'refused' && !gone.canCheck && !JSON.stringify(gone).includes('SECRET')); saveFile({ type: 'authorized_user' }); ok('not a service account', gsc(env).state === 'refused'); writeFileSync(file, '{'); ok('not JSON', gsc(env).state === 'refused'); saveFile();
}
{ // 8. What is remembered
  await row('gemini', say(200, { models: [{ name: 'models/gemini-flash-latest' }] })); const at = e => keyRows(dir, e).find(k => k.id === 'gemini').state;
  ok('kept for next time', at(env) === 'working'); ok('dropped when the key changes', at({ ...env, GEMINI_API_KEY: 'SECRETnew' }) === 'unchecked');
  await viaGoogle('searchConsole', () => ({ siteEntry: [{}] })); saveFile({ private_key_id: 'SECRETkid2' }); ok('and when the file at the same path does', keyRows(dir, env).find(k => k.id === 'searchConsole').state === 'unchecked');
  const d = new Database(path.join(dir, '_research.db')), t = JSON.stringify(d.prepare('SELECT * FROM key_check').all()); d.pragma('wal_checkpoint(TRUNCATE)'); d.close(); const raw = readFileSync(path.join(dir, '_research.db')).toString('latin1');
  ok('no key, file or login is stored', ![...Object.values(SECRETS), 'BEGIN PRIVATE'].some(x => t.includes(x) || raw.includes(x)));
  ok('nor in anything shown', !/SECRET|BEGIN PRIVATE/.test(JSON.stringify(everything)), everything.find(r => /SECRET/.test(JSON.stringify(r))));
  let n = 0; const slow = async () => { n++; await new Promise(r => setTimeout(r, 30)); return say(200, maj); }; await Promise.all([1, 2, 3].map(() => checkKey(dir, 'majestic', { env, fetcher: slow }))); ok('pressing three times asks once', n === 1, String(n));
}
{ // 9. Merchant Center
  const own = path.join(root, 'shop.json'); writeFileSync(own, JSON.stringify({ type: 'service_account', client_email: 'shop@project.test', private_key: pem }));
  ok("its own key file, else Search Console's", merchantGoogle({ ...env, MERCHANT_CREDENTIALS_FILE: own }).email === 'shop@project.test' && merchantGoogle(env).email === 'robot@project.test' && keyRows(dir, env).find(k => k.id === 'merchant').shared === 'Google Search Console' && keyRows(dir, { ...env, MERCHANT_CREDENTIALS_FILE: own }).find(k => k.id === 'merchant').shared === null);
  const sent = [], g = readOnly({ email: 'x', call: async (u, o) => { sent.push([u, o.method ?? 'GET']); return {}; } }), B = 'https://merchantapi.googleapis.com', tries = async (u, o) => { try { await g.call(u, { scope: 's', ...o }); return true; } catch { return false; } };
  const writes = [[`${B}/products/v1/accounts/1/productInputs:insert`, { method: 'POST', body: {} }], [`${B}/products/v1/accounts/1/productInputs/a`, { method: 'DELETE' }], [`${B}/accounts/v1/accounts/1`, { method: 'PATCH', body: {} }], [`${B}/accounts/v1/accounts/1/developerRegistration:registerGcp`, { method: 'POST', body: {} }], [`${B}/accounts/v1/accounts/1/users?x=/reports/v1/accounts/1/reports:search`, { method: 'POST', body: {} }], [`${B}/reports/v1/accounts/1/reports:search/../../../../../accounts/v1/accounts/1/users`, { method: 'POST', body: {} }], ['https://elsewhere.test/reports/v1/accounts/1/reports:search', { method: 'POST', body: {} }], [`${B}/accounts/v1/accounts`, { method: 'GET', body: {} }]];
  const got = []; for (const [u, o] of writes) got.push(await tries(u, o)); ok('every write is refused before it leaves', got.every(x => !x) && !sent.length, got);
  ok('reads and report searches go through', await tries(`${B}/accounts/v1/accounts?pageSize=500`, {}) && await tries(`${B}/reports/v1/accounts/1/reports:search`, { method: 'POST', body: { query: 'q' } })); ok('the Merchant class goes through the same gate', await (async () => { const m = new Merchant({ email: 'x', call: async () => ({ accounts: [] }) }); try { await m.google.call(`${B}/x`, { scope: 's', method: 'DELETE' }); return false; } catch { return true; } })());
}
{ // 10. Where a key goes
  const home = path.join(root, 'home'), proj = path.join(home, 'site'); mkdirSync(proj, { recursive: true }); mkdirSync(path.join(home, 'AppData', 'Roaming', 'Claude'), { recursive: true });
  const e = { command: 'npx', args: ['-y', '@houtini/seo-audit-console'], env: { MAJESTIC_API_KEY: 'SECRETvalue', SECRETpastedAsName: 'x', DATAFORSEO_USERNAME: 'SECRETuser' } };
  writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: 'SECRETaccount', mcpServers: { mine: e, other: { command: 'x', env: { GEMINI_API_KEY: 'SECRETother' } } }, projects: { [proj]: { mcpServers: { 'seo-audit': { command: 'node' } } } } })); writeFileSync(path.join(proj, '.mcp.json'), JSON.stringify({ mcpServers: { 'seo-audit-console': e } })); writeFileSync(path.join(home, 'AppData', 'Roaming', 'Claude', 'claude_desktop_config.json'), '{ broken');
  const o = { home, env: {}, container: false, cwd: root }, w = configFiles({ ...o, platform: 'win32' }), f = w.files, code = f.find(x => x.app === 'Claude Code');
  ok('every entry in each file, and only ours', code.entries.length === 2 && code.entries[0].name === 'mine' && code.entries[1].project === proj && f.some(x => x.app === 'Claude Code, one project'), f); ok('names of settings, never values, and unknown names only counted', !JSON.stringify(w).includes('SECRET') && code.entries[0].settings.join() === 'MAJESTIC_API_KEY,DATAFORSEO_USERNAME' && code.entries[0].others === 1, code);
  ok('a broken file is called broken', f.find(x => x.app === 'Claude Desktop').unreadable); ok('on a Mac, the Mac path', configFiles({ ...o, platform: 'darwin' }).files.some(x => /Library.Application Support.Claude/.test(x.file) && !x.exists)); ok('in a container, nothing is claimed', configFiles({ ...o, container: true }).container && !configFiles({ ...o, container: true }).files.length);
  ok('files are never written', readFileSync(path.join(home, 'AppData', 'Roaming', 'Claude', 'claude_desktop_config.json'), 'utf8') === '{ broken');
}
{ // 11. One list for everything
  const names = KEYS.flatMap(k => k.settings), man = JSON.parse(readFileSync('mcpb/manifest.json', 'utf8')), srv = readFileSync('server.json', 'utf8'), guide = readFileSync('manual/getting-started.md', 'utf8');
  ok('the extension, the plugin, the registry and the guide know every setting', names.every(n => man.server.mcp_config.env[n] && Object.values(PLUGIN_OPTION_ENV).includes(n) && srv.includes(`"${n}"`) && guide.includes(n)), names.filter(n => !man.server.mcp_config.env[n] || !guide.includes(n)));
  const t = setupStatusText(setupStatus(dir, {})); ok('the text Claude reads comes from it', KEYS.filter(k => ['majestic', 'crux', 'gemini'].includes(k.id)).every(k => t.includes(k.fix)));
  ok('a check needs a press on this dashboard, and no page load makes one', PAID_CALLS.has('key_check')); const n = asked.length, h = buildWebCallHandlers({ dataDir: () => dir, apiKeys: () => ({ dataforseo: false, majestic: false }), keyCheck: { env: {}, fetcher: async () => { asked.push(1); } } }); await h.settings({}); ok('opening Settings asks nobody', asked.length === n); let m = ''; try { await h.key_check({ id: 'nope' }); } catch (e) { m = e.message; } ok('an unknown key is refused', m === 'No such key.');
}
try { rmSync(root, { recursive: true, force: true }); } catch { /* Windows still holds a database */ }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
