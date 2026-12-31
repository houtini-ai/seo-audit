// The one gate for paid DataForSEO work: quote first, refuse over the budget, run only on a yes.
// The four chat tools are driven through the real server with a fetch that fails the probe if it is
// called, so "nothing spent" is measured, not assumed. No network, no cost.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(os.tmpdir(), 'paid-gate-'));
process.env.SAC_DATA_DIR = dir;
process.env.DATAFORSEO_USERNAME = 'gate-user';
process.env.DATAFORSEO_PASSWORD = 'probe-pass-1';
delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
delete process.env.SAC_JOB_RUNNER;
let network = 0;
globalThis.fetch = async (u) => { network++; throw new Error(`network call to ${u}`); };

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)}`); } };

const { decidePaid, readBudget, withLedger } = await import('../dist/core/paidGate.js');
const { itemsOf, firstResult, resultsOf } = await import('../dist/core/dfsTypes.js');
const { DataForSeoClient } = await import('../dist/core/DataForSeoClient.js');
const { PortfolioStore } = await import('../dist/core/PortfolioStore.js');
const { AuditDatabase } = await import('../dist/core/AuditDatabase.js');
const { dbPathFor } = await import('../dist/core/paths.js');

// 1. The decision.
const free = { cap: null, spent: 0 }, tight = { cap: 1, spent: 0.95 };
ok('no yes: ask', decidePaid({ quoteUsd: 0.01, budget: free }).action === 'ask');
ok('no yes and over budget: still ask, so the price is shown', decidePaid({ quoteUsd: 5, budget: tight }).action === 'ask');
ok('overBudget alone is not a yes', decidePaid({ quoteUsd: 5, overBudget: true, budget: tight }).action === 'ask');
ok('a yes with no cap runs', decidePaid({ quoteUsd: 5, confirm: true, budget: free }).action === 'run');
ok('a yes over the cap is refused', decidePaid({ quoteUsd: 0.06, confirm: true, budget: tight }).action === 'over-budget');
ok('money promised to a run still going counts', decidePaid({ quoteUsd: 0.06, confirm: true, budget: { cap: 1, spent: 0.5, promised: 0.45 } }).action === 'over-budget' && decidePaid({ quoteUsd: 0.05, confirm: true, budget: { cap: 1, spent: 0.5, promised: 0.45 } }).action === 'run');
ok('exactly at the cap runs, and keeps the cap for the run', (d => d.action === 'run' && d.budgetUsd === 1)(decidePaid({ quoteUsd: 0.05, confirm: true, budget: tight })));
ok('a yes to going over runs with no cap', (d => d.action === 'run' && d.budgetUsd === null)(decidePaid({ quoteUsd: 5, confirm: true, overBudget: true, budget: tight })));
ok('a cap of 0 refuses everything paid', decidePaid({ quoteUsd: 0.01, confirm: true, budget: { cap: 0, spent: 0 } }).action === 'over-budget');
for (const bad of [NaN, Infinity, -1, undefined]) {
  let threw = false; try { decidePaid({ quoteUsd: bad, confirm: true, budget: free }); } catch { threw = true; }
  ok(`a price of ${bad} never runs`, threw);
}

// 2. Typed reads of a reply.
ok('items, first result, results', itemsOf({ tasks: [{ result: [{ items: [{ a: 1 }, null] }] }] }).length === 1 && firstResult({ tasks: [{ result: [{ x: 2 }] }] }).x === 2 && resultsOf({ tasks: [{ result: [1, 2] }] }).length === 2);
ok('an empty or null reply gives an empty list, never a crash', itemsOf({ tasks: [] }).length === 0 && itemsOf({ tasks: [{ result: null }] }).length === 0 && itemsOf({ tasks: [{ result: [{ items: null }] }] }).length === 0 && firstResult({ tasks: [{}] }) === null && resultsOf({ tasks: [{ result: null }] }).length === 0);

// 3. The ledger, with a fake vendor.
ok('no portfolio yet: no cap, nothing spent', readBudget(dir).cap === null && readBudget(dir).spent === 0);
const store = new PortfolioStore(dir);
{
  let n = 0;
  const dfs = new DataForSeoClient('u', 'p', path.join(dir, 'c.db'), 20, { fetchImpl: async () => {
    if (++n === 3) return new Response('{"status_code":50000,"status_message":"down"}', { status: 500 });
    return new Response(JSON.stringify({ status_code: 20000, cost: 0.02, tasks: [{ status_code: 20000, result: [{ items: [] }] }] }));
  } });
  const call = async (spend, x) => { const r = await dfs.call('/v3/x', [{ x }]); spend(r.cost, r.cached); };
  const r = await withLedger(store.db, { tier: 'probe', quotedUsd: 0.04, note: 'two calls' }, async s => { await call(s, 1); await call(s, 1); });
  ok('a cached answer costs nothing in the ledger', Math.abs(r.spentUsd - 0.02) < 1e-9 && r.cacheHits === 1, r);
  const e = await withLedger(store.db, { tier: 'probe', quotedUsd: 0.04, note: 'fails half way' }, async s => { await call(s, 2); await call(s, 3); }).catch(x => x);
  const last = store.db.prepare('SELECT * FROM portfolio_run ORDER BY id DESC LIMIT 1').get();
  ok('money spent before a failure is still recorded, and the row is closed', e instanceof Error && last.status === 'failed' && Math.abs(last.spent_usd - 0.02) < 1e-9 && !!last.finished_at, last);
  ok('the budget reads the ledger', Math.abs(readBudget(dir).spent - 0.04) < 1e-9, readBudget(dir));
  dfs.close();
}

// 4. The four tools through the real server.
const site = 'sc-domain:example.com';
{ const a = new AuditDatabase(dbPathFor(dir, site)); a.upsertProperty(site, 'apex'); a.db.prepare(`UPDATE property_meta SET last_synced_at = datetime('now')`).run(); a.close(); }
const { createServer } = await import('../dist/server.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
const { server } = createServer();
const client = new Client({ name: 'probe', version: '1' });
const [a, b] = InMemoryTransport.createLinkedPair();
await Promise.all([server.connect(a), client.connect(b)]);
const call = (name, args) => client.callTool({ name, arguments: args });
await call('track_keywords', { action: 'add', keywords: ['running shoes'] });
await call('ai_prompt_panel', { action: 'add', prompts: ['Which running shoes last longest?'] });
const TOOLS = [
  ['portfolio', { action: 'suggest', domain: 'example.com' }],
  ['refresh_portfolio', { tier: 'weekly' }],
  ['track_keywords', { action: 'check' }],
  ['ai_prompt_panel', { action: 'run' }],
];
const runs = () => store.db.prepare('SELECT COUNT(*) n FROM portfolio_run').get().n;
const before = runs();
for (const [name, args] of TOOLS) {
  const r = await call(name, { ...args, confirm: false });
  const t = r.content[0].text;
  ok(`${name}: gives the price alone when asked for it`, !r.isError && r.structuredContent.confirmed === false && r.structuredContent.quote.usd > 0 && /nothing has been spent/.test(t), t);
}
store.db.prepare(`INSERT INTO portfolio_schedule (id, enabled, budget_usd_month) VALUES (1, 1, 0.041)`).run();
for (const [name, args] of TOOLS) {
  const q = (await call(name, { ...args, confirm: false })).content[0].text;
  ok(`${name}: the quote shows the budget in dollars`, /Budget: \$0\.041\/month, \$0\.0400 spent/.test(q), q);
  const r = await call(name, args);
  const t = r.content[0].text;
  ok(`${name}: asking for it over the cap is refused in dollars`, r.structuredContent?.overBudget === true && /would exceed the \$0\.041 monthly budget/.test(t), t);
}
ok('nothing ran, nothing was fetched', runs() === before && network === 0, { runs: runs(), before, network });
// The cap is the user's limit on every paid lookup: switching the schedule off leaves it in force.
store.db.prepare('UPDATE portfolio_schedule SET enabled = 0').run();
ok('with the schedule off, the cap still holds', (await call('portfolio', { action: 'suggest', domain: 'example.com' })).structuredContent?.overBudget === true && network === 0);
// With the cap removed it does reach the vendor: the gate is what held it, not a broken tool.
store.db.prepare('DELETE FROM portfolio_schedule').run();
await call('portfolio', { action: 'suggest', domain: 'example.com' });
ok('with the cap removed, asking runs it', network === 1 && runs() === before + 1, { network, runs: runs() });

store.close();
await client.close();
try { rmSync(dir, { recursive: true, force: true }); } catch { /* the server still holds a handle on Windows */ }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
