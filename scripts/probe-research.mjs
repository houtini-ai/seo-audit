// Research: every view priced, run and read against made-up DataForSEO answers (no network, no cost);
// the one-use quote; the paid gate and its ledger; grouping; and seed keyword to grouped list with a page.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { DataForSeoClient } from '../dist/core/DataForSeoClient.js';
import { PortfolioStore } from '../dist/core/PortfolioStore.js';
import { ensureSurfaceSchema } from '../dist/core/gscSurfaces.js';
import { dbPathFor } from '../dist/core/paths.js';
import { listLocalProperties, startDashboardServer, stopDashboardServer } from '../dist/core/webServer.js';
import { buildWebCallHandlers } from '../dist/core/webHandlers.js';
import { groupBy, wordOverlap, words } from '../dist/core/research/lists.js';
import { everywhere, likeness, readSerp, sharedResults, topIds } from '../dist/core/research/serp.js';
import { researchHandlers } from '../dist/core/research/service.js';
import { ResearchStore } from '../dist/core/research/store.js';
import { folderOf, gapKind, VIEWS, wordGroups } from '../dist/core/research/views.js';
import { fakeDataForSeo, serpItems } from './fixtures/research/fake-dataforseo.mjs';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 600)}`); } };
const err = async p => { try { await p; return ''; } catch (e) { return e.message; } };
globalThis.fetch = (f => (u, i) => (/^http:\/\/127\.0\.0\.1/.test(String(u)) ? f(u, i) : Promise.reject(new Error(`network: ${u}`))))(globalThis.fetch);

// The dashboard keeps its research database open for as long as it runs, and Windows will not delete an
// open file: the checks run in a child process, and this one clears up after it.
if (!process.env.PROBE_RESEARCH_DIR) {
  const d = mkdtempSync(path.join(os.tmpdir(), 'research-'));
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { stdio: 'inherit', env: { ...process.env, PROBE_RESEARCH_DIR: d } });
  rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  process.exit(r.status ?? 1);
}
const dir = process.env.PROBE_RESEARCH_DIR;
const site = 'sc-domain:myshoes.test';
{
  const a = new AuditDatabase(dbPathFor(dir, site)); a.upsertProperty(site, 'apex');
  a.db.prepare(`UPDATE property_meta SET last_synced_at = datetime('now')`).run();
  a.db.prepare(`INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status) VALUES ('c', 'https://myshoes.test', 'myshoes.test', 'completed')`).run();
  const page = a.db.prepare(`INSERT INTO pages (crawl_id, url, url_key, status_code, indexable, is_internal, title, h1) VALUES ('c', ?, ?, 200, ?, 1, ?, ?)`);
  for (const [p, t, i = 1] of [['/trail', 'Trail Running Shoes | My Shoes'], ['/shop', 'All products'], ['/old', 'Gone', 0]]) page.run(`https://myshoes.test${p}`, `https://myshoes.test${p}`, i, t, t);
  const day = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const gsc = a.db.prepare(`INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position, country, device) VALUES (?, ?, ?, ?, 1, ?, 0.1, ?, NULL, NULL)`);
  for (let d = 3; d < 40; d++) for (const [q, p, i, pos] of [['running shoes', '/shop', 20, 14], ['best running shoes', '/shop', 9, 8], ['waterproof running shoes', '/old', 5, 30]]) gsc.run(day(d), q, `https://myshoes.test${p}`, `https://myshoes.test${p}`, i, pos);
  ensureSurfaceSchema(a.db);
  for (let d = 3; d < 60; d++) a.db.prepare(`INSERT INTO gsc_surface_totals (surface, date, page, page_key, clicks, impressions) VALUES ('ai_web', ?, 'https://myshoes.test/trail', 'https://myshoes.test/trail', 1, 40)`).run(day(d));
  a.close();
}
const vendor = fakeDataForSeo({ fail: (p, n, b) => /explode/.test(JSON.stringify(b)) });
let connected = true;
const dfs = new DataForSeoClient('u', 'p', path.join(dir, 'dataforseo-cache.db'), 20, { fetchImpl: vendor.fetchImpl });
// The page-reading model and the Gemini reader are stand-ins too: no download, no key.
const score = async (q, l) => l.map(t => { const w = [...words(q)], p = words(t); const n = w.filter(x => p.has(x)).length / Math.max(1, w.length); return n > 0.9 ? 5 : n >= 0.5 ? 1 : -5; });
const h = { ...buildWebCallHandlers({ dataDir: () => dir, apiKeys: () => ({ dataforseo: true, majestic: false }), dfs: () => (connected ? dfs : null) }), ...researchHandlers({ dataDir: () => dir, dfs: () => (connected ? dfs : null), score, reader: () => async () => ({ findings: [] }), readPage: async () => ({ title: 'T', content: 'x'.repeat(200) }) }) };
const finish = async runId => { for (let i = 0; i < 400; i++) { const p = await h.research_progress({ runId }); if (p.state !== 'running') return p; await new Promise(r => setTimeout(r, 5)); } throw new Error('never finished'); };
const run = async (view, input, o = {}) => { const q = await h.research_quote({ view, input: { locationCode: 2840, ...input }, ...o }); if (q.saved) return { q, saved: q.saved }; const before = vendor.calls.length; const r = await h.research_run({ quoteId: q.quoteId }); const p = await finish(r.runId); return { q, p, calls: vendor.calls.length - before, r: p.resultId ? await h.research_result({ id: p.resultId }) : null }; };
const ledger = () => { const s = new PortfolioStore(dir); try { return s.db.prepare(`SELECT * FROM portfolio_run WHERE tier = 'research' ORDER BY id`).all(); } finally { s.close(); } };
const table = (r, id) => r.payload.tables.find(t => t.id === id);
const col = (t, k) => t.columns.findIndex(c => c.key === k);

