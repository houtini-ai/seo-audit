// Audience: finding the words of a topic, reading other sites politely, podcasts from their feeds,
// Wikipedia reader paths, the comparison with ordinary searches, and outreach lists. Made-up services:
// no network, no key, no cost.
import { mkdtempSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { DataForSeoClient } from '../dist/core/DataForSeoClient.js';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { dbPathFor } from '../dist/core/paths.js';
import { NotRead, politeReader } from '../dist/core/politeReader.js';
import { GENERAL, sightings, timesUsual } from '../dist/core/research/audience.js';
import { articleTerms, corePhrases, phrasesIn, says, varied } from '../dist/core/research/audienceTerms.js';
import { findPodcasts, readFeed } from '../dist/core/research/podcasts.js';
import { researchHandlers } from '../dist/core/research/service.js';
import { ResearchStore } from '../dist/core/research/store.js';
import { kindByName, PLATFORM, readSite } from '../dist/core/siteKind.js';
import { getClickstream, heldClickstream, readerPaths } from '../dist/core/sources/clickstream.js';
import { SourceClient } from '../dist/core/sources/SourceClient.js';
import { fakeDataForSeo } from './fixtures/research/fake-dataforseo.mjs';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 900)}`); } };
const err = async p => { try { await p; return ''; } catch (e) { return e.message; } };
globalThis.fetch = u => Promise.reject(new Error(`network: ${u}`));
const dir = mkdtempSync(path.join(os.tmpdir(), 'audience-')), day = n => new Date(Date.now() - n * 86400000);
const html = (s, h = {}) => new Response(s, { status: 200, headers: { 'content-type': 'text/html', ...h } });

// 1. Words.
{
  ok('a phrase is said when all its words are there, in any order or number', says('Shoes for every trail', 'trail shoe') && !says('Trail mix', 'trail shoe') && !says('anything', ''));
  const s = ['best trail shoes', 'trail shoes for mud', 'how to start trail running', 'trail running plan', 'trail running tips', 'waterproof trail shoes', 'marathon plan'];
  const c = corePhrases('trail running', s);
  ok('the topic comes first, then pairs that keep coming back', c[0] === 'trail running' && c.includes('trail shoes') && !c.some(x => /plan|tips|best/.test(x)), c);
  ok('a long description is not a phrase: the searches name the topic', !corePhrases('people who have just started running on hills at weekends', s).some(x => x.split(' ').length > 2));
  const p = phrasesIn([{ t: 'My heel drop hurts', from: 'A' }, { t: 'heel drop explained', from: 'B' }, { t: 'Low heel drop?', from: 'B' }, { t: 'low heel drop?', from: 'B' }, { t: 'one place only', from: 'A' }, { t: 'one place only again', from: 'A' }, { t: 'only one place only', from: 'A' }, { t: 'the of and for', from: 'A' }]);
  ok('a phrase needs three different texts and two kinds of place; the same title counts once', p.length === 1 && p[0].phrase === 'heel drop' && p[0].times === 3 && p[0].kinds === 2, p);
  ok('near-repeats and site searches are dropped from the suggestions', varied(['trail shoes', 'trail shoe', 'shoes trail', 'site:x.com shoes', 'mud running'], 9).join() === 'trail shoes,mud running');
}

// 2. Reading other people's sites.
{
  const seen = [], pages = {
    'https://open.test/robots.txt': () => html('User-agent: *\nDisallow: /private'), 'https://open.test/': () => html('<p>hi'), 'https://open.test/private/x': () => html('no'),
    'https://none.test/robots.txt': () => new Response('', { status: 404 }), 'https://none.test/': () => new Response('', { status: 302, headers: { location: 'https://open.test/' } }), 'https://none.test/away': () => new Response('', { status: 302, headers: { location: 'https://open.test/private/x' } }),
    'https://shut.test/robots.txt': () => new Response('', { status: 503 }), 'https://bad.test/robots.txt': () => html(''),
  };
  let out = 0, most = 0;
  const read = politeReader({ gapMs: 1, fetchImpl: async (u, i) => { seen.push([u, i.headers['user-agent'], i.redirect]); out++; most = Math.max(most, out); await new Promise(r => setTimeout(r, 2)); out--; return pages[u]?.() ?? new Response('', { status: 500 }); } });
  ok('a page is read under our own name, with redirects followed by hand', (await read('https://none.test/')).url === 'https://open.test/' && seen.every(([, ua, r]) => /^seo-audit-console\//.test(ua) && r === 'manual'), seen);
  ok('robots.txt is obeyed, also after a redirect', /stay out/.test(await err(read('https://open.test/private/x'))) && /stay out/.test(await err(read('https://none.test/away'))) && !seen.some(([u]) => /private/.test(u)));
  ok('a robots.txt that fails means stay out', /robots\.txt/.test(await err(read('https://shut.test/'))) && !seen.some(([u]) => u === 'https://shut.test/'));
  for (let i = 0; i < 5; i++) await err(read(`https://bad.test/${i}`));
  ok('three failures and the site is left alone', seen.filter(([u]) => /bad\.test\/\d/.test(u)).length === 3);
  most = 0; await Promise.all([1, 2, 3].map(() => read('https://open.test/')));
  ok('one request at a time to a site', most === 1);
  ok('a private address is refused', (await politeReader({ gapMs: 1 })('http://127.0.0.1:1/').catch(e => e)) instanceof NotRead);
}

