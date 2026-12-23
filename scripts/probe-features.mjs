// Search features: the registry, who holds a feature, what a page is missing, the "Features to win" view
// (made-up DataForSEO answers, no network) and Search Console's result types.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { DataForSeoClient } from '../dist/core/DataForSeoClient.js';
import { appearanceTotals, syncAppearance } from '../dist/core/gscAppearance.js';
import { GscClient } from '../dist/core/GscClient.js';
import { dbPathFor } from '../dist/core/paths.js';
import { buildWebCallHandlers } from '../dist/core/webHandlers.js';
import { words } from '../dist/core/research/lists.js';
import { readSerp } from '../dist/core/research/serp.js';
import { anyOurs, appearanceName, ENDED_FEATURES, featureEntries, featureName, isOurs, missingFor, pageFacts, serpFeature, SERP_FEATURES } from '../dist/core/serpFeatures.js';
import { computeSerpFootprint } from '../dist/core/serpFootprint.js';
import { fakeDataForSeo } from './fixtures/research/fake-dataforseo.mjs';

if (!process.env.PROBE_FEATURES_DIR) {
  const d = mkdtempSync(path.join(os.tmpdir(), 'features-'));
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { stdio: 'inherit', env: { ...process.env, PROBE_FEATURES_DIR: d } });
  rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  process.exit(r.status ?? 1);
}
let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 700)}`); } };
const dir = process.env.PROBE_FEATURES_DIR, site = 'sc-domain:myshoes.test';

// 1. The registry.
ok('every feature is listed once, with a name and a way to win or a reason not to', new Set(SERP_FEATURES.map(f => f.type)).size === SERP_FEATURES.length && SERP_FEATURES.every(f => f.label && f.how));
ok('a feature nobody has listed still reads as words', featureName('brand_new_thing') === 'Brand new thing' && serpFeature('brand_new_thing') === undefined);
ok('no ended feature is offered as something to win', ENDED_FEATURES.every(e => !SERP_FEATURES.some(f => f.label === e.label)));
const fp = computeSerpFootprint('x.test', null, [{ keyword: 'a', position: 3, searchVolume: 10, serpFeatures: ['organic', 'ai_overview', 'images', 'perspectives'] }]);
ok('the results-page chart takes its names from the registry and leaves out what is on every page', fp.features.map(f => f.label).sort().join() === 'AI Overview,What people are saying', fp.features);

// 2. Whose it is.
const E = featureEntries([
  { type: 'video', items: [{ source: 'YouTube · Fanatec', title: 'A', url: 'https://www.youtube.com/watch?v=1' }] },
  { type: 'images', items: [{ alt: 'B', url: 'https://www.sparcousa.com/x' }] },
  { type: 'popular_products', items: [{ title: 'C', seller: 'Big Shop', domain: 'www.google.com', url: 'https://www.google.com/search?ibp=1' }] },
  { type: 'perspectives', items: [{ title: 'D '.repeat(200), source: 'r/Accounting', domain: 'google.com', url: 'https://google.com/goto?url=abc' }] },
  { type: 'people_also_ask', items: [{ title: 'Q?', expanded_element: [{ type: 'people_also_ask_ai_overview_expanded_element', items: null, references: null }] }] },
  { type: 'organic', url: 'https://a.test/' }, { type: 'related_searches', items: ['z'] },
]);
ok('entries name the site and who posted it, and never Google itself', JSON.stringify(E.map(e => [e.host, e.by])) === '[["youtube.com","Fanatec"],["sparcousa.com",null],[null,"Big Shop"],["reddit.com","r/Accounting"],[null,null]]', E);
ok('a long post is cut short, and says so', E[3].title.length === 120 && E[3].title.endsWith('...'));
ok('yours by address, by channel name, and never by part of a name', isOurs({ host: 'shop.sparcousa.com', by: null }, 'sparcousa.com', []) === true && isOurs(E[0], 'x.test', ['fanatec']) === true && isOurs({ host: 'youtube.com', by: 'Fanatec Fans' }, 'x.test', ['Fanatec']) === null && isOurs({ host: 'youtube.com', by: 'Moza' }, 'x.test', ['Fanatec']) === false && isOurs({ host: 'youtube.com', by: 'Moza' }, 'x.test', []) === null && isOurs({ host: 'notsparcousa.com', by: null }, 'sparcousa.com', []) === false);
ok("a channel can't be told apart until the brand names are known", isOurs(E[0], 'x.test', []) === null && isOurs(E[4], 'x.test', ['A']) === null);
ok('one of yours is yes, one unknown is unknown, all others is no', anyOurs([false, null, true]) === true && anyOurs([false, null]) === null && anyOurs([false, false]) === false && anyOurs([]) === null);
const live = JSON.parse(readFileSync(new URL('./fixtures/research/live-2026-12-22.json', import.meta.url), 'utf8'));
const real = Object.values(live).filter(f => f.result?.items?.some(i => i.type === 'organic')).map(f => readSerp({ tasks: [{ result: [f.result] }] }));
ok('real pages: no entry is credited to Google', real.length > 0 && real.every(p => p.shown.every(e => !/google/.test(e.host ?? ''))), real[0]?.shown);

// 3. What a page is missing.
const page = o => pageFacts({ page: 'p', indexable: 1, robots: 'index, max-image-preview:large', xrt: null, images: 2, noalt: 1, json_ld: null, chunks: JSON.stringify([{ heading: 'Trail shoes', text: 'The best trail running shoes grip mud.' }]), ...o }, words);
const miss = (t, o = {}, at = { position: 5, words: words('trail running shoes') }) => missingFor(serpFeature(t), page(o), at);
ok('AI Overview: a passage with every word is enough, whatever the position', miss('ai_overview').length === 0 && miss('ai_overview', {}, { position: 40, words: words('trail running shoes') }).length === 0 && /passage/.test(miss('ai_overview', {}, { position: 1, words: words('waterproof trail shoes') })[0]));
ok('featured snippet: outside the top 10 is said', /top 10/.test(miss('featured_snippet', {}, { position: 12, words: new Set() })[0]) && miss('featured_snippet').length === 0);
ok('nosnippet blocks it, a max-snippet number does not', /forbids/.test(miss('ai_overview', { robots: 'nosnippet' })[0]) && miss('ai_overview', { robots: 'max-snippet:-1' }).length === 0 && /forbids/.test(miss('ai_overview', { xrt: 'max-snippet: 0' })[0]));
ok('markup: a job page needs JobPosting, and only JobPosting', miss('jobs', { json_ld: '["{\\"@type\\":\\"JobPosting\\"}"]' }).length === 0 && /job markup/.test(miss('jobs', { json_ld: '["{\\"@type\\":\\"Product\\"}"]' })[0]));
ok('images: alt text and large previews', miss('images').length === 0 && miss('images', { noalt: 2, robots: '' }).length === 2);

// 4. The view.
{
  const a = new AuditDatabase(dbPathFor(dir, site)); a.upsertProperty(site, 'apex');
  a.db.prepare(`UPDATE property_meta SET last_synced_at = datetime('now')`).run();
  a.db.prepare(`INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status) VALUES ('c', 'https://myshoes.test', 'myshoes.test', 'completed')`).run();
  for (let i = 0; i < 12; i++) for (const f of ['shoes', 'guides']) a.db.prepare(`INSERT INTO pages (crawl_id, url, url_key, status_code, indexable, is_internal, json_ld, body_chunks) VALUES ('c', ?1, ?1, 200, 1, 1, ?2, ?3)`).run({ 1: `https://myshoes.test/${f}/p-${i}`, 2: i ? null : '["{\\"@type\\":\\"FAQPage\\"}"]', 3: JSON.stringify([{ heading: 'How do I choose running shoes?', text: 'Best running shoes, cheap, trail, womens, mens, wide, waterproof.' }]) });
  a.close();
}
const vendor = fakeDataForSeo(), dfs = new DataForSeoClient('u', 'p', path.join(dir, 'dataforseo-cache.db'), 20, { fetchImpl: vendor.fetchImpl });
const h = buildWebCallHandlers({ dataDir: () => dir, apiKeys: () => ({ dataforseo: true, majestic: false }), dfs: () => dfs });
const run = async (input, fresh = false) => { const q = await h.research_quote({ view: 'features', fresh, input: { siteUrl: site, locationCode: 2840, limit: '100', ...input } }); const { runId } = await h.research_run({ quoteId: q.quoteId }); let p; do { await new Promise(r => setTimeout(r, 5)); p = await h.research_progress({ runId }); } while (p.state === 'running'); if (!p.resultId) throw new Error(p.error); return { usd: q.usd, spent: p.spentUsd, ...(await h.research_result({ id: p.resultId })).payload }; };
const tab = (r, id) => r.tables.find(t => t.id === id), at = (t, k) => t.columns.findIndex(c => c.key === k), get = (t, row, k) => row[at(t, k)];
await h.save_site_profile({ siteUrl: site, profile: { siteType: 'general', brandNames: ['My Shoes'] } });
const r = await run({ read: '10' }), T = tab(r, 'features'), K = tab(r, 'keywords'), F = l => T.rows.find(x => x[0] === l);
ok('costs no more than the quote, and reads ten pages', r.spent <= r.usd + 1e-9 && vendor.calls.filter(c => c.path.includes('/serp/')).length === 10, [r.usd, r.spent]);
ok('a video on your own channel counts as yours', get(T, F('Videos'), 'have') === 10 && tab(r, 'shown').rows.some(x => x[0] === 'Videos' && x.at(-1) === 'Yes') && tab(r, 'shown').rows.some(x => x[0] === 'Videos' && x.at(-1) === 'No'), F('Videos'));
ok('a shop feature is marked as not for this kind of site, with nothing asked of the page', /Not for a site like this/.test(get(T, F('Popular products'), 'win')) && get(T, F('Popular products'), 'ready') === null && get(T, F('Popular products'), 'how') === null, F('Popular products'));
const read = new Set(tab(r, 'shown').rows.map(x => x[1])), unread = K.rows.filter(x => !read.has(x[0]));
ok('a keyword whose page was not read: who has it is unknown, never No', unread.length > 0 && unread.every(x => get(K, x, 'have') !== 'No' && get(K, x, 'who') === null));
ok('being cited is taken from DataForSEO where the page was not read', unread.some(x => x[1] === 'AI Overview' && get(K, x, 'have') === 'Yes') || K.rows.some(x => x[0] === 'only cited shoes'), K.rows.filter(x => x[0] === 'only cited shoes'));
ok('normal results, ads and related searches are not listed', !T.rows.some(x => ['Normal results', 'Ads', 'Related searches'].includes(x[0])));
ok('People also ask is tested against the questions Google shows', K.rows.some(x => x[1] === 'People also ask' && /questions/.test(get(K, x, 'missing') ?? '')), K.rows.filter(x => x[1] === 'People also ask').slice(0, 2));
ok('the counts are the rows behind them', T.rows.every(x => get(T, x, 'keywords') === K.rows.filter(k => k[1] === x[0]).length && (get(T, x, 'have') ?? 0) === K.rows.filter(k => k[1] === x[0] && get(K, k, 'have') === 'Yes').length));
ok('markup for an ended feature is counted once a page', JSON.stringify(tab(r, 'ended')?.rows.map(x => x.slice(0, 3))) === '[["FAQ","May 2026",2]]', tab(r, 'ended')?.rows);
ok('result types never synced say so', /Not collected yet/.test(tab(r, 'looks').empty));
const n = await run({ read: '0' });
ok('no pages read: no owner is claimed, and it costs the one lookup', n.spent <= n.usd && tab(n, 'shown').rows.length === 0 && tab(n, 'keywords').rows.every(x => get(tab(n, 'keywords'), x, 'have') !== 'No') && n.usd < 0.03, n.usd);