// 1. Every view: quoted, run, and never dearer than quoted.
const kw = { keyword: 'Running  Shoes' }, dom = { domain: 'https://www.Example.com/shop' };
const INPUTS = { keyword: { ...kw, siteUrl: site, trends: true }, ideas: { ...kw, siteUrl: site }, questions: kw, serp: { ...kw, links: true, siteUrl: site, depth: '20' }, gap: { domain: 'myshoes.test', rivals: ['rival-a.test', 'www.rival-b.test'], limit: '100' }, domain: { ...dom, links: true }, competitors: dom, pages: dom, topics: { siteUrl: site }, features: { siteUrl: site, limit: '100', read: '10' }, next: { siteUrl: site }, facts: { siteUrl: site, pages: '3' }, aipages: { siteUrl: site }, followups: { siteUrl: site, keywords: ['running shoes'], runs: '3' }, aigaps: { siteUrl: site, keywords: ['running shoes'], reads: '3' } };
const got = {};
for (const v of VIEWS.filter(v => !['Audience', 'Stories and PR', 'Links', 'Search Console', 'Crawl', 'Connections', 'Site plan', 'By industry'].includes(v.group))) { // those have their own probe
  const x = got[v.id] = await run(v.id, INPUTS[v.id]);
  ok(`${v.id}: runs, costs no more than quoted, and makes the calls it listed`, x.p?.state === 'done' && x.p.spentUsd <= x.q.usd + 1e-9 && (v.free || x.q.usd === 0 ? x.calls === 0 : x.calls > 0), { usd: x.q?.usd, p: x.p });
  ok(`${v.id}: every row fits its columns`, x.r?.payload.tables.every(t => t.rows.every(r => r.length === t.columns.length)) && x.r.payload.facts.length > 0, x.r?.payload.tables.map(t => [t.id, t.columns.length, t.rows[0]?.length]));
}
ok('a view with no figures quotes its price line by line', got.gap.q.lines.length === 4 && Math.abs(got.gap.q.lines.reduce((s, l) => s + l.usd, 0) - got.gap.q.usd) < 1e-4, got.gap.q);

