// The package as a user gets it: packed, installed in an empty folder, started over stdio, and used on a small site
// served from this computer. `--add-model` also runs the add-on's own install command (about 470 MB) and uses it.
import { execSync, spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ROOT } from '../shared/demo.mjs';

const LIMIT_MB = 110;
const base = mkdtempSync(path.join(os.tmpdir(), 'sac-install-')), app = path.join(base, 'app'), home = path.join(base, 'home'), data = path.join(base, 'data');
let failed = 0; const ok = (name, good, detail = '') => { if (!good) failed++; console.log(`${good ? '  ok ' : 'FAIL '} ${name}${good ? '' : ` :: ${String(detail).slice(0, 600)}`}`); };
const size = d => readdirSync(d, { withFileTypes: true }).reduce((n, e) => { const p = path.join(d, e.name); return n + (e.isDirectory() ? size(p) : e.isFile() ? statSync(p).size : 0); }, 0);
try {
  for (const d of [app, home, data]) mkdirSync(d);
  const [{ filename, files }] = JSON.parse(execSync(`npm pack --json --ignore-scripts --pack-destination "${base}"`, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  const odd = files.map(f => f.path).filter(f => !/^(dist\/.+|LICENSE|LICENSE-APACHE-2\.0|README\.md|package\.json|server\.json)$/.test(f) || /\.map$|\.test\.|\.spec\.|\.db\b/.test(f)); ok('only the program, its licences and its readme are in the package', !odd.length, odd.join(', '));
  const kept = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean), output = kept.filter(f => /^(test-results|playwright-report|design|plan|research|\.preview|\.secrets|\.claude)\/|\.db(-wal|-shm)?$|trace\.zip$|\.cpuprofile$|\.webm$/.test(f)); ok('the repo holds no test output, database or private notes', !output.length, output.join(', '));
  const named = kept.filter(f => /\.(ts|js|mjs|json|md|yml|html|css)$/.test(f)).filter(f => existsSync(path.join(ROOT, f)) && /(?:[A-Z]:[\\/]+Users[\\/]+|\/(?:Users|home)\/)(?!you\b|me\b|x\b|user\b|runner\b|node\b)[A-Za-z][\w ~]+[\\/]/.test(readFileSync(path.join(ROOT, f), 'utf8'))); ok('and nobody\'s home folder', !named.length, named.join(', '));
  writeFileSync(path.join(app, 'package.json'), '{"private":true}');
  execSync(`npm install "${path.join(base, filename)}" --no-audit --no-fund`, { cwd: app, stdio: ['ignore', 'ignore', 'inherit'] });
  const mb = Math.round(size(path.join(app, 'node_modules')) / 1048576); console.log(`installed: ${mb} MB`);
  ok(`the install is under ${LIMIT_MB} MB`, mb < LIMIT_MB, `${mb} MB`);
  const audited = JSON.parse(spawnSync('npm audit --omit=dev --json', { cwd: app, shell: true, encoding: 'utf8' }).stdout || '{}').metadata, v = audited?.vulnerabilities;
  console.log(`packages: ${audited?.dependencies?.prod}, with advisories: ${v?.total}`);
  ok('npm audit finds nothing high in it', v && v.high + v.critical === 0, JSON.stringify(v));
  ok('cheerio is built in, with its versions and notices', !existsSync(path.join(app, 'node_modules/cheerio')) && ['cheerio.js', 'cheerio.versions.json', 'cheerio.licences.txt'].every(f => existsSync(path.join(app, 'node_modules/@houtini/seo-audit-console/dist/vendor', f))));
  ok('without the text-model add-on', ['@huggingface/transformers', 'onnxruntime-node'].every(p => !existsSync(path.join(app, 'node_modules', p))));

  const about = ['Walking boots', 'Tents', 'Sleeping bags', 'Camping stoves', 'Head torches', 'Rucksacks', 'Water filters', 'Trekking poles'], at = t => `/guides/${t.toLowerCase().replace(/ /g, '-')}`;
  const site = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); if (q.url === '/robots.txt') { r.statusCode = 404; r.end(); return; } const t = about.find(x => at(x) === q.url) ?? 'Outdoor gear';
    r.end(`<html lang=en><title>${t}: how to choose</title><h1>${t}</h1><main><h2>Choosing ${t.toLowerCase()}</h2><p>${`How to choose ${t.toLowerCase()} for a weekend in the hills. Think about weight, price and how often you will use them. `.repeat(8)}</p>${about.map(x => `<a href="${at(x)}">${x}</a> `).join('')}</main>`); });
  await new Promise(r => site.listen(0, '127.0.0.1', r)); const siteUrl = `http://127.0.0.1:${site.address().port}/`;
  const keep = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|SystemRoot|windir|ComSpec|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(k)));
  const client = new Client({ name: 'tests', version: '1' }), call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 180_000 }); return { bad: !!r.isError, text: r.content.map(c => c.text).join('\n'), data: r.structuredContent }; };
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(app, 'node_modules/@houtini/seo-audit-console/dist/index.js')], env: { ...keep, HOME: home, USERPROFILE: home, SAC_DATA_DIR: data, SAC_AUTOSERVE: '0' }, stderr: 'ignore' }));
  ok('it starts', (await client.listTools()).tools.length >= 60);
  const job = await call('start_crawl', { siteUrl, maxPages: 20, delayMs: 0, checkExternal: false }), id = job.data?.jobId; let st;
  for (let i = 0; i < 240; i++) { st = await call('check_crawl_status', { jobId: id }); if (!/running|queued/.test(st.data?.state ?? 'running')) break; await new Promise(r => setTimeout(r, 250)); }
  ok('it crawls', st?.data?.state === 'completed', st?.text ?? job.text);
  const pages = await call('query_data', { siteUrl, table: 'pages', mode: 'rows' }); ok('and stores the pages', pages.data?.rowsTotal >= 3, pages.text);
  const audit = await call('run_audit', { siteUrl }); ok('it audits', !audit.bad && audit.data?.total > 0, audit.text);
  const say = await call('find_duplicates', { siteUrl }), dir = path.join(home, '.seo-audit-console', 'model'), cmd = /npm install --prefix "([^"]+)" @huggingface\/transformers@\d+\.\d+\.\d+/.exec(say.text);
  ok('what needs the add-on says so, with the command that adds it', say.bad && cmd?.[1] === dir, say.text);
  ok('and so does the help', (await call('seo_audit_help')).text.includes(cmd?.[0] ?? '-'));

  // The dashboard, installed the same way and left running throughout: what a user meets who never opens a chat.
  const dash = spawn(process.execPath, [path.join(app, 'node_modules/@houtini/seo-audit-console/dist/dashboard.js')], { env: { ...keep, HOME: home, USERPROFILE: home, SAC_DATA_DIR: data, SAC_DASHBOARD_PORT: '0' }, stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise((yes, no) => { let e = ''; dash.stderr.on('data', d => { e += d; const m = /serving (http:\/\/[\d.:]+)/.exec(e); if (m) yes(m[1]); }); dash.on('exit', c => no(new Error(`the dashboard stopped (${c}): ${e}`))); });
  const web = async (name, args = {}) => { const x = await fetch(`${url}/api/call`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify({ name, arguments: args }) }), j = await x.json(); if (!x.ok) throw new Error(j.error); return j.structuredContent; };
  const report = async view => { const q = await web('research_quote', { view, input: { siteUrl }, fresh: true }), { runId } = await web('research_run', { quoteId: q.quoteId }); for (;;) { const p = await web('research_progress', { runId }); if (p.state !== 'running') return p; await new Promise(x => setTimeout(x, 300)); } };
  const without = await report('site-plan'), off = await web('model_test'); ok('Settings says the add-on is not there', off.installed === false && off.works === false, JSON.stringify(off)); ok('a report on the dashboard that needs the add-on gives the same command', without.state === 'failed' && without.error.includes(cmd?.[0] ?? '-'), JSON.stringify(without));

  if (process.argv.includes('--add-model') && cmd) {
    const r = spawnSync(cmd[0], { shell: true, encoding: 'utf8' }); ok('the command works', r.status === 0, r.stderr); console.log(`the add-on: ${Math.round(size(dir) / 1048576)} MB`);
    const go = await call('find_duplicates', { siteUrl }); let d; for (let i = 0; i < 240; i++) { d = await call('check_crawl_status', { jobId: go.data?.jobId }); if (!/running|queued/.test(d.data?.state ?? 'running')) break; await new Promise(x => setTimeout(x, 500)); }
    ok('the same server then uses it, without a restart', d?.data?.state === 'completed' && JSON.stringify(d.data).includes('/guides/'), JSON.stringify(d?.data ?? go.text));
    const on = await web('model_test'); ok('Settings finds it and tests it', on.installed && on.works, JSON.stringify(on)); const withIt = await report('site-plan'); ok('and so does the dashboard that was already open', withIt.state === 'done', JSON.stringify(withIt));
  }
  dash.kill();
  await client.close(); site.closeAllConnections(); site.close();
} finally { try { rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the system clears its own temporary files */ } }
console.log(failed ? `${failed} FAILED` : 'All passed.'); process.exit(failed ? 1 : 0);
