// Site plan: sections and marks, links to add, what a subject is made of, seasons, lost pages, filter pages
// and the brand check. A made-up site and made-up services: no network, no key, no cost.
import { setHopFetchForTests } from '../dist/core/guardedFetch.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { DataForSeoClient } from '../dist/core/DataForSeoClient.js';
import { dbPathFor } from '../dist/core/paths.js';
import { NotRead } from '../dist/core/politeReader.js';
import { SourceClient } from '../dist/core/sources/SourceClient.js';
import { findItem, itemOf } from '../dist/core/research/brandCheck.js';
import { isAbout, phraseOf, productOf, rule } from '../dist/core/research/filterPages.js';
import { ownNames, sentenceWith } from '../dist/core/research/linksToAdd.js';
import { words } from '../dist/core/research/lists.js';
import { ENDS, fateOf, worthAsking } from '../dist/core/research/lostPages.js';
import { datesOf, seasonOf, weekly } from '../dist/core/research/seasons.js';
import { markOf, twoSubjects } from '../dist/core/research/sitePlan.js';
import { bySubject, nameOf, sitePages } from '../dist/core/research/siteText.js';
import { researchHandlers } from '../dist/core/research/service.js';
import { fakeDataForSeo } from './fixtures/research/fake-dataforseo.mjs';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 900)}`); } };
const dir = mkdtempSync(path.join(os.tmpdir(), 'siteplan-')), DAY = 86400000, iso = d => new Date(d).toISOString().slice(0, 10), realFetch = globalThis.fetch;
// Texts are close when they share a word that matters.
const VOCAB = ['trail', 'shoe', 'sock', 'nutrition', 'gel', 'race', 'training', 'espresso', 'tax'], embed = async l => l.map(t => { const v = Float32Array.from(VOCAB, w => Number(t.toLowerCase().includes(w))), n = Math.hypot(...v) || 1; return v.map(x => x / n); });

// 1. Groups and names.
{
  const v = await embed(['trail shoe', 'trail shoe two', 'nutrition gel', 'trail shoe', 'nutrition gel b', 'tax']);
  ok('pages alike in meaning are one group, and numbered without gaps', bySubject(v, 0.5).join() === '0,0,1,0,1,2', bySubject(v, 0.5));
  ok('no pages, no groups', bySubject([], 0.5).length === 0);
  ok('a section is named by what its titles share, spelt as they spell it', nameOf(['Best Trail Shoes', 'How to Clean Trail Shoes', 'Trail Shoes for Mud'], ['Energy Gels', 'Race Plan'], 'x') === 'Trail Shoes', nameOf(['Best Trail Shoes', 'How to Clean Trail Shoes', 'Trail Shoes for Mud'], ['Energy Gels', 'Race Plan'], 'x'));
  ok('titles that share nothing fall back to the first page', nameOf(['Apples', 'Pears', 'Plums'], [], 'Fruit') === 'Fruit');
}
// 2. Marks.
{
  const p = o => ({ page: 'https://a.test/x', path: '/x', folder: '/x/', title: 'X', text: '', kind: 'content', strength: 1, links: 1, impressions: 10, clicks: 1, position: 5, ...o }), job = type => ({ type, what: `Do ${type}`, why: 'w', evidence: 'e' });
  ok('merging comes before any other work on a page', markOf(p(), [job('Extend'), job('Merge')], null).mark === 'Merge' && markOf(p(), [job('Extend')], null).mark === 'Improve' && markOf(p(), [], null).mark === 'Keep');
  ok('never shown is a decision; not measured is not', markOf(p({ impressions: 0 }), [], null).mark === 'Decide' && markOf(p({ impressions: null }), [], null).mark === 'Keep');
  const q = (query, impressions, position) => ({ query, impressions, position }), two = [q('trail shoe', 500, 5), q('trail shoe mud', 200, 6), q('energy gel', 300, 15), q('nutrition gel', 200, 18)];
  const v = await embed(two.map(x => x.query)), s = twoSubjects(two, v);
  ok('a page shown for two unlike subjects is a split', s?.first === 'trail shoe' && s.second[0].query === 'energy gel' && s.impressions === 500, s);
  ok('not when the second already does well, is small, or shares words with the first', !twoSubjects(two.map(x => ({ ...x, position: 5 })), v) && !twoSubjects(two.map((x, i) => (i > 1 ? { ...x, impressions: 20 } : x)), v) && !twoSubjects([two[0], two[1], q('shoe gel', 300, 15), q('gel', 200, 18)], await embed(['trail shoe', 'trail shoe mud', 'gel', 'gel'])));
}
// 3. The sentence to link from.
{
  ok('the words are taken as the page writes them', JSON.stringify(sentenceWith('First one here is short. We wrote about Trail-Shoes in some detail last year. More.', 'trail shoes')) === JSON.stringify({ sentence: 'We wrote about Trail-Shoes in some detail last year.', as: 'Trail-Shoes' }));
  ok('part of a longer word is not the word, and a fragment is not a sentence', sentenceWith('This retrail shoesmith makes some very fine things.', 'trail shoes') === null && sentenceWith('Trail shoes here.', 'trail shoes') === null);
  const n = ownNames([{ page: 'a', title: 'Gemini MCP: What It Does' }, { page: 'b', title: 'How to Set Up LM Studio' }, { page: 'c', title: 'Best Trail Shoes' }, { page: 'd', title: 'Trail Shoes in the Mud' }]);
  ok('a page is known by its own name only when no other page shares it', n.get('a') === 'gemini mcp' && n.get('b') === 'lm studio' && !n.has('c'), [...n]);
}
// 4. Seasons.
{
  const years = (f, from = 2021, to = 2025) => { const l = []; for (let t = Date.UTC(from, 0, 1); t <= Date.UTC(to, 11, 31); t += DAY) { const d = new Date(t), w = Math.floor((t - Date.UTC(d.getUTCFullYear(), 0, 1)) / (7 * DAY)); l.push({ date: iso(t), views: f(w, d.getUTCFullYear()) }); } return l; };
  const s = seasonOf(weekly(years((w, y) => (w >= 20 && w <= 28 ? 300 : 100) * (y - 2020))));
  ok('a rise at the same time each year is a season, growth or not', s && s.rises >= 18 && s.rises <= 20 && s.agree === 5 && s.times > 2.5, s);
  ok('flat interest, one year\'s news, or a peak that wanders is not', !seasonOf(weekly(years(() => 100))) && !seasonOf(weekly(years((w, y) => (y === 2023 && w > 20 && w < 25 ? 900 : 100)))) && !seasonOf(weekly(years((w, y) => (Math.abs(w - ((y - 2020) * 10)) < 3 ? 300 : 100)))));
  ok('two years are too few to say', seasonOf(weekly(years(w => (w === 20 ? 900 : 100), 2024, 2025))) === null);
  const S = { rises: 20, peak: 24, ends: 26, times: 2, agree: 5, years: 5 }, d = datesOf(S, new Date('2026-12-01T00:00:00Z')), mid = datesOf(S, new Date('2026-06-01T00:00:00Z')), xmas = datesOf({ ...S, rises: 48, peak: 1 }, new Date('2026-12-20T00:00:00Z'));
  ok('the dates are for the next peak to come', iso(d.peak) === '2027-06-18' && iso(d.rises) === '2027-05-21' && iso(d.ready) === '2027-04-16', d);
  ok('a rise under way is this year\'s, and one that crosses new year is not lost', iso(mid.peak) === '2026-06-18' && mid.ready < new Date('2026-06-01') && iso(xmas.peak) === '2027-01-08' && xmas.rises < new Date('2026-12-20'), [mid, xmas]);
}
// 5. Lost pages.
{
  const f = o => fateOf({ url: 'https://a.test/old', redirectChain: [], finalUrl: 'https://a.test/old', finalStatus: 200, ...o }), hop = [{ url: 'https://a.test/old', status: 301, location: '/' }];
  ok('what an old address does now', [f({ finalStatus: 404 }), f({ finalStatus: 410 }), f({ finalStatus: 503 }), f({}), f({ redirectChain: hop, finalUrl: 'https://a.test/new' }), f({ redirectChain: hop, finalUrl: 'https://a.test/' })].join() === 'Gone,Gone,Fails,Still there,Moved,Sent to the home page');
  ok('a refusal or a busy site is not a lost page', [f({ finalStatus: 403 }), f({ finalStatus: null }), f({ rateLimited: true, finalStatus: null })].every(x => x === 'Not checked'));
  ok('files, feeds and searches are not asked for', worthAsking('https://a.test/blog/a-post/') && ['https://a.test/?s=x', 'https://a.test/feed/', 'https://a.test/a.pdf', 'https://a.test/wp-json/x', 'javascript:x', 'https://a.test/page/3'].every(u => !worthAsking(u)));
  ok('a closed job is meant to go; the jobs page is not', ENDS.test('/jobs/driver-1') && !ENDS.test('/jobs/') && !ENDS.test('/blog/jobs-guide'));
}
// 6. Filters.
{
  const p = productOf('u', JSON.stringify([JSON.stringify({ '@type': 'Product', name: 'Boot', brand: { '@type': 'Brand', name: 'Acme' }, color: 'Red', material: 'https://schema.org/Leather', additionalProperty: [{ name: 'Waterproof', value: 'Yes' }, { name: 'Shopify Product Type', value: 'Hiking' }] })]));
  ok('a product\'s properties are read, and yes or no is not a filter', p && [...p.props].map(([k, v]) => `${k}=${[...v]}`).join() === 'Brand=Acme,Colour=Red,Material=Leather,Product Type=Hiking', p && [...p.props].map(([k, v]) => `${k}=${[...v]}`));
  ok('a page with no product markup is not a product', productOf('u', JSON.stringify([JSON.stringify({ '@type': 'Article' })])) === null);
  ok('no word is said twice', phraseOf('Plate Swivel', 'Swivel Castors') === 'plate swivel castors' && phraseOf('Red', 'Boots') === 'red boots');
  ok('stainless steel wheels is not the page for steel wheels', !isAbout(words('Stainless Steel Wheels'), words('steel wheels'), [words('stainless steel')]) && isAbout(words('Steel Wheels'), words('steel wheels'), [words('stainless steel')]) && !isAbout(words('Wheels'), words('steel wheels'), []));
  ok('demand and three products earn a page', [rule({ products: 3, demand: true, page: null }), rule({ products: 2, demand: true, page: null }), rule({ products: 9, demand: false, page: null }), rule({ products: 9, demand: false, page: 'x' })].join() === 'Give it a page,Too few products,Keep it out of Google,Has a page');
}

// 7. The views, end to end, on a site served from this computer.
const live = createServer((q, r) => { const u = q.url; if (u === '/old-shoes' || u === '/jobs/ended') { r.writeHead(404).end(); } else if (u === '/moved') { r.writeHead(301, { location: '/shoes/trail-shoes' }).end(); } else if (u === '/dropped') { r.writeHead(301, { location: '/' }).end(); } else r.writeHead(200, { 'content-type': 'text/html' }).end('<title>x</title>'); });
await new Promise(r => live.listen(0, '127.0.0.1', r));
setHopFetchForTests((u, o) => globalThis.fetch(u, { ...o, redirect: 'manual' }));
globalThis.fetch = (u, o) => { const x = new URL(typeof u === 'string' ? u : u.url ?? u); if (x.hostname !== 'runs.test') return Promise.reject(new Error(`network: ${x.href}`)); return realFetch(`http://127.0.0.1:${live.address().port}${x.pathname}`, { ...o, dispatcher: undefined }); };
const site = 'sc-domain:runs.test', B = 'https://runs.test', end = Date.now() - 3 * DAY;
{ const adb = new AuditDatabase(dbPathFor(dir, site)), db = adb.db; adb.upsertProperty(site, 'apex'); db.prepare("UPDATE property_meta SET last_synced_at = '2026-12-01'").run();
  const org = JSON.stringify([JSON.stringify({ '@type': 'Organization', name: 'Runs', sameAs: ['https://github.com/runs', 'https://x.com/runs', 'https://gone.test/runs'] })]);
  db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status) VALUES ('c', ?, 'x', 'completed')").run(B);
  const page = db.prepare(`INSERT INTO pages (crawl_id, url, url_key, status_code, content_type, is_internal, indexable, title, h1, body_chunks, json_ld, og_tags, ipr) VALUES ('c', @u, @u, 200, 'text/html', 1, 1, @t, @t, @b, @j, @og, 50)`);
  const add = (p, t, text, j = null, og = null) => page.run({ u: B + p, t, b: JSON.stringify([{ heading: t, level: 1, text }]), j, og }), LONG = 'This is what we have learnt about it over the years. ';
  add('/', 'Runs', LONG, org, JSON.stringify({ 'og:site_name': 'Runs' }));
  add('/contact', 'Contact Us', LONG);
  add('/shoes/trail-shoes', 'Best Trail Shoes', `${LONG}Every trail shoe here was worn.`); add('/shoes/clean', 'How to Clean Trail Shoes', `${LONG}Wash the trail shoe by hand.`); add('/shoes/mud', 'Trail Shoes for Mud', `${LONG}A trail shoe needs grip. Take one of our energy gels before a muddy trail run.`);
  add('/food/gels', 'Energy Gels: Which to Take', `${LONG}A gel is nutrition.`); add('/food/when', 'Race Nutrition Timing', `${LONG}Nutrition before a gel.`); add('/food/diy', 'Make Your Own Nutrition Gel', `${LONG}Mix the nutrition gel.`); add('/misc/tax', 'Tax for Coaches', `${LONG}Pay your tax.`);
  const link = db.prepare(`INSERT INTO links (crawl_id, source_url, source_key, target_url, target_key, anchor_text, is_internal, placement) VALUES ('c', @s, @s, @t, @t, @a, 1, 'body')`);
  for (const [s, t, a] of [['/shoes/trail-shoes', '/shoes/clean', 'cleaning'], ['/shoes/trail-shoes', '/shoes/mud', 'mud'], ['/food/when', '/food/gels', 'energy gels']]) link.run({ s: B + s, t: B + t, a });
  const g = db.prepare('INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position) VALUES (?,?,?,?,?,?,?,?)');
  for (let d = 0; d < 60; d++) for (const [q, p, i, pos] of [['trail shoes', '/shoes/trail-shoes', 20, 6], ['energy gels', '/food/gels', 10, 8], ['runs', '/', 5, 1]]) g.run(iso(end - d * DAY), q, B + p, B + p, 1, i, 0.05, pos);
  g.run(iso(end), 'old shoes', `${B}/old-shoes`, `${B}/old-shoes`, 5, 200, 0.02, 9);
  const s = sitePages(adb);
  ok('the home page and contact page are not subjects', s.pages.filter(p => p.kind === 'support').map(p => p.path).sort().join() === '/,/contact' && s.pages[0].path === '/shoes/trail-shoes' && s.pages[0].impressions === 1200, s.pages.map(p => [p.path, p.kind, p.impressions]));
  adb.close(); }