// 2. What the views say.
{
  const r = got.keyword.r, f = l => r.payload.facts.find(x => x.label === l)?.value;
  ok('overview: volume, the position in Search Console, and a sentence', f('Searches a month') > 0 && f('Your position') === 14 && /searches a month/.test(r.payload.verdict) && /You already rank 14/.test(r.payload.verdict), r.payload.verdict);
  ok('overview: months in order, and Trends', r.payload.charts.length === 2 && r.payload.charts[0].points.every((p, i, a) => !i || a[i - 1].x < p.x));
  const u = await run('keyword', { keyword: 'unknown thing', serp: false });
  ok('a keyword DataForSEO does not hold reads not measured, never 0', u.r.payload.facts[0].value === null && u.r.payload.verdict === null && u.r.payload.notes.some(n => /not the same as no searches/.test(n)), u.r?.payload);
  const t = table(got.ideas.r, 'ideas'), row = t.rows.find(x => x[0] === 'best running shoes');
  ok('ideas: one row a keyword, both sources marked, own position added', new Set(t.rows.map(x => x[0])).size === t.rows.length && t.rows.some(x => x[col(t, 'from')] === 'Both') && row[col(t, 'ownPosition')] === 8, row);
  ok('ideas: says how many more there are', got.ideas.r.payload.notes.some(n => /of the 4,210/.test(n)));
  ok('questions: the tree keeps which question opened which', got.questions.r.payload.tree.some(q => q.after) && table(got.questions.r, 'searches').rows.length > 0);
  ok('questions: only question searches were asked for', vendor.calls.some(c => JSON.stringify(c.body.filters ?? '').includes('regex')));
  const p = table(got.pages.r, 'pages');
  ok('pages: top keyword from the ranking list, a dash where unknown', p.rows.some(x => x[col(p, 'keyword')]) && p.rows[0][col(p, 'keyword')] === null && p.rows[0][col(p, 'folder')] === 'Home page', p.rows[0]);
  ok('pages: folders add up to the pages', table(got.pages.r, 'folders').rows.reduce((s, x) => s + x[1], 0) === p.rows.length && folderOf('https://x.test/a/b') === '/a/' && folderOf('https://x.test/a') === 'Top level');
  const c = table(got.competitors.r, 'competitors');
  ok('competitors: the site itself is left out, most shared first', !c.rows.some(x => x[0] === 'example.com') && c.rows[0][0] === 'big-store.test' && c.rows[0][2] === 46.4, c.rows[0]);
  ok('results page: site rank by site, and what Google hides is said', table(got.serp.r, 'results').rows[0][col(table(got.serp.r, 'results'), 'rank')] != null && got.serp.r.payload.notes[0].includes('hides most page addresses'));
  { const t = table(got.serp.r, 'results'), bare = table((await run('serp', { keyword: 'boots' })).r, 'results'); ok('yours: a plain No, and a dash only when no site was chosen', t.rows.every(x => x[col(t, 'yours')] === 'No') && bare.rows.every(x => x[col(bare, 'yours')] === null)); }
  ok('results page: not in the list reads so', got.serp.r.payload.facts[0].value === 'Not in the top 20');
}
// 3. The gap's four groups.
ok('missing: every rival ranks, you do not', gapKind('none', [3, 9]) === 'missing');
ok('one rival ranks, or one is not known: untapped, never missing', gapKind('none', [3, 'none']) === 'untapped' && gapKind('none', [3, null]) === 'untapped');
ok('weak: below every rival that ranks', gapKind(15, [3, 9]) === 'weak' && gapKind(15, [3, 'none']) === 'weak');
ok('above one rival: not weak', gapKind(5, [3, 9]) === 'shared');
ok('no rival ranks: in no group', gapKind(5, ['none', null]) === null);
{
  const g = got.gap.r, t = id => table(g, id).rows.map(r => r[0]);
  ok('gap: a keyword only one rival has is untapped', t('untapped').join() === 'waterproof trail shoes' && t('missing').includes('gait analysis') && t('weak').length === 2 && t('shared').join() === 'running socks', { u: t('untapped'), m: t('missing'), w: t('weak'), s: t('shared') });
  ok('gap: a whole list says "Not ranking"', table(g, 'untapped').rows[0].at(-1) === 'Not ranking');
}
// 4. Reading a results page.
{
  const p = readSerp({ tasks: [{ result: [{ items: serpItems('x') }] }] });
  ok('a hidden address: the site comes from the label, the address stays unknown', p.organic[0].host === 'shop-1.test' && p.organic[0].url === null);
  ok('an AI Overview with sources is read', p.ai.present && p.ai.read && p.ai.sources[0].host === 'runner.test');
  const e = readSerp({ tasks: [{ result: [{ items: [{ type: 'ai_overview', asynchronous_ai_overview: true, items: null, references: null }] }] }] });
  ok('one without is present but unread: nothing is known about citations', e.ai.present && !e.ai.read);
  ok('an empty reply is an empty page', readSerp({ tasks: [] }).organic.length === 0);
  const o = (url, host, title, position = 1) => ({ position, host, url, shownAs: host, title });
  const ids = (...x) => topIds({ organic: x });
  ok('same page by address, or by site and title when the address is hidden', sharedResults(ids(o('https://a.test/x?utm_source=g', 'a.test', 'A')), ids(o('https://www.a.test/x', 'a.test', 'B'))) <= 1 && sharedResults(ids(o(null, 'a.test', 'Best Shoes!')), ids(o('https://a.test/x', 'a.test', 'best shoes'))) === 1);
  ok('same title on another site, or another title on the same site, is another page', sharedResults(ids(o(null, 'a.test', 'Shoes')), ids(o(null, 'b.test', 'Shoes'))) === 0 && sharedResults(ids(o(null, 'a.test', 'Shoes')), ids(o(null, 'a.test', 'Boots'))) === 0);
  const giant = ids(o(null, 'wiki.test', 'Shoe'));
  ok('a page that ranks for everything is ignored, but not in a short list', everywhere(Array(6).fill(giant)).size === 1 && everywhere(Array(3).fill(giant)).size === 0);
  const pg = (...n) => n.map(x => [`p${x}`]), skip = new Set(['p1', 'p2', 'p3', 'p4', 'p5']);
  ok('three results in common are enough, unless they rank everywhere', likeness(pg(6, 7, 8), pg(6, 7, 8), 3, skip) > 0 && likeness(pg(1, 2, 3, 9), pg(1, 2, 3, 8), 3, skip) === 0 && likeness(pg(6, 7), pg(6, 7), 3, skip) === 0);
  ok('half the page in common is enough even then: one narrow topic stays together', likeness(pg(1, 2, 3, 4, 5, 9), pg(1, 2, 3, 4, 5, 8), 4, skip) === 5);
}
// 5. Grouping.
{
  const like = { ab: 3, bc: 3 }, s = (x, y) => like[[x, y].sort().join('')] ?? 0;
  ok('no chains: a-b and b-c do not put a with c', JSON.stringify(groupBy(['a', 'b', 'c'], s)) === '[["a","b"],["c"]]');
  ok('nothing alike: each on its own', groupBy(['a', 'b'], () => 0).length === 2);
  ok('plurals are one word, "for" is none', wordOverlap(words('running shoes for men'), words('running shoe men')) === 1 && wordOverlap(words('dress'), words('dres')) === 0);
  const g = wordGroups(['trail shoes', 'trail shoe men', 'wet trail shoes', 'red shoes'], 'shoes');
  ok('a word shared by three keywords names a group; a rare one does not', g('trail shoes') === 'trail' && g('red shoes') === null);
}
// 6. Money.
{
  const led = ledger();
  ok('every paid run is in the ledger, closed, with what it cost', led.length === 13 && led.every(l => l.status === 'completed' && l.spent_usd > 0 && l.spent_usd <= l.quoted_usd + 1e-9), led.map(l => [l.note, l.status, l.spent_usd, l.quoted_usd]));
  const n = vendor.calls.length, again = await run('ideas', INPUTS.ideas);
  ok('asked before: the saved answer, no price and no call', again.saved?.id === got.ideas.r.id && vendor.calls.length === n);
  const q = await h.research_quote({ view: 'ideas', input: { keyword: 'hats' } });
  ok('a price alone spends nothing', vendor.calls.length === n && q.usd > 0);
  const two = await Promise.allSettled([h.research_run({ quoteId: q.quoteId }), h.research_run({ quoteId: q.quoteId })]);
  ok('one price, one run: a second click is refused', two.filter(x => x.status === 'fulfilled').length === 1 && /out of date/.test(two.find(x => x.status === 'rejected')?.reason.message));
  await finish(two.find(x => x.status === 'fulfilled').value.runId);
  ok('no price, or a made-up one: refused', /out of date/.test(await err(h.research_run({}))) && /out of date/.test(await err(h.research_run({ quoteId: 'f'.repeat(32) }))));
  const f = await run('ideas', INPUTS.ideas, { fresh: true });
  ok('new figures are asked for anew, and replace the saved ones', f.calls === 2 && f.r.id === got.ideas.r.id && f.r.costUsd > 0, f.p);
  const boom = await run('keyword', { keyword: 'explode', serp: false });
  ok('a failed run says so and its ledger row is closed', boom.p.state === 'failed' && /made-up failure/.test(boom.p.error) && ledger().at(-1).status === 'failed', boom.p);
  connected = false;
  const off = await h.research_quote({ view: 'ideas', input: { keyword: 'gloves' } });
  ok('not connected: priced, but not run', off.connected === false && /not connected/.test(await err(h.research_run({ quoteId: off.quoteId }))));
  connected = true;
  const s = new PortfolioStore(dir); s.db.prepare(`INSERT INTO portfolio_run (started_at, tier, trigger, quoted_usd, status, spent_usd) VALUES (?, 'weekly', 'manual', 0, 'completed', 5)`).run(new Date().toISOString());
  const cols = s.db.prepare('PRAGMA table_info(portfolio_schedule)').all().map(c => c.name); s.close();
  ok('the schedule table the cap lives in is still there', cols.length > 0, cols);
}
ok('bad input is refused before a price', /Type a keyword/.test(await err(h.research_quote({ view: 'ideas', input: { keyword: '  ' } }))) && /not a domain/.test(await err(h.research_quote({ view: 'domain', input: { domain: 'nonsense' } }))) && /at least one competitor/.test(await err(h.research_quote({ view: 'gap', input: { domain: 'a.com', rivals: ['a.com'] } }))) && /Up to 4/.test(await err(h.research_quote({ view: 'gap', input: { domain: 'a.com', rivals: ['b.com', 'c.com', 'd.com', 'e.com', 'f.com'] } }))));
ok('a site or country the console does not know is refused', /not in the console/.test(await err(h.research_quote({ view: 'topics', input: { siteUrl: 'sc-domain:other.test' } }))) && /country/.test(await err(h.research_quote({ view: 'ideas', input: { ...kw, locationCode: 1 } }))));
{ const q = await h.research_quote({ view: 'ideas', input: { keyword: 'belts', limit: '999999' } }); ok('a size that is not on the form falls back to the smallest', Math.abs(q.usd - 0.048) < 1e-6, q.usd); }

