/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Runs the probe scripts, several at a time, and reports every one that fails.
//   npm run test:probes                    all of them
//   npm run test:probes -- excel web       only these
//   SAC_PROBE_JOBS=2 npm run test:probes   how many at a time (default: the processors, 6 at most)
// Each probe has temporary folders of its own and asks the system for a free port, so they can share a computer.
// A new probe goes in SUITE, or in BY_HAND when it needs keys, the network or real data: the run fails until it is in one.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';

/** They time things, so they get the computer to themselves, after the rest. */
const ALONE = ['reply-latency', 'responsive'];
const SUITE = [
  // The slowest first, so none is left running by itself at the end.
  'ratelimit', 'runner', 'render-divergence', 'sources', 'provenance', 'audit-guard', 'startup-hints', 'signals',
  'stories', 'features', 'web', 'runner-stopped', 'audience', 'smoke', 'jobs', 'fts',
  'review-0-15', 'summary', 'gsc-rows', 'brand', 'redirects', 'ecommerce', 'gsc-storage', 'hreflang',
  'assets', 'soft404', 'dashboard-rules', 'dashboard-container', 'audit-size', 'priority-calibration', 'a11y-rollup', 'data-storage',
  'regrouped-deltas', 'portfolio', 'portfolio-tracking', 'ai-panel', 'ssrf', 'schema-parsing', 'quick-wins', 'page-totals', 'query-totals',
  'destructive-confirm', 'collection', 'crawl-rules', 'db-management', 'audit-engine', 'dfs-client', 'ai-search', 'plugin-options',
  'crawl-explorer', 'accuracy', 'paid-gate', 'site-profile', 'research', 'next', 'site-plan', 'merchant',
  'industry', 'industry-views', 'links-from-others', 'search-history', 'crawl-workflow', 'schedule', 'connections', 'keys',
  'excel', 'review',
];
const BY_HAND = [
  'crawl', 'gsc', 'fixfinding', 'schema', 'schema-rules', 'extract', 'crawl-local', 'checks-v2',
  'integrity', 'probeurls', 'triage404', 'external', 'blocking', 'extract2', 'charset', 'a11y',
  'neardup', 'backlinks', 'dfs-labs', 'dfs-datefrom', '6a', 'priority', 'templates', '6b',
  '6c', '6d', 'migrate', 'boot', 'drift-fixes', 'majestic',
];
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;
const known = [...SUITE, ...ALONE, ...BY_HAND], all = ['smoke', ...Object.keys(pkg).filter(k => k.startsWith('probe:')).map(k => k.slice(6))];
const script = n => (n === 'smoke' ? n : `probe:${n}`);
const wrong = [...all.filter(n => !known.includes(n)).map(n => `${n} is in package.json but not in run-probes.mjs`), ...known.filter(n => !all.includes(n)).map(n => `${n} is in run-probes.mjs but not in package.json`), ...known.filter((n, i) => known.indexOf(n) !== i).map(n => `${n} is listed twice`)];
const asked = process.argv.slice(2).map(n => n.replace(/^probe[:-]/, ''));
wrong.push(...asked.filter(n => !all.includes(n)).map(n => `there is no probe called ${n}`));
if (wrong.length) { console.error(wrong.join('\n')); process.exit(1); }

const LIMIT_MS = 240_000, failed = [], times = [], t0 = Date.now();
const secs = ms => `${(ms / 1000).toFixed(1)} s`;
const run = name => new Promise(done => {
  const began = Date.now(); let out = '', late = false;
  const [cmd, ...args] = pkg[script(name)].split(' ');
  const child = spawn(cmd === 'node' ? process.execPath : cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, LIMIT_MS);
  for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', d => { out += d; });
  child.on('error', e => { out += String(e); });
  child.on('close', code => {
    clearTimeout(timer); const ms = Date.now() - began; times.push([name, ms]);
    if (code !== 0) { failed.push({ name, out, why: late ? `still running after ${secs(LIMIT_MS)}` : `exit code ${code}` }); console.log(`FAILED ${name} (${secs(ms)})`); } else console.log(`ok     ${name} (${secs(ms)})`);
    done();
  });
});
const pool = async (names, n) => { const q = [...names]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await run(q.shift()); })); };

const wanted = l => (asked.length ? l.filter(n => asked.includes(n)) : l), atOnce = Math.max(1, Number(process.env.SAC_PROBE_JOBS) || Math.min(6, os.availableParallelism()));
await pool([...wanted(SUITE), ...BY_HAND.filter(n => asked.includes(n))], atOnce);
await pool(wanted(ALONE), 1);

for (const f of failed) {
  const lines = f.out.trimEnd().split('\n'), bad = lines.filter(l => /FAIL|✗|not ok|Error/i.test(l)).slice(0, 25);
  console.log(`\n===== ${f.name}: ${f.why} =====\n${bad.join('\n')}\n----- the end of its output -----\n${lines.slice(-25).join('\n')}`);
}
const slow = [...times].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, ms]) => `${n} ${secs(ms)}`).join(', ');
console.log(`\n${times.length} probes, ${atOnce} at a time, ${secs(Date.now() - t0)}. Slowest: ${slow}.`);
if (failed.length) { console.log(`${failed.length} FAILED: ${failed.map(f => f.name).join(', ')}`); process.exit(1); }
console.log('All passed.');
