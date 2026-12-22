// Stories and PR: reading articles and what they cite, cited pages that could be beaten, own pages worth
// pitching, stories to react to, the calendar, competitors' new links, alerts, and the outreach rules.
// Made-up sites and services: no network, no key, no cost, and nothing is sent anywhere.
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DataForSeoClient } from '../dist/core/DataForSeoClient.js';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { dbPathFor } from '../dist/core/paths.js';
import { NotRead } from '../dist/core/politeReader.js';
import { citedKind, promotes, readArticle, writerName } from '../dist/core/article.js';
import { alerts, claimAlert, digest, runAlert, send, webhookArg } from '../dist/core/research/alerts.js';
import { readCited } from '../dist/core/research/beatable.js';
import { easter, releases, shoppingDates } from '../dist/core/research/calendar.js';
import { chosen, writersOf } from '../dist/core/research/cited.js';
import { judge } from '../dist/core/research/pitchable.js';
import { isDeal, oneEach, risingSearches, worldNews } from '../dist/core/research/stories.js';
import { researchHandlers } from '../dist/core/research/service.js';
import { ResearchStore } from '../dist/core/research/store.js';
import { PAID_CALLS } from '../dist/core/research/types.js';
import { VIEWS } from '../dist/core/research/views.js';
import { storyLinks } from '../dist/core/siteKind.js';
import { SourceClient } from '../dist/core/sources/SourceClient.js';
import { fakeDataForSeo } from './fixtures/research/fake-dataforseo.mjs';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 900)}`); } };
const err = async p => { try { await p; return ''; } catch (e) { return e.message; } };
globalThis.fetch = u => Promise.reject(new Error(`network: ${u}`));
const dir = mkdtempSync(path.join(os.tmpdir(), 'stories-')), day = n => new Date(Date.now() - n * 86400000), iso = d => d.toISOString().slice(0, 10);
const filler = 'Plenty of ordinary words about running on hills in the rain, and what to wear for it. '.repeat(8);
const article = (o = {}) => `<html><head><title>${o.title ?? 'Trail shoes tested'} - Mag</title><meta property="og:title" content="${o.title ?? 'Trail shoes tested'}"><meta property="og:site_name" content="The Mag"><script type="application/ld+json">${JSON.stringify({ '@type': 'NewsArticle', datePublished: (o.date ?? day(5)).toISOString(), author: { '@type': 'Person', name: o.author ?? 'Ana Writer' } })}</script></head><body><nav><a href="https://nav.test/x">Nav</a></nav><article><h1>${o.title ?? 'Trail shoes tested'}</h1><p>${filler}</p>${o.body ?? ''}<p>${filler}</p></article><footer><a href="https://foot.test/">Foot</a></footer></body></html>`;

// 1. Articles and their links.
{
  const a = readArticle(article({ body: '<p>A <a href="https://study.test/research/falls">study by a university</a> found this. It rained.</p><p><a href="https://pic.test/a"><img src="x"></a></p><div><a href="https://card.test/a">Read more</a></div>' }), 'https://mag.test/a');
  ok('title, day and writer are read', a.title === 'Trail shoes tested' && a.date === iso(day(5)) && a.author === 'Ana Writer', a);
  ok('only links in a sentence count: not menus, pictures or cards', a.links.length === 1 && a.links[0].sentence === 'A study by a university found this.', a.links);
  ok('a page with next to no writing is not an article', !readArticle('<article><p>Short</p></article>', 'https://mag.test/b').body);
  ok('a desk, a site or a team is not a writer', ['News Desk', 'The Mag Staff', 'admin', 'Ana'].every(n => writerName(n, 'The Mag') === null) && writerName('By Ana de Writer, Editor') === 'Ana de Writer');
  const k = (url, sentence = '') => citedKind({ url, host: new URL(url).hostname.replace(/^www\./, ''), sentence, anchor: '' });
  ok('kinds of source are told apart', [k('https://www.ons.gov.uk/x'), k('https://doi.org/10.1/x'), k('https://a.test/shoe-size-calculator'), k('https://a.test/x', 'A survey of 2,000 runners says so.'), k('https://www.reddit.com/r/running/comments/1'), k('https://github.com/a/b'), k('https://a.test/')].join() === 'Official data,Study,Tool,Survey,Forum or discussion,Software or instructions,Company or other site',
    [k('https://www.ons.gov.uk/x'), k('https://doi.org/10.1/x'), k('https://a.test/shoe-size-calculator'), k('https://a.test/x', 'A survey of 2,000 runners says so.'), k('https://www.reddit.com/r/running/comments/1'), k('https://github.com/a/b'), k('https://a.test/')]);
  ok('a shop selling tools is not a tool', k('https://shop.test/tools/drill') !== 'Tool');
  ok('share buttons and "get our app" links are the site promoting itself', promotes('https://www.reddit.com/submit?url=https%3A%2F%2Fwww.runningmag.test%2Fa', 'runningmag.test') && promotes('https://play.google.com/store/apps/details?id=com.runningmag', 'runningmag.test') && !promotes('https://play.google.com/store/apps/details?id=com.other', 'runningmag.test') && !promotes('https://study.test/a', 'runningmag.test'));
  ok('stories are found on a front page, tags and shops are not', storyLinks('<a href="/best-trail-shoes-of-the-year">a</a><a href="/tag/a-b-c-d-e">t</a><a href="/2026/12/x">d</a><a href="https://other.test/a-b-c-d-e">o</a><a href="/products/a-b-c-d-e">p</a>', 'https://mag.test/').length === 2);
}

// 2. Counting by publication.
{
  const art = (u, links, o = {}) => ({ url: u, title: 'Trail shoes', date: iso(day(3)), author: 'Ana Writer', body: true, links, ...o }), l = (url, x = {}) => ({ url, host: new URL(url).hostname, anchor: 'a', sentence: 'S.', sponsored: false, ...x });
  const s = { site: 'mag.test', name: 'Mag', found: 5, error: null, dropped: { own: 0, social: 0, shop: 0, furniture: 0 }, articles: Array.from({ length: 5 }, (_, i) => art(`https://mag.test/${i}`, [l('https://every.test/x'), ...(i === 0 ? [l('https://src.test/a'), l('https://src.test/a'), l('https://www.mag.test/b'), l('https://x.com/a'), l('https://paid.test/a', { sponsored: true })] : [])])) };
  const k = chosen(s, new Set(['mag.test']));
  ok('own pages, social, paid and what every article carries are left out, and counted', k.length === 1 && k[0].host === 'src.test' && JSON.stringify(s.dropped) === '{"own":1,"social":1,"shop":1,"furniture":5}', s.dropped);
  const w = writersOf([{ ...s, articles: s.articles.slice(0, 2) }, { ...s, site: 'other.test', articles: [art('https://other.test/1', [])] }], () => true);
  ok('a writer needs two recent articles, and one who writes for two sites is marked', w.length === 1 && w[0].articles.length === 2 && w[0].freelance === true, w);
  ok('old articles, or ones about something else, do not make a writer', writersOf([{ ...s, articles: s.articles.map(a => ({ ...a, date: iso(day(200)) })) }], () => true).length === 0 && writersOf([s], () => false).length === 0);
}