// 7. Seed keyword to a grouped list with a page for each group.
{
  const seed = ['running shoes', 'best running shoes', 'womens running shoes', 'trail running shoes', 'waterproof running shoes', 'how to choose running shoes', 'why do running shoes'];
  const a = await h.research_list_add({ name: 'Shoes', siteUrl: site, locationCode: 2840, resultId: got.ideas.r.id, keywords: seed });
  ok('saved from a result, with its figures', a.added === 7 && (await h.research_list({ id: a.listId })).keywords.some(k => k.volume > 0), a);
  ok('saving again adds nothing', (await h.research_list_add({ listId: a.listId, keywords: ['Running Shoes', 'hats'] })).already === 1);
  await h.research_list_edit({ id: a.listId, edit: { remove: ['hats'] } });
  const words1 = await h.research_list_group({ id: a.listId });
  ok('grouping by wording is free and places every keyword', words1.list.groupedBy === 'words' && words1.keywords.every(k => k.clusterId != null));
  const q = await h.research_list_quote({ id: a.listId, job: 'group' });
  ok('grouping by results: priced by the pages not yet held', Math.abs(q.usd - 6 * 0.004) < 1e-9 && /6 keywords/.test(q.lines[0].label), q); // the overview above already read one of the seven
  const p = await finish((await h.research_run({ quoteId: q.quoteId })).runId), d = await h.research_list({ id: a.listId });
  const of = k => d.clusters.find(c => c.id === d.keywords.find(x => x.keyword === k)?.clusterId);
  ok('searches with the same results are together, others apart', p.state === 'done' && d.clusters.length === 3 && of('running shoes') === of('best running shoes') && of('trail running shoes') === of('waterproof running shoes') && of('running shoes') !== of('trail running shoes'), d.clusters);
  ok('a group gets the page Google already shows', of('running shoes').page === 'https://myshoes.test/shop' && of('running shoes').basis === 'ranking', of('running shoes'));
  ok('or the page whose title says it, never one the crawl found closed', of('trail running shoes').page === 'https://myshoes.test/trail' && !of('trail running shoes').choices.some(c => /old/.test(c.page)), of('trail running shoes'));
  ok('or a new page', of('how to choose running shoes').page === null && of('how to choose running shoes').basis === 'new');
  const again = await h.research_list_quote({ id: a.listId, job: 'group', strict: true });
  ok('grouping again, tighter, reuses the stored pages for free', again.usd === 0);
  const c = of('how to choose running shoes');
  const e = await h.research_list_edit({ id: a.listId, edit: { assign: { clusterId: c.id, page: 'https://myshoes.test/guide' } } });
  ok('the user can choose the page', e.clusters.find(x => x.id === c.id).basis === 'yours');
  await finish((await h.research_run({ quoteId: again.quoteId })).runId);
  ok('and it survives grouping again', (await h.research_list({ id: a.listId })).clusters.some(x => x.page === 'https://myshoes.test/guide' && x.basis === 'yours'));
  ok('a page must be an address', /full page address/.test(await err(h.research_list_edit({ id: a.listId, edit: { assign: { clusterId: (await h.research_list({ id: a.listId })).clusters[0].id, page: 'javascript:alert(1)' } } }))));
  const t = await h.research_list_edit({ id: a.listId, edit: { tag: { keywords: ['running shoes'], tag: 'Soon', on: true } } });
  ok('tags go on and come off', t.keywords.find(k => k.keyword === 'running shoes').tags.join() === 'Soon' && (await h.research_list_edit({ id: a.listId, edit: { tag: { keywords: ['running shoes'], tag: 'soon', on: false } } })).keywords.every(k => !k.tags.length));
  const m = await h.research_list_quote({ id: a.listId, job: 'measure' }), mp = await finish((await h.research_run({ quoteId: m.quoteId })).runId);
  ok('new figures for the list', mp.state === 'done' && (await h.research_list({ id: a.listId })).keywords.every(k => k.volume > 0), mp);
  ok('a deleted list is gone with its keywords', (await h.research_list_delete({ id: a.listId })).deleted && /no longer exists/.test(await err(h.research_list({ id: a.listId }))));
  const s = new ResearchStore(dir); ok('nothing is left behind', s.db.prepare('SELECT (SELECT COUNT(*) FROM research_keyword) + (SELECT COUNT(*) FROM research_cluster) n').get().n === 0); s.close();
}
ok('the research database is not mistaken for a site', listLocalProperties(dir).length === 1, listLocalProperties(dir));

