#!/usr/bin/env node
// The guards around auditing and reading a property (src/core/auditGuard.ts), and what the dashboard's
// handlers return for them:
//   - an audit is refused while a crawl or a refresh is replacing the pages, and nothing is stored;
//   - a mistyped property is an error, not "0 findings", and leaves no database behind;
//   - a job another process runs is reported as not cancellable from here;
//   - a domain watched in two countries opens the one asked for;
//   - CSV cells that a spreadsheet would run as a formula are neutralised.
// Local only: a temporary data dir, no network, no API. Run: npm run build:server && node scripts/probe-audit-guard.mjs
import { tmpdir } from 'node:os';
import path from 'node:path';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { dbPathFor, jobScopeFor } from '../dist/core/paths.js';
import { runAudit, runSingleCheck } from '../dist/audit/engine.js';
import { getDashboardData } from '../dist/core/dashboardData.js';
import { listFindings } from '../dist/core/findingsQuery.js';
import { JobManager, jobsDbPath } from '../dist/core/JobManager.js';
import { buildWebCallHandlers } from '../dist/core/webHandlers.js';
import { PortfolioStore } from '../dist/core/PortfolioStore.js';
import { domainPickerOptions, pickerHref } from '../dist/core/domainPicker.js';
import { csvCell } from '../dist/core/csv.js';

let pass = 0, fail = 0;
const ok = (cond, msg, detail = '') => { if (cond) { pass++; console.log(`  ok  ${msg}`); } else { fail++; console.log(`  FAIL ${msg}${detail ? ` :: ${detail}` : ''}`); } };
const thrown = async f => { try { await f(); return ''; } catch (e) { return e.message; } };

/** A promise and the function that settles it: a job that runs until told to stop. */
const gate = () => { let open; const p = new Promise(r => { open = r; }); return [p, open]; };

const dataDir = mkdtempSync(path.join(tmpdir(), 'sac-guard-'));
const SITE = 'sc-domain:owned.test', OTHER = 'sc-domain:other.test', TYPO = 'sc-domain:ownde.test';
for (const site of [SITE, OTHER]) {
  const adb = new AuditDatabase(dbPathFor(dataDir, site));
  adb.upsertProperty(site, 'apex');
  adb.db.prepare(`INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status) VALUES ('c1', 'https://owned.test/', 'owned.test', 'completed')`).run();
  adb.db.prepare(`INSERT INTO pages (crawl_id, url_key, url, status_code) VALUES ('c1', ?, ?, 200)`).run('https://owned.test/', 'https://owned.test/');
  adb.close();
}
const runs = () => { const a = new AuditDatabase(dbPathFor(dataDir, SITE)); try { return a.db.prepare('SELECT COUNT(*) n FROM audit_runs').get().n; } finally { a.close(); } };
const dbFiles = () => readdirSync(dataDir).filter(f => f.endsWith('.db')).sort().join();