const WD = { P856: v => [{ mainsnak: { datavalue: { value: v } } }] }, asked = [];
const json = o => new Response(JSON.stringify(o), { status: 200 }), sections = l => l.map(line => ({ line, level: '2' }));
const sources = new SourceClient(dir, { sleep: async () => {}, fetchImpl: async u => {
  const x = new URL(String(u)), p = Object.fromEntries(x.searchParams); asked.push(String(u));
  if (x.hostname === 'web.archive.org') return json([['original', 'timestamp'], ...['/old-shoes', '/moved', '/dropped', '/shoes/clean', '/feed/', '/jobs/driver', '/jobs/ended'].map(a => [B + a, '20240101000000']), ['https://shop.runs.test/a', '20240101000000']]);
  if (x.hostname === 'wikimedia.org') { const l = []; for (let t = Date.UTC(2021, 0, 1); t < Date.UTC(2026, 0, 1); t += DAY) { const d = new Date(t), m = d.getUTCMonth(); l.push({ timestamp: `${iso(t).replace(/-/g, '')}00`, views: m === 5 ? 500 : 100 }); } return json({ items: l }); }
  if (x.hostname === 'en.wikipedia.org') return p.action === 'parse' ? json({ parse: { sections: sections(['History', 'See also', 'Grip', 'Obscure lore']) } }) : p.prop === 'pageprops' ? json({ query: { pages: [{ pageprops: { wikibase_item: 'Q1' } }] } }) : json({ query: { search: /nothing/.test(p.srsearch) ? [{ title: 'Something else' }] : [{ title: 'Trail run history' }, { title: 'Trail shoe' }] } });
  if (p.action === 'wbsearchentities') return json({ search: [{ id: 'Q9' }, { id: 'Q8' }] });
  if (p.action === 'wbgetclaims') return json({ claims: p.property === 'P1963' && p.entity === 'Q1' ? { P1963: [{ mainsnak: { datavalue: { value: { id: 'P31' } } } }, { mainsnak: { datavalue: { value: { id: 'P2067' } } } }] } : {} });
  if (p.action === 'wbgetentities') return json({ entities: Object.fromEntries(p.ids.split('|').map(id => [id, id === 'Q2' ? { id, labels: { en: { value: 'Fell shoe' } }, sitelinks: { enwiki: {} } } : id === 'Q3' ? { id, labels: { en: { value: 'Nobody knows' } }, sitelinks: {} } : id === 'P2067' ? { id, datatype: 'quantity', labels: { en: { value: 'mass' } } } : id === 'Q8' ? { id, labels: { en: { value: 'Runs' } }, claims: { P856: WD.P856('https://www.runs.test/'), P2037: WD.P856('other') }, sitelinks: {} } : { id, labels: { en: { value: 'Runs (band)' } }, claims: { P856: WD.P856('https://band.test') } }])) });
  return json({ query: { search: /P279=Q1$/.test(p.srsearch ?? '') ? [{ title: 'Q2' }, { title: 'Q3' }] : [] } });
} });
let homeNow = null;
const visit = async u => { if (/runs\.test/.test(u)) { if (homeNow == null) throw new NotRead('busy', 'http', 429); return { url: u, status: 200, type: 'text/html', text: homeNow }; } if (/gone/.test(u)) throw new NotRead('gone.test answered 404.', 'http'); if (/x\.com/.test(u)) throw new NotRead('x.com asks automated readers to stay out.', 'robots'); return { url: u, status: 200, type: 'text/html', text: '<a href="https://runs.test">site</a>' }; };
const fake = fakeDataForSeo(), client = new DataForSeoClient('u', 'p', path.join(dir, 'dfs.db'), 20, { fetchImpl: fake.fetchImpl });
const h = researchHandlers({ dataDir: () => dir, dfs: () => client, visit, sources: () => sources, embed, score: async (_q, p) => p.map(() => -5) });
const run = async (view, input = {}) => { const q = await h.research_quote({ view, input: { siteUrl: site, locationCode: 2840, ...input }, fresh: true }), { runId } = await h.research_run({ quoteId: q.quoteId }); let r; do { await new Promise(r => setTimeout(r, 10)); r = await h.research_progress({ runId }); } while (r.state === 'running'); const p = r.resultId ? (await h.research_result({ id: r.resultId })).payload : null; return { q, ...r, p, t: k => p.tables.find(x => x.id === k), col: (k, c) => p.tables.find(x => x.id === k).columns.findIndex(x => x.key === c) }; };
const fits = r => r.p.tables.every(x => x.rows.every(y => y.length === x.columns.length));
{
  const s = await run('site-plan');
  ok('the plan has a section for each subject, and leaves the odd page out', s.state === 'done' && fits(s) && s.t('sections').rows.map(r => r[0]).join() === 'Trail Shoes,Gels' , s.error ?? s.t('sections')?.rows);
  ok('every page has a mark, and the counts agree with the table', s.t('plan').rows.every(r => ['Keep', 'Improve', 'Merge', 'Split', 'Create', 'Decide'].includes(r[1])) && s.p.facts.reduce((n, f) => n + f.value, 0) === s.t('plan').rows.length);
  ok('the tax page stands alone', s.t('plan').rows.find(r => r[0] === 'Tax for Coaches')[2] === 'On their own');
  ok('the page that links to the others leads its section', s.t('sections').rows[0][s.col('sections', 'hub')] === `${B}/shoes/trail-shoes` && s.t('sections').rows[0][s.col('sections', 'linked')] === 2, s.t('sections').rows);
  ok('now and proposed are drawn side by side, with the same pages', s.p.outline.length === 2 && s.p.outline[1].nodes.reduce((n, x) => n + x.count, 0) === s.t('plan').rows.length && s.p.outline[0].nodes.some(n => n.label === '/shoes/'), s.p.outline);
  const l = await run('links');
  ok('a link is offered in the page\'s own sentence, and not where one exists', l.state === 'done' && fits(l) && l.t('links').rows.length === 1 && l.t('links').rows[0][2] === 'energy gels' && l.t('links').rows[0][0] === '/shoes/mud' && l.t('links').rows[0][3] === `${B}/food/gels`, l.error ?? l.t('links').rows);
  const c = await run('topic-cover', { topic: 'trail shoes', volumes: false });
  ok('what has no searches is listed apart and never proposed', c.state === 'done' && fits(c) && c.q.usd === 0 && c.t('open').rows.length === 0 && c.t('none').rows.map(r => r[0]).join() === 'Fell shoe,mass,History,Grip,Obscure lore', c.error ?? [c.t('open').rows, c.t('none').rows]);
  ok('things with no article, record properties and "See also" are left out', !/Nobody knows|P31|See also/.test(JSON.stringify(c.p)));
  const paid = await run('topic-cover', { topic: 'trail shoes', volumes: true });
  ok('looking up searches is quoted, and stays within the quote', paid.state === 'done' && paid.q.usd > 0 && paid.spentUsd <= paid.q.usd + 1e-9 && fits(paid), paid.error);
  ok('a subject with no article of its own is refused in plain words', /no article that is plainly about/.test((await run('topic-cover', { topic: 'nothing at all', volumes: false })).error));
  const w = await run('seasons', { topics: ['trail shoes', 'nothing at all'] });
  ok('a season gets dates; a topic with no article says so', w.state === 'done' && fits(w) && /^\d{4}-05-|^Now$/.test(w.t('seasons').rows[0][2]) && w.t('seasons').rows[1][1] === null && /no article/.test(w.t('seasons').rows[1][6]), w.error ?? w.t('seasons').rows);
  ok('the typical year is drawn', w.p.charts[0].points.length === 52 && Math.max(...w.p.charts[0].points.map(p => p.y)) > 400);
  const x = await run('lost-pages');
  ok('lost pages are found, most valuable first, and other hosts are not touched', x.state === 'done' && fits(x) && x.t('lost').rows.map(r => `${r[0]} ${r[1]}`).join() === `${B}/old-shoes Gone,${B}/dropped Sent to the home page,${B}/jobs/ended Gone` && !JSON.stringify(x.p).includes('shop.runs.test'), x.error ?? x.t('lost').rows);
  ok('an ended job is listed, and not counted as a loss', /^2 old pages are lost, and 1 of them has/.test(x.p.verdict) && /Another 1 was a job, event or offer that ended/.test(x.p.verdict) && x.p.facts[1].value === 2, [x.p.verdict, x.p.facts]);
  ok('a proper redirect is fine, and a live page is not asked for', x.t('fine').rows.some(r => r[0] === `${B}/moved`) && !JSON.stringify(x.p.tables).includes(`${B}/shoes/clean"`));
  ok('no stored backlinks means not measured, not none', x.t('lost').rows[0][2] === null && x.p.notes.some(n => /No backlinks are stored/.test(n)));
  const b = await run('brand-check'), res = k => b.t('checks').rows.find(r => r[0].startsWith(k));
  ok('the item is matched by website, not by name', b.state === 'done' && fits(b) && /^Q8/.test(res('Wikidata has an item')[2]), b.error ?? b.t('checks').rows);
  ok('a profile that refuses is not measured; a missing one is a fault', res('Your x.com')[1] === 'Not measured' && res('Your gone.test profile exists')[1] === 'No' && res('Your github.com')[1] === 'Yes');
  ok('a profile that disagrees with Wikidata is said', res('Your GitHub profile agrees')[1] === 'No', res('Your GitHub'));
  homeNow = '<html><head><title>Runs</title><script type="application/ld+json">{"@type":"Organization","name":"Runs Ltd"}</script></head><body></body></html>'; const n = await run('brand-check'); ok('markup is read from the home page as it is today, and from the crawl when that fails', /"Runs Ltd"/.test(n.t('checks').rows.find(r => r[0].startsWith('The home page names'))[2]) && n.p.notes.some(x => /read just now/.test(x)) && b.p.notes.some(x => /could not be read just now/.test(x)), n.p.notes); homeNow = null;
  ok('no shared website, no item', (await findItem({ sources }, 'Runs', 'nobody.test', null)) === null && itemOf({ id: 'Q1' }, 'en').label === null);
  ok('a site with no products is told so', /at least 10/.test((await run('filter-pages', { volumes: false })).error));
}
// A shop.
{ const shop = 'sc-domain:shop.test', S = 'https://shop.test', adb = new AuditDatabase(dbPathFor(dir, shop)), db = adb.db; adb.upsertProperty(shop, 'apex'); db.prepare("UPDATE property_meta SET last_synced_at = '2026-12-01'").run();
  db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status) VALUES ('c', ?, 'x', 'completed')").run(S);
  const page = db.prepare(`INSERT INTO pages (crawl_id, url, url_key, status_code, is_internal, indexable, title, h1, json_ld) VALUES ('c', @u, @u, 200, 1, 1, @t, @t, @j)`), link = db.prepare(`INSERT INTO links (crawl_id, source_url, source_key, target_url, target_key, is_internal, placement) VALUES ('c', @s, @s, @t, @t, 1, 'body')`);
  page.run({ u: `${S}/collections/boots`, t: 'Boots', j: null }); page.run({ u: `${S}/collections/green-boots`, t: 'Green Boots', j: null });
  for (let i = 0; i < 12; i++) { const u = `${S}/products/${i}`; page.run({ u, t: `Boot ${i}`, j: JSON.stringify([JSON.stringify({ '@type': 'Product', name: `Boot ${i}`, brand: 'Acme', color: i < 4 ? 'Red' : i < 6 ? 'Blue' : i < 9 ? 'Green' : 'Grey' })]) }); link.run({ s: `${S}/collections/boots`, t: u }); }
  const g = db.prepare('INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position) VALUES (?,?,?,?,?,?,?,?)'); for (const q of ['red boots', 'blue boots', 'green boots']) g.run(iso(end), q, `${S}/collections/boots`, `${S}/collections/boots`, 1, 50, 0.02, 9); adb.close();
  const f = await run('filter-pages', { siteUrl: shop, volumes: false }), by = Object.fromEntries((f.t('filters')?.rows ?? []).map(r => [r[0], r[1]]));
  ok('each filter gets the right ruling, and a brand every product has is not one', f.state === 'done' && fits(f) && JSON.stringify(by) === JSON.stringify({ 'red boots': 'Give it a page', 'blue boots': 'Too few products', 'green boots': 'Has a page', 'grey boots': 'Keep it out of Google' }), f.error ?? by); }

console.log(`\n${pass} passed, ${fail} failed`);
sources.close(); client.close?.(); live.close();
try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Windows may still hold a file */ }
process.exit(fail ? 1 : 0);