// 8. Over HTTP: only this dashboard's own page can spend.
{
  const { url } = await startDashboardServer({ dataDir: () => dir, uiHtml: () => '<head></head>', call: h, port: 0 });
  const post = (name, args, headers = {}) => fetch(`${url.replace(/\/$/, '')}/api/call`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ name, arguments: args }) });
  const own = { origin: new URL(url).origin }, q = (await (await post('research_quote', { view: 'ideas', input: { keyword: 'socks' } })).json()).structuredContent, n = vendor.calls.length;
  ok('no Origin: a paid run is refused', (await post('research_run', { quoteId: q.quoteId })).status === 403);
  ok('another site: refused', (await post('research_run', { quoteId: q.quoteId }, { origin: 'https://evil.test' })).status === 403 && vendor.calls.length === n);
  const r = (await (await post('research_run', { quoteId: q.quoteId }, own)).json()).structuredContent;
  ok('its own page: runs', (await finish(r.runId)).state === 'done');
  ok('Research has its own address', (await (await fetch(`${url.replace(/\/$/, '')}/research`)).text()).includes('"view":"research"'));
  await stopDashboardServer();
}
// 9. Replies with the shape of real ones, invented sites (scripts/fixtures/research/live-2026-12-22.json).
{
  const live = JSON.parse(readFileSync(new URL('./fixtures/research/live-2026-12-22.json', import.meta.url), 'utf8'));
  const KEY = { 'keyword_overview/live': () => 'keyword_overview', 'keyword_suggestions/live': b => (JSON.stringify(b.filters).includes('regex') ? 'question_searches' : 'keyword_suggestions'), 'keyword_ideas/live': () => 'keyword_ideas', 'domain_intersection/live': b => (!b.intersections ? 'gap_only_them' : /loudbadger/.test(b.target1) ? 'gap_both_none' : 'gap_both'), 'live/advanced': () => 'results_page', 'explore/live': () => 'trends' };
  const asked = [];
  const real = new DataForSeoClient('u', 'p', path.join(dir, 'live-cache.db'), 20, { fetchImpl: async (u, i) => {
    const p = new URL(u).pathname, [b] = JSON.parse(i.body), f = live[KEY[Object.keys(KEY).find(k => p.endsWith(k))](b)];
    asked.push({ f, b }); return new Response(JSON.stringify({ status_code: 20000, cost: f.cost, tasks: [{ status_code: 20000, cost: f.cost, result: [f.result] }] })); } });
  const lh = buildWebCallHandlers({ dataDir: () => dir, apiKeys: () => ({ dataforseo: true, majestic: false }), dfs: () => real });
  const go = async (view, input) => { const q = await lh.research_quote({ view, fresh: true, input: { locationCode: 2840, siteUrl: site, ...input } }), { runId } = await lh.research_run({ quoteId: q.quoteId }); let p; do { p = await lh.research_progress({ runId }); await new Promise(r => setTimeout(r, 5)); } while (p.state === 'running'); if (p.state === 'failed') throw new Error(p.error); return { usd: q.usd, spent: p.spentUsd, p: (await lh.research_result({ id: p.resultId })).payload }; };
  const tab = (r, id) => r.p.tables.find(t => t.id === id), at = (t, k) => t.columns.findIndex(c => c.key === k);
  const kw = 'technical seo audit', o = await go('keyword', { keyword: kw, trends: true }), i = await go('ideas', { keyword: kw }), q = await go('questions', { keyword: kw });
  const g = await go('gap', { domain: 'myguides.example', rivals: ['cragfen.example'] }), none = await go('gap', { domain: 'myguides.example', rivals: ['loudbadger.example'] });
  ok('live: the overview reads volume, difficulty and intent', o.p.facts[0].value === 1000 && o.p.facts[1].value === 72 && o.p.facts[2].value === 'To compare', o.p.facts);
  ok('live: Trends keeps the weeks it could not measure, in their place', o.p.charts[1].points.length === 262 && o.p.charts[1].points.filter(x => x.y === null).length === 156 && o.p.charts[1].points.findIndex(x => x.y === 100) === 176, o.p.charts[1].points.length);
  const ai = tab(o, 'ai');
  ok('live: every source the AI Overview names is shown, matched to a site only when the page itself ties them', ai.rows.length === 12 && ai.rows.some(r => r[0] === 'Ploverlin' && r[1] === 'ploverlin.example') && ai.rows.some(r => r[0] === 'Ledge' && r[1] === null), ai.rows);
  ok('live: on a page Google altered, not being cited is unknown, never No', /altered/.test(ai.about) && ai.rows.every(r => r[at(ai, 'yours')] !== 'No'));
  ok('live: a view count is not shown as a page address', !tab(o, 'results').rows.some(r => /views/.test(String(r[at(tab(o, 'results'), 'page')]))));
  ok('live: ideas and questions are read', tab(i, 'ideas').rows.length >= 3 && tab(q, 'searches').rows.length === 3 && q.p.tree.some(x => x.after));
  ok('live: a gap keyword has both positions', [...tab(g, 'weak').rows, ...tab(g, 'shared').rows].length === 3 && tab(g, 'missing').rows.length === 3 && [...tab(g, 'weak').rows, ...tab(g, 'shared').rows].every(r => typeof r.at(-1) === 'number' && typeof r.at(-2) === 'number'), g.p.tables.map(t => t.rows.length));
  ok('live: sharing no keywords is an empty list, not an unknown one', tab(none, 'weak').rows.length === 0 && !none.p.notes.some(n => /share with loudbadger/.test(n)));
  ok('live: what was charged was never above the quote', [o, i, q, g, none].every(r => r.spent > 0 && r.spent <= r.usd + 1e-9), [o, i, q, g, none].map(r => [r.usd, r.spent]));
  ok('live: the requests are the ones the real service accepted', asked.every(({ f, b }) => Object.keys(b).every(k => k in f.request)), asked.filter(({ f, b }) => !Object.keys(b).every(k => k in f.request)).map(x => x.b));
  // Google gives machines a page of made-up rankings: grouped on those, one topic falls apart.
  const { readSerp, topIds, likeness } = await import('../dist/core/research/serp.js'), { groupBy } = await import('../dist/core/research/lists.js');
  const two = JSON.parse(readFileSync(new URL('./fixtures/research/live-grouping-2026-12-22.json', import.meta.url), 'utf8'));
  const groups = set => groupBy(Object.entries(set).map(([k, items]) => ({ k, ids: topIds(readSerp({ tasks: [{ result: [{ items }] }] })) })), (x, y) => likeness(x.ids, y.ids, 3, new Set())).map(x => x.map(y => y.k).sort().join(', ')).sort();
  ok('live: three searches one page answers are grouped, two others are not', groups(two.repaired).join(' / ') === 'best local coding model, best local llm for coding, local llm for coding / best mini pc for ai / vllm benchmark', groups(two.repaired));
  ok('live: on the altered pages they fall apart, which is why every page read is repaired', groups(two.altered).length > groups(two.repaired).length && vendor.calls.filter(x => x.path.endsWith('organic/live/advanced')).every(x => x.body.resolve_poisoned_results === true), groups(two.altered));
  const store = JSON.stringify(live); ok('live: no account detail is in the saved replies', !/offset_token|"aid"|"id":/.test(store));
  real.close();
}
dfs.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