// 5. Result types from Search Console.
{
  const db = new AuditDatabase(path.join(dir, 'looks.db')).db, asked = [];
  const day = n => new Date(Date.UTC(2026, 11, 20) - n * 86400000).toISOString().slice(0, 10);
  let looks = ['VIDEO'];
  const gsc = { fetchSearchAnalytics: async (s, o, sig, on) => { asked.push(o); on({ rows: o.dimensions[0] === 'searchAppearance' ? looks.map(k => ({ keys: [k], clicks: 1, impressions: 1 })) : Array.from({ length: 60 }, (_, i) => day(i)).filter(d => d >= o.startDate).map(d => ({ keys: [d], clicks: o.filters[0].expression === 'VIDEO' ? 2 : 5, impressions: 10, position: 3 })) }); return 0; } };
  const go = () => syncAppearance(db, gsc, site, { endDate: day(0), retentionStart: day(400), signal: new AbortController().signal });
  ok('never synced is not the same as none', appearanceTotals(db, day(0), 28) === null);
  await go(); looks = ['VIDEO', 'REVIEW_SNIPPET']; asked.length = 0; const s = await go();
  const t = appearanceTotals(db, day(0), 28);
  ok('the second sync asks only for recent days, and for all of a type seen first now', asked[0].startDate === day(4) && asked[1].startDate === day(4) && asked[2].startDate === day(400) && s.looks === 2, asked);
  ok('totals for the window and the one before, nothing counted twice', JSON.stringify(t.map(x => [x.look, x.clicks, x.prevClicks])) === '[["REVIEW_SNIPPET",140,140],["VIDEO",56,56]]', t);
  const bad = await syncAppearance(db, { fetchSearchAnalytics: async () => { throw new Error('quota'); } }, site, { endDate: day(0), retentionStart: day(400), signal: new AbortController().signal });
  ok('a failed call is reported and loses nothing', bad.error === 'quota' && appearanceTotals(db, day(0), 28).length === 2);
  ok('types read as words', appearanceName('REVIEW_SNIPPET') === 'Review stars' && appearanceName('SOME_NEW_TYPE') === 'Some new type');
  const c = Object.create(GscClient.prototype); let body; c.searchconsole = { searchanalytics: { query: async q => { body = q.requestBody; return { data: { rows: [] } }; } } };
  await c.fetchSearchAnalytics(site, { startDate: day(1), endDate: day(0), dimensions: ['date'], filters: [{ dimension: 'searchAppearance', expression: 'VIDEO' }] });
  ok('the filter is sent the way Search Console expects', JSON.stringify(body.dimensionFilterGroups) === '[{"filters":[{"dimension":"searchAppearance","expression":"VIDEO","operator":"equals"}]}]', body);
  db.close();
}
dfs.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
