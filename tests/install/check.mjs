// The package as a user gets it: packed, installed in an empty folder, started over stdio, and used on a small site
// served from this computer. `--add-model` also runs the add-on's own install command (about 470 MB) and uses it.
import { execSync, spawnSync } from 'node:child_process';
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
  const report = JSON.parse(spawnSync('npm audit --omit=dev --json', { cwd: app, shell: true, encoding: 'utf8' }).stdout || '{}').metadata, v = report?.vulnerabilities;
  console.log(`packages: ${report?.dependencies?.prod}, with advisories: ${v?.total}`);
  ok('npm audit finds nothing high in it', v && v.high + v.critical === 0, JSON.stringify(v));
  ok('cheerio is built in, with its versions and notices', !existsSync(path.join(app, 'node_modules/cheerio')) && ['cheerio.js', 'cheerio.versions.json', 'cheerio.licences.txt'].every(f => existsSync(path.join(app, 'node_modules/@houtini/seo-audit-console/dist/vendor', f))));
  ok('without the text-model add-on', ['@huggingface/transformers', 'onnxruntime-node'].every(p => !existsSync(path.join(app, 'node_modules', p))));

  const site = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); if (q.url === '/robots.txt') { r.statusCode = 404; r.end(); return; } r.end(`<html lang=en><title>Boots ${q.url}</title><h1>Walking boots</h1><p>${'How to choose walking boots that fit your feet well. '.repeat(8)}</p><a href="/">Home</a><a href="/a">A</a><a href="/b">B</a>`); });
  await new Promise(r => site.listen(0, '127.0.0.1', r)); const siteUrl = `http://127.0.0.1:${site.address().port}/`;
  const keep = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|SystemRoot|windir|ComSpec|PATHEXT|TEMP|TMP|TMPDIR)$/i.test(k)));
  const client = new Client({ name: 'tests', version: '1' }), call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 180_000 }); return { bad: !!r.isError, text: r.content.map(c => c.text).join('\n'), data: r.structuredContent }; };
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(app, 'node_modules/@houtini/seo-audit-console/dist/index.js')], env: { ...keep, HOME: home, USERPROFILE: home, SAC_DATA_DIR: data, SAC_AUTOSERVE: '0' }, stderr: 'ignore' }));
  ok('it starts', (await client.listTools()).tools.length >= 60);
  const job = await call('start_crawl', { siteUrl, maxPages: 10, delayMs: 0, checkExternal: false }), id = job.data?.jobId; let st;
  for (let i = 0; i < 240; i++) { st = await call('check_crawl_status', { jobId: id }); if (!/running|queued/.test(st.data?.state ?? 'running')) break; await new Promise(r => setTimeout(r, 250)); }
  ok('it crawls', st?.data?.state === 'completed', st?.text ?? job.text);
  const pages = await call('query_data', { siteUrl, table: 'pages', mode: 'rows' }); ok('and stores the pages', pages.data?.rowsTotal >= 3, pages.text);
  const audit = await call('run_audit', { siteUrl }); ok('it audits', !audit.bad && audit.data?.total > 0, audit.text);
  const say = await call('find_duplicates', { siteUrl }), dir = path.join(home, '.seo-audit-console', 'model'), cmd = /npm install --prefix "([^"]+)" @huggingface\/transformers@\d+\.\d+\.\d+/.exec(say.text);
  ok('what needs the add-on says so, with the command that adds it', say.bad && cmd?.[1] === dir, say.text);
  ok('and so does the help', (await call('seo_audit_help')).text.includes(cmd?.[0] ?? '-'));

  if (process.argv.includes('--add-model') && cmd) {
    const r = spawnSync(cmd[0], { shell: true, encoding: 'utf8' }); ok('the command works', r.status === 0, r.stderr); console.log(`the add-on: ${Math.round(size(dir) / 1048576)} MB`);
    const go = await call('find_duplicates', { siteUrl }); let d; for (let i = 0; i < 240; i++) { d = await call('check_crawl_status', { jobId: go.data?.jobId }); if (!/running|queued/.test(d.data?.state ?? 'running')) break; await new Promise(x => setTimeout(x, 500)); }
    ok('the same server then uses it, without a restart', d?.data?.state === 'completed' && JSON.stringify(d.data).includes('/a'), JSON.stringify(d?.data ?? go.text));
  }
  await client.close(); site.closeAllConnections(); site.close();
} finally { try { rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the system clears its own temporary files */ } }
console.log(failed ? `${failed} FAILED` : 'All passed.'); process.exit(failed ? 1 : 0);