const jobs = new JobManager({ dbPath: jobsDbPath(dataDir) });
const handlers = buildWebCallHandlers({ dataDir: () => dataDir, apiKeys: () => ({}), jobs: { pick: () => jobs, deps: {}, gsc: () => false } });
let server = null;
try {
  console.log('audit during a crawl');
  for (const kind of ['crawl', 'refresh']) {
    const [held, finish] = gate();
    jobs.start(kind, () => held, { scope: jobScopeFor(dataDir, SITE) });
    const before = runs();
    ok(new RegExp(`${kind} is running`).test(await thrown(() => runAudit(dataDir, SITE))), `runAudit refuses while a ${kind} runs`);
    ok(new RegExp(`${kind} is running`).test(await thrown(() => handlers.run_audit({ siteUrl: SITE }))), `the dashboard's run_audit refuses while a ${kind} runs`);
    ok(/running/.test(await thrown(() => handlers.start_job({ siteUrl: SITE, kind: 'crawl' }))), `a crawl is not started beside a ${kind}`);
    ok(runs() === before, 'nothing was stored by the refused audits');
    ok(await thrown(() => runAudit(dataDir, OTHER)) === '', 'another property can still be audited');
    finish({}); await new Promise(r => setTimeout(r, 50));
    ok(await thrown(() => runAudit(dataDir, SITE)) === '' && runs() === before + 1, `the audit runs once the ${kind} has finished`);
  }

  console.log('a mistyped property');
  {
    const before = dbFiles();
    ok(/Nothing is stored for "sc-domain:ownde\.test"/.test(await thrown(() => runAudit(dataDir, TYPO))), 'runAudit names the property it has nothing for');
    ok(/Nothing is stored/.test(await thrown(() => runSingleCheck(dataDir, TYPO, 'missing-title'))), 'a single check is an error, not 0 findings');
    ok(getDashboardData(dataDir, TYPO).empty === true, 'the dashboard payload is empty');
    ok(listFindings(dataDir, TYPO, {}).total === 0, 'the findings list is empty');
    ok(dbFiles() === before && !existsSync(dbPathFor(dataDir, TYPO)), 'no database was created for it');
    const empty = 'sc-domain:left-behind.test';
    new AuditDatabase(dbPathFor(dataDir, empty)).close();
    ok(/Nothing is stored/.test(await thrown(() => runAudit(dataDir, empty))), 'a database holding no data is refused too, not scored as clean');
  }

  console.log('MCP tools');
  {
    server = spawn(process.execPath, [path.resolve('dist/index.js')], { env: { ...process.env, SAC_DATA_DIR: dataDir, SAC_AUTOSERVE: '0' }, stdio: ['pipe', 'pipe', 'ignore'] });
    const waiting = new Map(); let buf = '', n = 0;
    server.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); waiting.get(m.id)?.(m.result ?? m.error); } catch { /* not a reply */ } } });
    const send = (method, params) => new Promise((resolve, reject) => { const id = ++n; waiting.set(id, resolve); setTimeout(() => reject(new Error(`${method} timed out`)), 20000).unref(); server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '1' } });
    server.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const before = dbFiles();
    for (const name of ['run_audit', 'query_audit', 'list_templates', 'detect_changes', 'suggest_pages', 'content_opportunities', 'triage_404s', 'recon_todos', 'keyword_list', 'fix_finding']) {
      const r = await send('tools/call', { name, arguments: { siteUrl: TYPO, ...(name === 'query_audit' || name === 'fix_finding' ? { check: 'missing-title' } : {}) } });
      ok(r.isError === true && /Nothing is stored/.test(r.content?.[0]?.text ?? ''), `${name} says nothing is stored`, JSON.stringify(r).slice(0, 200));
    }
    const report = await send('tools/call', { name: 'export_report', arguments: { siteUrl: TYPO } });
    ok(/No synced data/.test(report.content?.[0]?.text ?? ''), 'export_report says there is no data', JSON.stringify(report).slice(0, 200));
    const dash = await send('tools/call', { name: 'get_dashboard', arguments: { siteUrl: TYPO } });
    ok(/No synced data/.test(dash.content?.[0]?.text ?? ''), 'get_dashboard says there is no data', JSON.stringify(dash).slice(0, 200));
    ok(dbFiles() === before, 'none of them created a database', dbFiles());
  }

  console.log('cancelling');
  {
    const other = new JobManager({ dbPath: jobsDbPath(dataDir) }); // stands in for another process
    const [held, finish] = gate(), [heldMine, finishMine] = gate();
    const theirs = other.start('crawl', () => held, { scope: jobScopeFor(dataDir, SITE) });
    const mine = jobs.start('crux', () => heldMine, { scope: jobScopeFor(dataDir, SITE) });
    const listed = (await handlers.action_status({ siteUrl: SITE })).jobs;
    ok(listed.find(j => j.id === theirs)?.cancellable === false, "another process's job is not cancellable from here");
    ok(listed.find(j => j.id === mine)?.cancellable === true, 'our own job is');
    ok((await handlers.cancel_job({ id: theirs })).cancelled === false, 'and cancel_job says so');
    finish({}); finishMine({}); await new Promise(r => setTimeout(r, 50));
    other.close();
  }

  console.log('a domain watched in two countries');
  {
    const store = new PortfolioStore(dataDir);
    store.addWatched('rival.test', { locationCode: 2826, group: null });
    store.addWatched('rival.test', { locationCode: 2840, group: 'us' });
    store.close?.();
    const { watched } = await handlers.list_domains({});
    const opts = domainPickerOptions({ siteUrl: '', domain: 'rival.test', locationCode: 2840 }, { properties: [], others: [], watched }).filter(o => o.group === 'Watched');
    ok(opts.length === 2 && new Set(opts.map(o => o.value)).size === 2, 'each country is its own option', JSON.stringify(opts));
    ok(new Set(opts.map(o => o.label)).size === 2 && opts.some(o => /\(US, us\)/.test(o.label)), 'labelled with its country');
    ok(opts.filter(o => o.selected).length === 1 && opts.find(o => o.selected).value === 'd:rival.test|2840', 'the open one is selected');
    ok(opts.map(o => pickerHref(o.value)).includes('/dashboard?domain=rival.test&loc=2826'), 'and links to that country');
    for (const loc of [2826, 2840]) {
      const o = await handlers.get_domain_overview({ domain: 'rival.test', locationCode: loc });
      ok(o?.row?.locationCode === loc, `the overview for ${loc} is that country's`, JSON.stringify(o?.row?.locationCode));
    }
    const one = domainPickerOptions({ siteUrl: '', domain: 'solo.test' }, { properties: [], others: [], watched: [{ domain: 'solo.test', group: 'A', locationCode: 2826, country: 'GB' }] });
    ok(one.find(o => o.selected)?.value === 'd:solo.test' && one.find(o => o.selected)?.label === 'solo.test (A)', 'a domain watched once keeps its plain option');
    ok(pickerHref('__all') === '/?all=1' && pickerHref('p:sc-domain:a.test') === '/dashboard?siteUrl=sc-domain%3Aa.test', 'the other options link as before');
  }

  console.log('CSV');
  {
    for (const bad of ['=HYPERLINK("http://x")', '+cmd', '-2+3', '@SUM(A1)', '\t=1+1']) ok(csvCell(bad).startsWith(`"'`), `${JSON.stringify(bad)} is neutralised`, csvCell(bad));
    for (const [v, want] of [[-3.2, '"-3.2"'], ['-12%', '"-12%"'], ['+1,204', '"+1,204"'], ['plain "q"', '"plain ""q"""'], [null, '""'], ['https://a.test/', '"https://a.test/"']]) ok(csvCell(v) === want, `${JSON.stringify(v)} is kept`, csvCell(v));
  }
} catch (e) {
  fail++; console.log(`  FAIL probe threw :: ${e?.stack ?? e}`);
} finally {
  server?.kill(); jobs.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