// 3. Kinds of site.
{
  ok('some kinds are told by name, and part of a name is not enough', kindByName('nhs.gov') === 'Official' && kindByName('reddit.com') === 'Community' && kindByName('forums.shoes.test') === 'Community' && kindByName('en.wikipedia.org') === 'Reference' && kindByName('notreddit.com') === null && !PLATFORM.test('fox.com') && PLATFORM.test('x.com'));
  const story = Array.from({ length: 9 }, (_, i) => `<a href="/2026/12/a-long-story-about-shoes-${i}">Story</a>`).join('');
  const mag = readSite(`<meta property="og:site_name" content="Mag">${story}<a href="/contact-us">Contact us</a><a href="/advertise">Advertise</a><a href="https://other.test/contact">Contact</a><link rel="alternate" type="application/rss+xml" href="/feed">`, 'https://mag.test/');
  ok('a magazine is known by its stories, with its own contact, adverts and feed', mag.kind === 'Publication' && mag.contact === 'https://mag.test/contact-us' && mag.pitch === 'https://mag.test/advertise' && mag.feeds[0] === 'https://mag.test/feed', mag);
  const shop = readSite(`<a href="/cart">Cart</a>${[1, 2, 3, 4, 5].map(i => `<a href="/products/${i}">x</a>`).join('')}<a href="/blog/how-to-pick-a-good-shoe">x</a>`, 'https://shop.test/');
  ok('a shop with a blog is a shop, and no contact page is a blank', shop.kind === 'Shop' && shop.contact === null, shop);
  ok('a supplier with a newsletter and a busy blog is not a publication', readSite(`<a href="/newsletter">Newsletter</a>${story}`, 'https://supplier.test/').kind !== 'Publication' && readSite(`<a href="/advertise">Advertise</a>${[1, 2, 3, 4, 5].map(i => `<a href="/products/${i}">x</a>`).join('')}${story}`, 'https://supplier.test/').kind !== 'Publication');
  ok('a page that says nothing gives no kind', readSite('<p>Hello', 'https://plain.test/').kind === 'Unknown');
}