// 3. Cited pages that could be beaten.
{
  const read = (text, url = 'https://s.test/a/stats', o = {}, asked = 'https://s.test/a/stats') => readCited({ url, status: 200, type: 'text/html', text }, asked, { kind: 'Statistics page', old: 24, market: 2840, now: new Date('2026-12-01T00:00:00Z'), ...o }), has = (r, x) => r.reasons.includes(x);
  const figures = '<p>10% 20% 30% of people. ' + filler.repeat(3) + '</p>';
  ok('a deep page that lands on the home page has moved', read('<h1>Home</h1>', 'https://s.test/').state === 'moved');
  ok('a page that says it is gone is gone', read('<h1>Page not found</h1>').state === 'gone');
  ok('old figures are found by the year named, and this year\'s are not', has(read('<h1>Running statistics 2023</h1>'), 'Old figures') && !has(read('<h1>Running statistics 2026</h1>'), 'Old figures') && !has(read('<h1>Running statistics 2025</h1>'), 'Old figures'));
  ok('a page with no year is not called old', read('<h1>Running statistics</h1>').reasons.length === 0);
  ok('a newer edition is seen when the page links to it', has(read('<h1>Report</h1><a href="/r/2026">2026</a>', 'https://s.test/r/2024', {}, 'https://s.test/r/2024'), 'A newer edition exists') && !has(read('<h1>Report</h1><a href="/r/2023">2023</a>', 'https://s.test/r/2024', {}, 'https://s.test/r/2024'), 'A newer edition exists'));
  ok('another country is said only when the title names one', has(read('<h1>UK running statistics</h1>'), 'Another country') && !has(read('<h1>UK and US running statistics</h1>'), 'Another country') && !has(read('<h1>Running statistics</h1>'), 'Another country'));
  ok('figures with no method are found, and a named sample clears it', has(read(`<h1>Stats</h1>${figures}`), 'No method or source given') && !has(read(`<h1>Stats</h1>${figures}<p>We surveyed 2,000 runners.</p>`), 'No method or source given'));
  ok('a company page is not asked for a method', !has(read(`<h1>Stats</h1>${figures}`, undefined, { kind: 'Company or other site' }), 'No method or source given'));
}

