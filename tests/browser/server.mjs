// The dashboard's own server on a copy of the demo property. DataForSEO is a stand-in with made-up answers, so a paid
// report can be priced and run at no cost; its calls are counted at /asked on a second port.
//   node tests/browser/server.mjs [port] [--new]   (--new: a new user, with two sites in Search Console and nothing stored)
import http from 'node:http';
import path from 'node:path';
import { cpSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { demoCopy, ROOT, SITE } from '../shared/demo.mjs';
import { fakeDataForSeo } from '../../scripts/fixtures/research/fake-dataforseo.mjs';

// The block must be given to node itself: threads take it over from there, and not from an import here.
if (!process.execArgv.join(' ').includes('no-network.mjs')) { const { spawn } = await import('node:child_process'); const c = spawn(process.execPath, ['--import', new URL('../shared/no-network.mjs', import.meta.url).href, ...process.argv.slice(1)], { stdio: 'inherit' }); await new Promise(r => c.on('exit', r)); process.exit(c.exitCode ?? 1); }

const fresh = process.argv.includes('--new'), copy = demoCopy('browser'), { base } = copy;
const data = fresh ? path.join(base, 'new-user') : copy.data, env = { ...copy.env, SAC_DATA_DIR: data }; if (fresh) mkdirSync(data);
for (const k of Object.keys(process.env)) if (!(k in env) && /^(SAC_|DATAFORSEO_|MAJESTIC_|CRUX_|GEMINI_|MERCHANT_|GOOGLE_)/.test(k)) delete process.env[k];
Object.assign(process.env, env);
const { startDashboardServer } = await import('../../dist/core/webServer.js'), { buildWebCallHandlers } = await import('../../dist/core/webHandlers.js');
const { DataForSeoClient } = await import('../../dist/core/DataForSeoClient.js'), { JobManager, jobsDbPath } = await import('../../dist/core/JobManager.js'), { buildJobDeps } = await import('../../dist/core/jobRunner.js');

const fake = fakeDataForSeo(), dfs = new DataForSeoClient('made-up', 'made-up', path.join(data, 'dataforseo-cache.db'), 20, { fetchImpl: fake.fetchImpl });
const jobs = new JobManager({ dbPath: jobsDbPath(data) }), deps = buildJobDeps(data);
// The first audit itself is a stand-in: it says how far it is, then the demo shop's own data is there.
const sites = async () => ['sc-domain:larchmere.example', 'https://www.fellgear.example/'];
if (fresh) deps.refresh = { run: async (siteUrl, _o, update) => { update({ stage: 'fetching', crawled: 12 }); await new Promise(r => setTimeout(r, 6000)); if (siteUrl !== SITE) throw new Error('The site did not answer.'); for (const f of readdirSync(copy.data)) if (/^larchmere\.example\.db/.test(f)) cpSync(path.join(copy.data, f), path.join(data, f)); return {}; } };
const call = buildWebCallHandlers({ dataDir: () => data, apiKeys: () => ({ dataforseo: true, majestic: false }), dfs: () => dfs, jobs: { pick: () => jobs, all: () => [jobs], deps, gsc: () => fresh, ...(fresh ? { sites } : {}) } });
const { url } = await startDashboardServer({ dataDir: () => data, uiHtml: () => readFileSync(path.join(ROOT, 'dist/src/ui/dashboard.html'), 'utf8'), call, report: async () => null, port: Number(process.argv[2]) || 0 });
if (!fresh) await call.portfolio_add_domain({ domain: 'fellgear.example', location: 'United Kingdom' }).catch(e => console.error('watched domain:', e.message));
const count = http.createServer((q, r) => r.end(JSON.stringify(fake.calls.length))); await new Promise(r => count.listen(0, '127.0.0.1', r));
process.on('SIGINT', () => process.exit(0)); process.stdin.on('end', () => process.exit(0)).resume(); // gone when whoever started it is
setInterval(() => {}, 1 << 30);
console.log(JSON.stringify({ url: url.replace(/\/$/, ''), asked: `http://127.0.0.1:${count.address().port}/`, site: SITE, base }));