// 4. Podcasts.
const feed = (titles, ages) => `<?xml version="1.0"?><rss><channel><title>Show</title><link>https://show.test</link>${titles.map((t, i) => `<item><title>${t}</title><description>&lt;b&gt;About&lt;/b&gt; ${t}</description><pubDate>${day(ages[i]).toUTCString()}</pubDate></item>`).join('')}</channel></rss>`;
const visit = async u => {
  const x = { 'https://f.test/good': feed(['Trail running basics', 'Trail running shoes', 'Dinner'], [3, 10, 17]), 'https://f.test/quiet': feed(['Trail running then', 'x', 'y'], [400, 407, 414]), 'https://f.test/off': feed(['Cooking', 'Gardens', 'Cars'], [1, 2, 3]) }[u];
  if (x) return { url: u, status: 200, type: 'application/xml', text: x };
  if (/magazine\.test/.test(u)) return { url: u, status: 200, type: 'text/html', text: '<a href="/contact">Contact</a><a href="/cart">Cart</a>' + [1, 2, 3, 4, 5].map(i => `<a href="/products/${i}">x</a>`).join('') };
  throw new NotRead('no', 'network');
};
const itunes = { results: [['Trail Running Weekly', 'good'], ['Old Trail Running', 'quiet'], ['Lifestyle', 'off'], ['Trail Running Unread', 'missing'], ['Unread and unrelated', 'missing2']].map(([n, f], i) => ({ collectionId: i + 1, collectionName: n, artistName: 'Host', collectionViewUrl: `https://podcasts.apple.com/us/podcast/x/id${i}?uo=4`, feedUrl: `https://f.test/${f}`, releaseDate: day(20).toISOString(), trackCount: 50, artworkUrl100: 'https://art.test/x.jpg' })) };
const wiki = { query: { search: [{ title: 'Trail running shoes brands' }, { title: 'Trail running' }] } };
const asked = [], sources = new SourceClient(dir, { sleep: async () => {}, fetchImpl: async u => { asked.push(String(u)); return new Response(JSON.stringify(/itunes/.test(u) ? itunes : wiki), { status: 200 }); } });
{
  const f = readFeed(feed(['Old', 'New'], [9, 1]));
  ok('a feed is read newest first, with its website', f.episodes[0].title === 'New' && f.site === 'https://show.test' && f.episodes[0].about === 'About New', f);
  const p = await findPodcasts(sources, visit, { terms: ['trail running'], country: 'US', about: t => says(t, 'trail running'), say: () => {} });
  const g = p.shows.find(s => s.name === 'Trail Running Weekly');
  ok('a show is judged on its own episodes', g.onTopic === 2 && g.read === 3 && g.gapDays === 7 && g.example === 'Trail running basics', g);
  ok('a show with no episode on the topic is left out, an unread one stays only when its name says the topic', p.shows.map(s => s.name).sort().join() === 'Old Trail Running,Trail Running Unread,Trail Running Weekly' && p.unread === 2 && p.shows.find(s => /Unread/.test(s.name)).onTopic === null, p.shows.map(s => s.name));
  ok('no artwork is kept', !JSON.stringify(p).includes('art.test'));
}

// 5. Reader paths.
const cache = path.join(dir, 'paths');
{
  ok('only an article titled the topic is taken', (await articleTerms(sources, 'en', ['trail running'])).join() === 'Trail running' && (await articleTerms(sources, 'en', ['mud'])).length === 0);
  ok('another language edition shares the queue, and any other host is refused', asked.some(u => /en\.wikipedia/.test(u)) && !!(await articleTerms(sources, 'de', ['trail running'])) && /only read from/.test(await err(sources.get('wikipedia', 'https://wikipedia.org.evil.test/'))));
  const gz = gzipSync(['other-search\tTrail_running\texternal\t900', 'Trail_running\tMarathon\tlink\t40', 'Marathon\tTrail_running\tlink\t25', 'Fell_running\tTrail_running\tlink\t12', 'Cars\tRoads\tlink\t99', 'Main_Page\tTrail_running\tlink\t70'].join('\n') + '\n');
  const now = new Date('2026-12-10T00:00:00Z'), urls = [];
  const get = async u => { urls.push(u); return /2026-10/.test(u) ? new Response(gz, { status: 200, headers: { 'content-length': String(gz.length) } }) : new Response('', { status: 404 }); };
  const f = await getClickstream(sources, 'en', () => {}, { dir: cache, fetchImpl: get, now });
  ok('the newest month published is downloaded, falling back a month', f.month === '2026-10' && urls.length === 2, urls);
  await getClickstream(sources, 'en', () => {}, { dir: cache, fetchImpl: get, now });
  ok('a held month is not downloaded again', urls.length === 2);
  const cut = async u => (/2027-02/.test(u) ? new Response(gz.subarray(0, 40), { status: 200, headers: { 'content-length': String(gz.length) } }) : new Response('', { status: 404 }));
  ok('a download that stops early keeps the old file and leaves no part', /stopped early/.test(await err(getClickstream(sources, 'en', () => {}, { dir: cache, fetchImpl: cut, now: new Date('2027-03-10T00:00:00Z') }))) && readdirSync(cache).join() === 'clickstream-enwiki-2026-10.tsv.gz' && heldClickstream('en', cache).month === '2026-10', readdirSync(cache));
  const h = await readerPaths(f.file, ['Trail running'], () => {});
  ok('moves both ways are counted; outside visits, the main page and other articles are not', h.length === 2 && h[0].other === 'Marathon' && h[0].to === 40 && h[0].from === 25 && h[1].other === 'Fell running' && h[1].from === 12, h);
}