// 4. Own pages worth pitching.
{
  const j = (text, o = {}) => judge({ page: '/a', title: 'Shoe tests', h1: null, chunks: [{ heading: 'Shoe tests', text }], dated: '2026-11-01', author: true, noindex: false, rising: null, ...o });
  const good = 'We tested 40 shoes with a treadmill over six weeks. The lightest were 12% faster on hills.';
  ok('figures of its own, how, when and who: ready', j(good).verdict === 'Ready', j(good));
  ok('someone else\'s figures are not a story', j('A report says 40% of people run. The market is worth $4 billion.').verdict === 'Not a story' && j('A report says 40% of people run.').signals.length === 0);
  ok('what is missing is said', j(good, { author: false }).missing.join() === 'Name the person behind it, who can be quoted' && j('We tested a lot. Our data shows 31% fell over.').missing.some(m => /how it was done|How many|how many/.test(m)));
}

// 5. Stories.
const site = 'sc-domain:myshoes.test';
{ const adb = new AuditDatabase(dbPathFor(dir, site)); adb.upsertProperty(site, 'apex'); adb.db.prepare("UPDATE property_meta SET last_synced_at = '2026-12-01'").run();
  const ins = adb.db.prepare('INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position) VALUES (?,?,?,?,?,?,?,?)');
  for (let d = 0; d < 56; d++) for (const [q, now, was] of [['carbon plate', 40, 10], ['trail socks', 10, 10], ['tiny thing', 1, 0]]) ins.run(iso(day(d + 4)), q, 'https://myshoes.test/', 'https://myshoes.test/', 1, d < 28 ? now : was, 0.02, 5);
  ok('a search shown far more than the month before is rising; a flat or tiny one is not', risingSearches(adb).map(r => r.query).join() === 'carbon plate' && risingSearches(adb)[0].growth === 300, risingSearches(adb));
  adb.close(); }
{
  ok('one story on many sites is one row, with the others counted', (() => { const l = oneEach([['Carbon plate shoes banned from fell races', 'a'], ['Fell races: carbon plate shoes banned', 'b'], ['New socks for winter runners arrive', 'c']].map(([title, from]) => ({ title, from, about: '', url: `https://${from}.test`, at: null, via: 'Your feeds' }))); return l.length === 2 && l[0].also.join() === 'b'; })());
  ok('two stories that only share the topic stay two', oneEach(['Carbon plate shoes explained', 'Carbon plate shoes banned from fell races'].map((title, i) => ({ title, from: `${i}`, about: '', url: '', at: null, via: 'Your feeds' })), ['carbon plate shoes']).length === 2);
  ok('shopping deals are not stories, and money in the news is', isDeal('Save $750 on the Asus V16') && isDeal('Trail shoes 40% off today') && !isDeal('Nike to spend $750 million on trail shoes') && !isDeal('Runners save energy with new shoes'));
  ok('a sentence instead of data is passed on as the reason', /could not be searched: Your query was too short/.test(await err(worldNews({ sources: { get: async () => ({ body: 'Your query was too short.' }) } }, 'x'))));
  ok('no stories, or a stray control character, is not a failure', !(await worldNews({ sources: { get: async () => ({ body: '{}' }) } }, 'x')).articles && (await worldNews({ sources: { get: async () => ({ body: '{"articles":[{"title":"a\u0001b"}]}' }) } }, 'x')).articles.length === 1);
}

