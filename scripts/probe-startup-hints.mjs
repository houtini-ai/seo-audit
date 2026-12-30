// #76: the start-up warning for npx inside a container (the Docker MCP gateway cold-start trap).
// Run: npm run build:server && node scripts/probe-startup-hints.mjs
import { npxInContainerWarning } from '../dist/core/startupHints.js';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setupStatus } from '../dist/core/setupStatus.js';

let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name} :: ${detail}`); } };

const npxPath = '/root/.npm/_npx/9f1c2ab4e7d3/node_modules/@houtini/seo-audit-console/dist/index.js';
const npxBin = '/root/.npm/_npx/9f1c2ab4e7d3/node_modules/.bin/seo-audit-console';
const globalPath = '/usr/local/lib/node_modules/@houtini/seo-audit-console/dist/index.js';
const winNpx = 'C:\\Users\\x\\AppData\\Local\\npm-cache\\_npx\\9f1c\\node_modules\\@houtini\\seo-audit-console\\dist\\index.js';

const w = npxInContainerWarning(npxPath, true);
check('npx inside a container warns', !!w, String(w));
check('...and names the fix and the README section', /preinstalled/.test(w ?? '') && /longLived: true/.test(w ?? '') && /Docker MCP gateway/.test(w ?? ''), String(w));
check('the npx .bin path warns too', !!npxInContainerWarning(npxBin, true), 'null');
check('a prebuilt image (global install) does not warn', npxInContainerWarning(globalPath, true) === null, 'warned');
check('npx outside a container does not warn (Claude Desktop, Claude Code)', npxInContainerWarning(winNpx, false) === null && npxInContainerWarning(npxPath, false) === null, 'warned');
check('a local build does not warn', npxInContainerWarning('/app/dist/index.js', true) === null, 'warned');
check('a path merely containing "npx" does not warn', npxInContainerWarning('/srv/mynpx-tools/dist/index.js', true) === null, 'warned');

// ── review/16: a model finds help and setup problems on its own ─────────────────────────────────
// The server instructions carry this machine's setup line and say to call seo_audit_help first and
// to open dashboardUrl in a built-in browser; seo_audit_help leads with what is configured; the
// credentials errors point to it. Spawns the real server over stdio; no network, no credentials.
{
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dataDir = mkdtempSync(path.join(tmpdir(), 'sac-context-'));
  const blank = { GOOGLE_APPLICATION_CREDENTIALS: '', DATAFORSEO_USERNAME: '', DATAFORSEO_PASSWORD: '', MAJESTIC_API_KEY: '', CRUX_API_KEY: '' };
  const session = async (env) => {
    const child = spawn(process.execPath, [path.join(root, 'dist/index.js')], { env: { ...process.env, ...blank, SAC_DATA_DIR: dataDir, SAC_AUTOSERVE: '0', ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    const waiters = new Map();
    child.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(line); waiters.get(m.id)?.(m); } catch { /* not JSON */ } } });
    let id = 0;
    const rpc = (method, params) => new Promise((resolve, reject) => { const n = ++id; waiters.set(n, resolve); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); setTimeout(() => reject(new Error(`${method} timed out`)), 30000); });
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '0' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    return { init, rpc, close: () => child.kill() };
  };
  try {
    const a = await session({});
    const instr = a.init.result?.instructions ?? '';
    check('instructions carry the setup line (Search Console OFF, and why)', /SETUP AT START: Search Console OFF \(GOOGLE_APPLICATION_CREDENTIALS is not set\)/.test(instr), instr.slice(0, 400));
    check('instructions say to call seo_audit_help first and on credentials errors', /call seo_audit_help/.test(instr) && /first use/.test(instr), '');
    check('instructions tell an agent with a built-in browser to open dashboardUrl there', /built-in browser/.test(instr) && /dashboardUrl/.test(instr), '');
    check('instructions state the siteUrl format', /sc-domain:example\.com or https:\/\/example\.com\//.test(instr), '');
    const list = await a.rpc('tools/list', {});
    const size = JSON.stringify(list.result).length;
    check(`tools/list stays under 80,000 bytes (${size})`, size < 80_000, String(size));
    // What each tool does to the user's data: one hint each, and nothing that costs money or deletes looks harmless.
    const hint = n => list.result.tools.find(t => t.name === n)?.annotations ?? {};
    const without = list.result.tools.filter(t => !t.title || (t.annotations?.readOnlyHint === undefined && t.annotations?.destructiveHint === undefined)).map(t => t.name);
    check('every tool has a title and a hint', without.length === 0, without.join(', '));
    const paidReaders = list.result.tools.filter(t => t.annotations?.readOnlyHint && /\[Paid|paid run|overBudget/.test(t.description + JSON.stringify(t.inputSchema))).map(t => t.name);
    check('no tool that can spend money is marked read-only', paidReaders.length === 0, paidReaders.join(', '));
    check('tools that delete or replace say so; readers do not', ['data_storage', 'start_crawl', 'portfolio'].every(n => hint(n).destructiveHint === true) && ['query_data', 'list_checks'].every(n => hint(n).readOnlyHint === true), '');
    const { TOOL_HINTS, withToolHints } = await import('../dist/core/toolHints.js');
    check('the table lists only tools that exist', [...TOOL_HINTS.keys()].every(n => list.result.tools.some(t => t.name === n)), [...TOOL_HINTS.keys()].filter(n => !list.result.tools.some(t => t.name === n)).join(', '));
    let refused = false; try { withToolHints({ registerTool: () => {} }).registerTool('new_tool', {}); } catch { refused = true; }
    check('a new tool without a hint stops the server', refused, '');
    // AI context: the free sources in the instructions, the methods in the cookbook, naming only things that exist.
    check('instructions name the free sources and point to the cookbook', /Free public sources/.test(instr) && /Site architecture and content strategy/.test(instr), '');
    const book = (await a.rpc('tools/call', { name: 'composition_cookbook', arguments: {} })).result.content.map(c => c.text).join('');
    const methods = book.split('## Site architecture and content strategy')[1]?.split('\n## ')[0] ?? '';
    check('cookbook carries the ten methods', (methods.match(/^\d+\. \*\*/gm) ?? []).length === 10, methods.slice(0, 200));
    const known = new Set([...list.result.tools.map(t => t.name), 'page_entity', 'entity_edge', 'search_analytics', 'body_chunks', 'json_ld']);
    const unknown = [...new Set(methods.match(/\b[a-z]+(?:_[a-z0-9]+)+\b/g) ?? [])].filter(n => !known.has(n));
    check('every tool, table and column the methods name exists', unknown.length === 0, unknown.join(', '));
    const { CHECKS } = await import('../dist/audit/checks.js');
    check('so do the checks', ['keyword-cannibalisation', 'entity-internal-link-gap', 'org-entity-incomplete'].every(id => methods.includes(id) && CHECKS.some(c => c.id === id)));
    const tool = (n) => list.result.tools.find(t => t.name === n);
    check('seo_audit_help says when to use it and that it is free', /Start here/.test(tool('seo_audit_help')?.description ?? '') && /Free, local/.test(tool('seo_audit_help')?.description ?? ''), tool('seo_audit_help')?.description);
    check('list_checks describes the registry, not "categories"', !/check categories/.test(tool('list_checks')?.description ?? ''), tool('list_checks')?.description);
    check('refresh_property is free, and its one paid extra is asked for', /\[Free\] ranks:true adds the paid DataForSEO ranking history \(about \$0\.21; only when asked for\)/.test(tool('refresh_property')?.description ?? ''), '');
    const help = await a.rpc('tools/call', { name: 'seo_audit_help', arguments: {} });
    const text = help.result?.content?.[0]?.text ?? '';
    check('seo_audit_help leads with the running version, then the setup on this machine', /^Version: \d+\.\d+\.\d+ \(build /.test(text) && /^## Setup on this machine/m.test(text) && text.indexOf('Version:') < text.indexOf('## Setup on this machine') && /\*\*Search Console: off\*\*/.test(text) && /client_email/.test(text), text.slice(0, 300));
    const lp = await a.rpc('tools/call', { name: 'list_properties', arguments: {} });
    check('a missing-credentials error points to seo_audit_help', /seo_audit_help/.test(JSON.stringify(lp)), JSON.stringify(lp).slice(0, 300));
    a.close();
    // A service-account key file (fake; never used for a call): Search Console reads as on, with its email.
    const keyFile = path.join(dataDir, 'sa.json');
    writeFileSync(keyFile, JSON.stringify({ type: 'service_account', client_email: 'audit@proj.iam.gserviceaccount.com', private_key: 'x' }));
    const b = await session({ GOOGLE_APPLICATION_CREDENTIALS: keyFile });
    check('with a service-account key the setup line reads Search Console on', /SETUP AT START: Search Console on;/.test(b.init.result?.instructions ?? ''), '');
    b.close();
    check('a placeholder key path reads as off', setupStatus(dataDir, { GOOGLE_APPLICATION_CREDENTIALS: 'C:/path/to/your-service-account.json' }).gsc.ok === false, '');
    check('a missing key file reads as off, with the path', /does not exist/.test(setupStatus(dataDir, { GOOGLE_APPLICATION_CREDENTIALS: '/nope/sa.json' }).gsc.detail), '');
  } catch (e) {
    fail++; console.log(`FAIL  context session threw :: ${e?.stack ?? e}`);
  } finally { rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