// 6. Reading a results page by site, and "more than usual".
{
  const p = { organic: [{ position: 1, host: 'www.reddit.com', url: null, title: 'Shoes? : r/running', by: null }, { position: 2, host: 'mag.test', url: 'https://mag.test/a', title: 'A' }], ai: { sources: [{ host: 'mag.test', url: null, title: 'A' }], answer: null }, shown: [{ type: 'video', title: 'V', host: 'youtube.com', by: 'Shoe Lab', url: null }, { type: 'popular_products', title: 'P', host: 'store.test', by: null, url: null }, { type: 'video', title: 'V', host: 'www.google.com', by: null, url: null }], questions: [], related: [] };
  const s = sightings('k', p);
  ok('each sighting names its site, place and poster; products and Google itself are left out', s.length === 4 && s[0].by === 'r/running' && s.filter(x => x.site === 'mag.test').map(x => x.source).join() === 'Google results,AI Overview' && !s.some(x => /store|google/.test(x.site)), s);
  ok('the same thing cited twice in one answer is one sighting', sightings('k', { ...p, ai: { sources: [{ host: 'mag.test', url: null, title: 'A' }, { host: 'mag.test', url: null, title: 'A' }] } }).filter(x => x.source === 'AI Overview').length === 1);
  ok('a site in most ordinary searches is not special, one in none is', timesUsual(10, 20, 20, 40) === 1 && timesUsual(10, 20, 0, 40) > 30);
  ok('under three searches there is no figure', timesUsual(2, 20, 0, 40) === null && timesUsual(5, 20, 0, 0) === null);
  ok('the ordinary searches are forty different ones', new Set(GENERAL).size === 40);
}

// 7. The whole view.
const site = 'sc-domain:myshoes.test';
{ const adb = new AuditDatabase(dbPathFor(dir, site)); adb.upsertProperty(site, 'apex'); adb.db.prepare("UPDATE property_meta SET last_synced_at = '2026-12-01'").run();
  const ins = adb.db.prepare('INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position) VALUES (?,?,?,?,?,?,?,?)');
  for (const q of ['trail running for beginners', 'trail running socks', 'running trail sock', 'myshoes trail running', 'cheap flights']) ins.run('2026-12-01', q, 'https://myshoes.test/', 'https://myshoes.test/', 1, 50, 0.02, 5);
  adb.close(); }