// 6. The calendar.
{
  ok('Easter and the shopping dates are right', iso(easter(2027)) === '2027-03-28' && iso(easter(2024)) === '2024-03-31' && iso(shoppingDates(2027, 'US').find(x => x[1] === 'Black Friday')[0]) === '2027-11-26' && iso(shoppingDates(2027, 'GB').find(x => x[1] === 'Mothering Sunday')[0]) === '2027-03-07' && iso(shoppingDates(2027, 'US').find(x => x[1] === "Mother's Day")[0]) === '2027-05-09');
  ok('a release with no date is dropped, not guessed', releases('<rss><channel><item><title>Retail sales</title><link>https://a</link><pubDate>Fri, 22 Jan 2027 07:00:00 GMT</pubDate></item><item><title>None</title></item></channel></rss>').map(h => h.date).join() === '2027-01-22');
}

// 7. The views, end to end.
const rss = l => `<?xml version="1.0"?><rss><channel><title>F</title>${l.map(([t, u, n]) => `<item><title>${t}</title><link>${u}</link><description>${t}</description><pubDate>${day(n).toUTCString()}</pubDate></item>`).join('')}</channel></rss>`;
const mags = ['one.test', 'two.test'], pages = {};
for (const m of mags) {
  pages[`https://${m}/`] = `<meta property="og:site_name" content="${m}">${[1, 2, 3].map(i => `<a href="/a-story-about-shoes-${i}">x</a>`).join('')}`;
  for (const i of [1, 2, 3]) pages[`https://${m}/a-story-about-shoes-${i}`] = article({ author: m === 'one.test' ? 'Ana Writer' : 'Bo Other', body: `<p>According to <a href="https://stats.test/running-statistics-2022">running statistics</a>, many run.</p>${i === 1 ? '<p>See <a href="https://dead.test/old/survey">a survey of runners</a> for more.</p><p>And <a href="https://wall.test/a/page">this page</a> too.</p><p>And <a href="https://file.test/a/report">this file</a> too.</p>' : ''}` });
}
pages['https://stats.test/running-statistics-2022'] = `<h1>Running statistics 2022</h1><p>${filler}</p>`;
pages['https://file.test/a/report'] = '%PDF-1.7';
pages['https://feed.test/'] = '<link type="application/rss+xml" href="/rss">';
pages['https://feed.test/rss'] = rss([['Carbon plate shoes banned from fell races', 'https://feed.test/1', 1], ['Old carbon plate story', 'https://feed.test/2', 60], ['Bank rates held again', 'https://feed.test/3', 1], ['Save $90 on carbon plate shoes', 'https://feed.test/4', 1]]);
const visited = [];
const visit = async u => { visited.push(u); if (/dead\.test/.test(u)) throw new NotRead('dead.test answered 404.', 'http'); if (!pages[u]) throw new NotRead(`${new URL(u).hostname} asks automated readers to stay out.`, 'robots'); return { url: u, status: 200, type: 'text/html', text: pages[u] }; };
const net = [], sources = new SourceClient(dir, { sleep: async () => {}, fetchImpl: async u => { net.push(String(u)); return new Response(/news\.google/.test(u) ? rss([['Carbon plate shoes explained - Mag', 'https://news.google.com/1', 1]]).replace('</item>', '<source url="https://mag.test">Mag</source></item>') : /nager/.test(u) ? JSON.stringify([{ date: iso(day(-60)), name: 'Shoe Day', global: true }]) : '{}', { status: 200 }); } });
// Close when they share a word that matters: enough to test the ordering without the model.
const VOCAB = ['carbon', 'plate', 'shoes', 'fell', 'bank', 'rates'], embed = async l => l.map(t => { const v = Float32Array.from(VOCAB, w => Number(t.toLowerCase().includes(w))), n = Math.hypot(...v) || 1; return v.map(x => x / n); });
const fake = fakeDataForSeo(), client = new DataForSeoClient('u', 'p', path.join(dir, 'dfs.db'), 20, { fetchImpl: fake.fetchImpl }), posted = [];
const h = researchHandlers({ dataDir: () => dir, dfs: () => client, visit, sources: () => sources, embed, score: async (_q, p) => p.map(() => -5), post: async (u, t) => { posted.push([u, t]); } });
const run = async (view, input) => { const q = await h.research_quote({ view, input: { siteUrl: null, locationCode: 2840, ...input } }); const { runId } = q.saved ? {} : await h.research_run({ quoteId: q.quoteId }); let r = { resultId: q.saved?.id, state: 'done' }; if (runId) do { await new Promise(r => setTimeout(r, 10)); r = await h.research_progress({ runId }); } while (r.state === 'running'); const p = r.resultId ? (await h.research_result({ id: r.resultId })).payload : null; return { q, ...r, p, t: k => p.tables.find(x => x.id === k), at: (k, c) => p.tables.find(x => x.id === k).columns.findIndex(x => x.key === c) }; };
const fits = r => r.p.tables.every(x => x.rows.every(y => y.length === x.columns.length));
{
  const c = await run('cited', { publications: ['one.test', 'two.test', 'shut.test'], each: '10', topic: 'shoes' });
  ok('what publications cite: ordered by publications, not links', c.state === 'done' && fits(c) && c.t('sources').rows[0][0] === 'stats.test' && c.t('sources').rows[0][c.at('sources', 'pubs')] === 2, c.error ?? c.t('sources'));
  ok('a site that could not be read says why and has no figures', c.t('publications').rows.find(r => r[0] === 'shut.test')[1] === null && /stay out/.test(JSON.stringify(c.t('publications').rows)));
  ok('no AI answers held means unknown, not zero', c.t('sources').rows[0][c.at('sources', 'ai')] === null, c.t('sources').columns);
  ok('writers are saved to outreach with the reason, and no address is made up', c.t('writers').rows.length === 2 && !/@/.test(JSON.stringify(c.t('writers').rows)));
  ok('free, and nothing was bought', c.q.usd === 0 && fake.calls.length === 0);
  const b = await run('beatable', { from: String(c.resultId), old: '24', limit: '50' });
  ok('dead first, then old; one that could not be read is not called weak', b.state === 'done' && fits(b) && b.t('pages').rows.map(r => r[1]).join('|') === 'Dead link (404)|Old figures' && b.t('unread').rows.map(r => r[0]).sort().join() === 'https://file.test/a/report,https://wall.test/a/page', b.error ?? b.p.tables.map(t => t.rows));
  ok('everyone who cites them is listed', b.t('who').rows.length === 2 + 6, b.t('who').rows);
  ok('without a saved result it is refused', /Choose a saved result/.test((await run('beatable', { from: '' })).error));
  const s = await run('stories', { siteUrl: site, topics: ['carbon plate'], feeds: ['feed.test', 'shut.test', 'not an address'], days: '7', official: false, news: true, world: false });
  ok('only recent, relevant stories, no deals; one matching a rising search leads', s.state === 'done' && fits(s) && s.t('stories').rows.length === 2 && s.t('stories').rows.every(r => /Carbon/.test(r[0]) && /carbon plate/.test(r[s.at('stories', 'up')])), s.error ?? s.t('stories').rows);
  ok('the publisher\'s name is taken off a Google News title', s.t('stories').rows.some(r => r[0] === 'Carbon plate shoes explained' && r[1] === 'Mag'), s.t('stories').rows);
  ok('a mistyped address is named, and the rest still runs', s.t('read').rows.some(r => r[0] === 'not an address' && /not a web address/.test(r[2])));
  ok('a feed that could not be read is named', /stay out/.test(s.t('read').rows.find(r => r[0] === 'shut.test')[2]));
  ok('no topic is refused in plain words', /Add at least one topic/.test((await run('stories', { topics: [] })).error));
  const k = await run('calendar', { siteUrl: site, topics: ['shoes'], stats: false });
  ok('the calendar puts dates that match a topic first, with a start date', k.state === 'done' && fits(k) && k.t('dates').rows[0][1] === 'Shoe Day' && k.t('dates').rows[0][k.at('dates', 'start')] === iso(day(-18)), k.error ?? k.t('dates').rows[0]);
  ok('every date is in the next 12 months', k.t('dates').rows.every(r => r[0].slice(0, 7) >= iso(day(0)).slice(0, 7) && r[0] <= iso(day(-366))));
  const r = await run('rival-coverage', { rivals: ['rival-a.test', 'rival-b.test'], names: ['Rival A'], days: '30' });
  ok('competitor coverage is quoted, stays within the price and leaves spam out', r.state === 'done' && fits(r) && r.q.usd > 0 && r.spentUsd <= r.q.usd + 1e-9 && r.t('links').rows[0][0] === 'both.test' && r.t('links').rows[0][2] === 2 && r.t('links').rows[0][r.at('links', 'rank')] === 60 && !JSON.stringify(r.t('links').rows).includes('spam.test'), r.error ?? r.t('links').rows);
  ok('news about them comes with its publisher and date', r.t('news').rows[0]?.[2] === 'Mag' && r.t('news').rows[0][3] === iso(day(1)), r.t('news').rows);
  const p = await run('pitchable', { siteUrl: site });
  ok('a site with no pages is asked to crawl first', /Crawl it first/.test(p.error), p.error);

  // 8. Alerts.
  const db = new ResearchStore(dir);
  ok('nothing is ever sent until the user makes an alert', alerts(db).length === 0 && posted.length === 0);
  ok('making or testing one needs this dashboard\'s own page', PAID_CALLS.has('alert_save') && PAID_CALLS.has('alert_test'));
  ok('only an https address is taken', ['http://a.test/x', 'https://u:p@a.test/', 'nope', ''].every(x => { try { webhookArg(x); return false; } catch { return true; } }) && webhookArg(' https://hooks.test/a ') === 'https://hooks.test/a');
  ok('another view\'s result can\'t become an alert', /Stories to react to/.test(await err(h.alert_save({ resultId: c.resultId, every: 'day', webhook: 'https://hooks.test/a' }))));
  await h.alert_save({ resultId: s.resultId, every: 'day', webhook: 'https://hooks.test/secret' });
  const home = await h.research_home({});
  ok('the page is shown where it goes, never the secret address', home.alerts[0].host === 'hooks.test' && !JSON.stringify(home).includes('secret'));
  ok('it is not due yet', claimAlert(db) === null);
  const later = new Date(Date.now() + 2 * 86400000), due = claimAlert(db, later);
  ok('when due it is taken once', !!due && claimAlert(db, later) === null);
  const asked = net.length, ctx = { dataDir: dir, store: db, say: () => {}, embed, visit, sources, maxSerpAgeDays: 0, paid: () => { throw new Error('paid'); } }, post = async (u, t) => { posted.push([u, t]); };
  ok('stories already seen are not sent again, and Google News is not asked', (await runAlert(db, due, ctx, post)) === 'Nothing new, so nothing was sent.' && posted.length === 0 && net.length === asked);
  pages['https://feed.test/rss'] = rss([['Carbon plate shoes pass a new test', 'https://feed.test/9', 1]]);
  ok('a new one is sent, with its link', (await runAlert(db, due, ctx, post)) === 'Sent 1 new.' && posted.length === 1 && posted[0][0] === 'https://hooks.test/secret' && /feed\.test\/9/.test(posted[0][1]), posted);
  pages['https://feed.test/rss'] = rss([['Carbon plate shoes win a race', 'https://feed.test/10', 1]]);
  const again = db.db.prepare('SELECT * FROM story_alert').get();
  ok('a failed send says so and tries the same story next time', /Failed: no/.test(await runAlert(db, again, ctx, async () => { throw new Error('no'); })) && !db.db.prepare('SELECT seen FROM story_alert').get().seen.includes('feed.test/10') && /Failed/.test(alerts(db)[0].lastResult));
  const sent = [], fakeSend = status => async (u, o) => { sent.push([JSON.parse(o.body), o.redirect, !!o.dispatcher]); return new Response(null, { status }); };
  await send('https://hooks.slack.test/a', 'hi', fakeSend(200)); await send('https://discord.com/api/webhooks/1', 'x'.repeat(5000), fakeSend(204));
  ok('each service gets the shape it reads, and Discord no more than it takes', sent[0][0].text === 'hi' && sent[1][0].content.length === 1900 && sent.every(x => x[1] === 'manual' && x[2]), sent.map(x => Object.keys(x[0])));
  ok('a redirect is not followed, and counts as a failure', /answered 302/.test(await err(send('https://hooks.test/a', 'hi', fakeSend(302)))));
  let reached = 0; const listener = createServer(c => { reached++; c.destroy(); }); await new Promise(r => listener.listen(0, '127.0.0.1', r));
  const inside = await Promise.all(['127.0.0.1', 'localhost', '[::ffff:127.0.0.1]'].map(async x => { try { await send(`https://${x}:${listener.address().port}/`, 'hi'); return 'sent'; } catch (e) { return `${e.message} ${e.cause?.message ?? ''}`; } }));
  listener.close();
  ok('an address inside the network is refused before anything connects', reached === 0 && inside.every(m => m !== 'sent'), [reached, inside]);
  ok('nothing new gives no message', digest('x', s.p, new Set(s.t('stories').rows.map(x => x[s.at('stories', 'link')]))).text === null);
  await h.alert_delete({ id: alerts(db)[0].id });
  ok('stopping it removes it and its address', alerts(db).length === 0);

  // 9. Outreach rules.
  const name = c.t('writers').rows[0][0], l = await h.outreach_add({ name: 'PR', resultId: c.resultId, table: 'writers', names: [name] }), l2 = await h.outreach_add({ name: 'Other', resultId: c.resultId, table: 'writers', names: [name] });
  let d = await h.outreach_list({ id: l.listId });
  ok('a writer is saved as one, with a link to an article', d.contacts[0].kind === 'Writer' && /^https:/.test(d.contacts[0].link), d.contacts);
  await h.outreach_edit({ id: l.listId, edit: { status: { id: d.contacts[0].id, to: 'Contacted' } } });
  ok('no follow-up is suggested on the day', !(await h.outreach_list({ id: l.listId })).contacts[0].followUp);
  db.db.prepare('UPDATE outreach_contact SET contacted_at = ? WHERE id = ?').run(day(8).toISOString(), d.contacts[0].id);
  ok('after a week one is, and not again once it is sent', (await h.outreach_list({ id: l.listId })).contacts[0].followUp && !(await h.outreach_edit({ id: l.listId, edit: { status: { id: d.contacts[0].id, to: 'Followed up' } } })).contacts[0].followUp);
  d = await h.outreach_edit({ id: l.listId, edit: { never: d.contacts[0].id } });
  ok('"never contact" takes them off every list', d.contacts.length === 0 && d.never.length === 1 && (await h.outreach_list({ id: l2.listId })).contacts.length === 0);
  const back = await h.outreach_add({ listId: l.listId, resultId: c.resultId, table: 'writers', names: [name] });
  ok('and keeps them off', back.added === 0 && back.never === 1 && back.already === 0, back);
  await h.outreach_edit({ id: l.listId, edit: { allow: d.never[0].key } });
  await h.outreach_add({ listId: l.listId, resultId: c.resultId, table: 'writers', names: c.t('writers').rows.map(x => x[0]) });
  db.db.prepare('UPDATE outreach_contact SET added_at = ?').run(day(200).toISOString());
  const first = db.db.prepare('SELECT id FROM outreach_contact WHERE list_id = ?').get(l.listId).id;
  db.db.prepare("UPDATE outreach_contact SET status = 'Replied' WHERE id = ?").run(first);
  ok('writers nobody wrote to are not kept for ever; the others are', (await h.outreach_list({ id: l.listId })).contacts.map(x => x.id).join() === String(first));
  db.close();
}
ok('no address is ever fetched twice in one run of a view', visited.filter(u => u === 'https://dead.test/old/survey').length === 1);
ok('every view here says it is about stories, not sending', VIEWS.filter(v => v.group === 'Stories and PR').length === 6);
console.log(`\n${pass} passed, ${fail} failed`);
sources.close(); client.close?.();
try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Windows may still hold a file */ }
process.exit(fail ? 1 : 0);