const fake = fakeDataForSeo(), client = new DataForSeoClient('u', 'p', path.join(dir, 'dfs.db'), 20, { fetchImpl: fake.fetchImpl });
process.env.SAC_CACHE_DIR = dir;
{
  const m = d => { const x = new Date(); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() - d, 1)).toISOString().slice(0, 7); };
  const { mkdirSync } = await import('node:fs'); mkdirSync(path.join(dir, 'clickstream'));
  writeFileSync(path.join(dir, 'clickstream', `clickstream-enwiki-${m(1)}.tsv.gz`), gzipSync('Trail_running\tMarathon\tlink\t40\n'));
}
const h = researchHandlers({ dataDir: () => dir, dfs: () => client, visit, sources: () => sources });
const run = async (tool, args) => { const q = await h[tool](args); if (q.saved) return { saved: q.saved }; const { runId } = await h.research_run({ quoteId: q.quoteId }); let r; do { await new Promise(r => setTimeout(r, 15)); r = await h.research_progress({ runId }); } while (r.state === 'running'); return { q, ...r }; };
const searches = ['trail running', 'trail running shoes', 'trail running plan', 'best trail running socks', 'waterproof trail running shoes', 'how to start trail running'];
const input = { siteUrl: site, locationCode: 2840, topic: 'trail running', searches, rivals: ['rival-a.test', 'rival-b.test'], youtube: true, news: true, podcasts: true, usual: true, paths: true };
{
  const s = await h.research_suggest({ input });
  ok('suggestions start from the site\'s own searches, without its brand or other topics', s.lines.includes('trail running for beginners') && s.lines.length === 2 && fake.calls.length === 0, s.lines);
  const { runId } = await h.research_run({ quoteId: s.more.quoteId }); let r; do { await new Promise(r => setTimeout(r, 10)); r = await h.research_progress({ runId }); } while (r.state === 'running');
  ok('more are bought only through their own price', s.more.usd > 0 && r.state === 'done' && r.lines.length > 5 && r.spentUsd <= s.more.usd + 1e-9 && fake.calls.length === 1, r);
  ok('too few searches are refused before any price', /at least 5/.test(await err(h.research_quote({ view: 'audience', input: { ...input, searches: ['a', 'b'] } }))));
  const a = await run('research_quote', { view: 'audience', input });
  ok('it finishes within its price', a.state === 'done' && a.spentUsd > 0 && a.spentUsd <= a.q.usd + 1e-9, { s: a.state, e: a.error, spent: a.spentUsd, usd: a.q?.usd });
  const p = (await h.research_result({ id: a.resultId })).payload, t = k => p.tables.find(x => x.id === k), col = (k, c) => t(k).columns.findIndex(x => x.key === c);
  ok('every site row can be traced to its sightings', t('sites').rows.length > 0 && t('sites').rows.every(r => new Set(t('evidence').rows.filter(e => e[0] === r[0]).map(e => e[2])).size === r[2]), t('sites').rows);
  ok('every row fits its columns', p.tables.every(x => x.rows.every(r => r.length === x.columns.length)), p.tables.map(x => [x.id, x.columns.length, x.rows[0]?.length]));
  const mag = t('sites').rows.find(r => r[0] === 'magazine.test');
  ok('a site carries its kind, news count, links to competitors and contact page', mag && mag[1] === 'Shop' && mag[col('sites', 'news')] === 6 && mag[col('sites', 'links')] === 2 && mag[col('sites', 'contact')] === 'https://magazine.test/contact', mag);
  ok('a home page that could not be read leaves its kind unknown, and says so', t('sites').rows.some(r => r[1] === 'Unknown') && p.notes.some(n => /could not be read/.test(n)));
  ok('sites that link to both competitors are listed even when Google never showed them', t('links').rows.map(r => r[0]).join() === 'magazine.test,links-only.test', t('links').rows);
  ok('active and quiet podcasts are apart', t('podcasts').rows.map(r => r[0]).includes('Trail Running Weekly') && t('quiet').rows.map(r => r[0]).join() === 'Old Trail Running');
  ok('a channel needs two searches', t('channels').rows.map(r => r[0]).includes('Shoe Lab') && !t('channels').rows.some(r => /^Once/.test(r[0])), t('channels').rows);
  ok('what readers opened next is there', t('interests').rows[0]?.[0] === 'Marathon', t('interests'));
  ok('it never claims to know an audience', !/your audience|reach|% of (the|your) audience|demographic/i.test(JSON.stringify({ v: p.verdict, n: p.notes, a: p.tables.map(x => [x.label, x.about, x.columns.map(c => c.label)]) })));
  const n = fake.calls.length, again = await h.research_quote({ view: 'audience', input: { ...input, topic: 'running trails' } });
  ok('ordinary searches are paid for once a country', !again.lines.some(l => /ordinary/.test(l.label)) && !again.lines.some(l => /first 20/.test(l.label)) && fake.calls.length === n, again.lines);
  ok('another language has no comparison rather than a false one', !(await h.research_quote({ view: 'audience', input: { ...input, locationCode: 2276 } })).lines.some(l => /ordinary/.test(l.label)));

  // Comparing.
  const b = await run('research_quote', { view: 'audience', input: { ...input, siteUrl: null, topic: 'waterproof boots', rivals: [], searches: ['waterproof boots', 'waterproof boots for kids', 'waterproof boots review', 'cheap waterproof boots', 'waterproof boots size'], podcasts: false, paths: false } });
  ok('what was not asked for says so, not zero', b.state === 'done' && (await h.research_result({ id: b.resultId })).payload.facts.find(f => f.label === 'Active podcasts').value === null, b.error);
  const home = await h.research_home({}), f = home.views.find(v => v.id === 'audiences').fields[0];
  ok('saved topics can be chosen to compare', f.options.length === 2 && f.options.some(o => o.value === String(a.resultId)), f);
  const c = await run('research_quote', { view: 'audiences', input: { a: String(a.resultId), b: String(b.resultId) } }), cp = (await h.research_result({ id: c.resultId })).payload;
  ok('comparing is free and splits shared from single sources', c.q.usd === 0 && cp.tables[0].rows.length > 0 && cp.tables[0].rows.every(r => r[2] != null && r[3] != null) && cp.tables.every(x => x.rows.every(r => r.length === x.columns.length)) && cp.tables[1].rows.some(r => r[0] === 'Trail Running Weekly'), cp.tables.map(x => x.rows.length));
  ok('one topic alone, or another view\'s result, is refused', /two different/.test((await run('research_quote', { view: 'audiences', input: { a: String(a.resultId), b: String(c.resultId) } })).error));

  // Outreach lists.
  const l = await h.outreach_add({ name: 'PR', resultId: a.resultId, table: 'sites', names: ['magazine.test', 'invented.test'] });
  const l2 = await h.outreach_add({ listId: l.listId, resultId: a.resultId, table: 'sites', names: ['magazine.test'] });
  const d = await h.outreach_list({ id: l.listId });
  ok('only rows of the result are saved, once, with the reason and the contact page', l.added === 1 && l2.added === 0 && l2.already === 1 && d.contacts[0].contact === 'https://magazine.test/contact' && /trail running; searches it is in/.test(d.contacts[0].why), d.contacts);
  await h.outreach_add({ listId: l.listId, resultId: a.resultId, table: 'podcasts', names: ['Trail Running Weekly'] });
  const e = await h.outreach_edit({ id: l.listId, edit: { status: { id: d.contacts[0].id, to: 'Contacted' }, note: { id: d.contacts[0].id, to: 'wrote' } } });
  ok('status and note are kept, and a made-up status is refused', e.contacts[0].status === 'Contacted' && e.contacts[0].note === 'wrote' && e.contacts[1].kind === 'Podcast' && /No such/.test(await err(h.outreach_edit({ id: l.listId, edit: { status: { id: 1, to: 'Sent' } } }))));
  ok('a table that is not of contacts is refused', /no longer exists/.test(await err(h.outreach_add({ name: 'x', resultId: a.resultId, table: 'words', names: ['x'] }))));
  ok('deleting the list takes its contacts', (await h.outreach_delete({ id: l.listId })).deleted && new ResearchStore(dir).db.prepare('SELECT COUNT(*) n FROM outreach_contact').get().n === 0);
}
console.log(`\n${pass} passed, ${fail} failed`);
sources.close(); client.close?.();
try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Windows may still hold a file */ }
process.exit(fail ? 1 : 0);
