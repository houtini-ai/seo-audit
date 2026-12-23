// Figures from services the user already has: Google Analytics, PageSpeed Insights, Bing, and telling Bing what changed.
// Every outside answer here is a stand-in in the shape the service documents. Nothing is asked of, or sent to, anyone.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { snapshotCrawl } from '../dist/audit/drift.js';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { NotRead } from '../dist/core/politeReader.js';
import { GoogleError } from '../dist/core/googleApi.js';
import { dbPathFor } from '../dist/core/paths.js';
import { postIndexNow, readBingFile, readSpeed, speedTest } from '../dist/core/research/connections.js';
import { researchHandlers } from '../dist/core/research/service.js';
import { saveUpload } from '../dist/core/uploads.js';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 1200)}`); } };
const throws = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
const dir = mkdtempSync(path.join(os.tmpdir(), 'connect-')), site = 'sc-domain:site.test', B = 'https://site.test', END = '2026-12-20', day = n => new Date(Date.parse(END) - n * 864e5).toISOString().slice(0, 10);

const adb = new AuditDatabase(dbPathFor(dir, site)), db = adb.db; adb.upsertProperty(site, 'apex');
const crawl = (id, at, pages) => { db.exec('DELETE FROM pages'); db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status, started_at, finished_at) VALUES (?, ?, 'site.test', 'completed', ?, ?)").run(id, B, at, at); const p = db.prepare("INSERT INTO pages (crawl_id, url, url_key, status_code, content_type, is_internal, indexable, title, word_count) VALUES (?, ?, ?, ?, 'text/html', 1, ?, ?, 300)"); for (const [u, s, i, t] of pages) p.run(id, B + u, B + u, s, i, t); snapshotCrawl(db, id, at); };
const base = [['/', 200, 1, 'Home'], ['/buy', 200, 1, 'Buy'], ['/read', 200, 1, 'Read'], ['/untagged', 200, 1, 'U'], ['/gone', 200, 1, 'G'], ['/hidden', 200, 1, 'H'], ['/wobble', 200, 1, 'W']];
crawl('one', '2026-12-10 10:00:00', base);
{ const g = db.prepare('INSERT INTO gsc_page_totals (date, page, page_key, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, ?, 0, 5)'), q = db.prepare('INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, 1, 10, 0.1, 5)');
  db.transaction(() => { for (let d = 0; d < 100; d++) { for (const [u, c] of [['/', 2], ['/buy', 5], ['/read', 9], ['/untagged', 1]]) g.run(day(d), B + u, B + u, c, c * 10); q.run(day(d), 'known search', `${B}/`, `${B}/`); } })(); }

const shown = new Map(), calls = []; let ga = null, speed = null, live = new Map(), keyFile = null, posts = [], answer = 200;
const google = { email: 'robot@project.test', call: async (url, o) => { calls.push({ url, ...o }); return ga(o.body); } };
const h = researchHandlers({ dataDir: () => dir, google: () => google, speed: (u, phone) => speed(u, phone), visit: async u => { if (shown.has(u)) return { url: u, status: 200, type: 'text/html', text: shown.get(u) }; throw new NotRead('no', 'http', 404); }, keyFile: async u => { calls.push({ keyFile: u }); return keyFile; }, indexNow: async b => { posts.push(b); return answer; }, probe: async l => l.map(({ url }) => ({ url, status: live.has(url) ? live.get(url) : 200 })) });
const run = async (view, input = {}) => { const q = await h.research_quote({ view, input: { siteUrl: site, ...input }, fresh: true }), { runId } = await h.research_run({ quoteId: q.quoteId }); let r; do { await new Promise(r => setTimeout(r, 10)); r = await h.research_progress({ runId }); } while (r.state === 'running'); const p = r.resultId ? (await h.research_result({ id: r.resultId })).payload : null; return { ...r, q, p, rows: id => p?.tables.find(t => t.id === id)?.rows ?? [], cols: id => p?.tables.find(t => t.id === id)?.columns.map(c => c.label) ?? [] }; };
const fits = r => r.p.tables.every(t => t.rows.every(x => x.length === t.columns.length)), fact = (r, l) => r.p.facts.find(f => f.label === l)?.value;

// 1. Google Analytics.
const rep = (rows, meta = {}) => ({ rows: rows.map(([d, m]) => ({ dimensionValues: d.map(value => ({ value })), metricValues: m.map(v => ({ value: String(v) })) })), rowCount: rows.length, metadata: meta });
const shop = (money = 50, ev = 4) => b => { const n = b.dimensions.map(d => d.name).join(); return n === 'hostName,landingPage' ? rep([[['site.test', '/buy?utm_source=x'], [60, 40, ev, money]], [['www.site.test', '/buy'], [40, 20, 0, 0]], [['site.test', '/read'], [200, 50, 0, 0]], [['other.test', '/x'], [7, 1, 0, 0]], [['site.test', '(not set)'], [3, 0, 0, 0]]], { currencyCode: 'GBP', subjectToThresholding: true }) : n === 'sessionSource,hostName,landingPage' ? rep([[['chatgpt.com', 'site.test', '/read'], [9, 5, 0, 0]], [['perplexity.ai', 'site.test', '/'], [2, 1, 0, 0]], [['chatgpt.com', 'other.test', '/'], [50, 1, 0, 0]], [['claudette.test', 'site.test', '/'], [1, 1, 0, 0]]]) : rep([[['Organic Search'], [310, 111, ev, money]], [['Direct'], [5, 1, 0, 0]]]); };
{
  ga = shop(); const r = await run('visits', { property: 'properties/123456789' });
  ok('visits beside clicks, page by page, both hosts and tracking tags joined', r.state === 'done' && r.q.usd === 0 && fits(r) && JSON.stringify(r.rows('pages').find(x => x[0] === `${B}/buy`)) === JSON.stringify([`${B}/buy`, 140, 100, 60, 4, 4, 50]), r.error ?? r.rows('pages'));
  ok('another site in the property is left out, and said', !JSON.stringify(r.rows('pages')).includes('other.test') && r.p.notes.some(n => /^7 visits were to another site/.test(n)) && r.p.notes.some(n => /^3 visits have no landing page/.test(n)) && fact(r, 'Visits from Google') === 300, r.p.notes);
  ok('a page Analytics never saw stands out', r.rows('pages').some(x => x[0] === `${B}/untagged` && x[1] === 28 && x[2] === 0)); ok('busy pages that lead to nothing are the headline', /^1 page had 50 or more visits/.test(r.p.verdict), r.p.verdict);
  ok('assistants are named by their own address only', JSON.stringify(r.rows('ai').map(x => [x[0], x[1]])) === '[["ChatGPT",9],["Perplexity",2]]', r.rows('ai'));
  ok('revenue in its currency; rows Google holds back are mentioned', r.cols('pages').includes('Revenue (GBP)') && r.p.notes.some(n => /holds back/.test(n)));
  ok('it only reads, over the days Search Console has', calls.every(c => c.scope.endsWith('analytics.readonly') && c.url.endsWith('/properties/123456789:runReport')) && calls[0].body.dateRanges[0].startDate === day(27) && calls[0].body.dateRanges[0].endDate === END, calls[0]);
  ga = shop(0, 0); const bare = await run('visits', { property: '123456789' }); ok('no key events set up: no columns of zeros, and no page is called useless', !bare.cols('pages').some(c => /Key events|Revenue/.test(c)) && fact(bare, 'Key events after Google') === null && !/no key event\./.test(bare.p.verdict) && fits(bare), [bare.cols('pages'), bare.p.verdict]);
  const e = async (status, reason, msg) => { ga = () => { throw new GoogleError(msg, status, reason); }; return (await run('visits', { property: '123456789' })).error; };
  ok('each missing step is named', /Turn on "Google Analytics Data API"/.test(await e(403, 'SERVICE_DISABLED', 'x')) && /add robot@project\.test as a Viewer/.test(await e(403, 'PERMISSION_DENIED', 'x')) && /digits only/.test(await e(400, null, 'Invalid')) && /enough for now/.test(await e(429, null, 'x')));
  ok('the G- number is refused with the reason', /not the one that starts with G-/.test((await run('visits', { property: 'G-ABC123' })).error ?? '')); ga = b => (b.dimensions.length === 2 ? rep([[['other.test', '/x'], [7, 1, 0, 0]]]) : rep([[['Direct'], [5, 1, 0, 0]]])); ok('the wrong property is caught', /measures another site/.test((await run('visits', { property: '123456789' })).error ?? '')); ga = () => rep([]); ok('no visits at all is said', /has no visits/.test((await run('visits', { property: '123456789' })).error ?? ''));
}

// 2. Speed.
const lh = (score, lcp, audits = {}) => ({ lighthouseResult: { lighthouseVersion: '13.0.1', categories: { performance: { score } }, audits: { 'largest-contentful-paint': { id: 'l', numericValue: lcp, score: 0.5 }, 'cumulative-layout-shift': { id: 'c', numericValue: 0.0123, score: 1 }, 'total-blocking-time': { id: 't', numericValue: 90, score: 1 }, ...audits } } });
{
  const fix = (id, title, s, extra = {}) => ({ [id]: { id, title, score: 0, metricSavings: s, ...extra } });
  ok('gains are read from new and old reports, and a pass is not a gain', readSpeed(lh(0.5, 3000, { ...fix('image-delivery-insight', 'Improve image delivery', { LCP: 900 }), ...fix('old', 'Old one', {}, { details: { overallSavingsMs: 300 } }), good: { id: 'good', title: 'G', score: 1, metricSavings: { LCP: 999 } }, note: { id: 'note', title: 'N', score: null, metricSavings: { LCP: 5 } } })).fixes.map(f => `${f.id}:${f.ms}`).join() === 'image-delivery-insight:900,old:300');
  const tested = []; speed = async (u, phone) => { tested.push([u, phone]); if (u.endsWith('/read')) throw new Error('Lighthouse returned error: NO_FCP'); return u.endsWith('/buy') ? lh(0.41, 4200, fix('image-delivery-insight', 'Improve image delivery', { LCP: 1500 })) : lh(0.93, 1800); };
  const r = await run('speed', { on: 'phone', most: '5' }); ok('the pages with the most clicks, as a phone', tested.length === 5 && tested.slice(0, 3).map(t => t[0]).join() === `${B}/read,${B}/buy,${B}/` && tested.every(t => t[1]) && fits(r), tested);
  ok('slowest first, with the gain that matters', r.rows('pages')[0][0] === `${B}/buy` && r.rows('pages')[0][2] === 41 && r.rows('pages')[0][3] === 4.2 && /^1 page of 4 takes over 2\.5/.test(r.p.verdict) && r.rows('fixes')[0][0] === 'Improve image delivery', r.p); ok('a page that failed is listed, not dropped', r.rows('failed').length === 1 && r.rows('failed')[0][0] === `${B}/read`);
  ok('the audit can use the figures', JSON.stringify(db.prepare('SELECT performance p, lcp_ms l, for_mobile m FROM page_cwv WHERE url_key = ?').get(`${B}/buy`)) === '{"p":0.41,"l":4200,"m":1}');
  tested.length = 0; await run('speed', { on: 'desktop', pages: ['/buy'] }); ok('or the pages you name', tested.length === 1 && tested[0][0] === `${B}/buy` && tested[0][1] === false, tested); ok('only on your own site', /another site/.test((await run('speed', { pages: ['https://else.test/'] })).error ?? ''));
  let n = 0; speed = async () => { if (++n > 2) throw new GoogleError('quota', 429, null); return lh(0.9, 1000); }; const cut = await run('speed', { most: '5' }); ok('out of free tests: what was done is kept, and it stops asking', n === 3 && cut.rows('pages').length === 2 && /^Stopped early: Google/.test(cut.p.notes[0]), cut.error ?? cut.p.notes);
  let sent; const t = speedTest('SECRET', async (u, o) => { sent = { u: String(u), o }; return new Response('{"error":{"message":"API key not valid","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}', { status: 400 }); }); const m = await throws(() => t(`${B}/`, true)); ok('the key never appears in an address or an error', !sent.u.includes('SECRET') && sent.o.headers['x-goog-api-key'] === 'SECRET' && !m.includes('SECRET') && /strategy=MOBILE/.test(sent.u), sent);
}

// 3. Bing's exports.
{
  const file = text => saveUpload(dir, Readable.from([Buffer.from(text)]));
  ok('each export is known by its columns', [[['Page', 'Citations']], [['Grounding query', 'Citations']], [['Keyword', 'Impressions', 'Clicks', 'CTR', 'Avg. Position']], [['URL', 'Clicks', 'Impressions']]].map(t => readBingFile([...t, ['https://a.test/', '5', '4', '1%', '2']]).kind).join() === 'ai-pages,ai-queries,queries,pages');
  ok('some other file is refused', /does not look like/.test(await throws(() => readBingFile([['Name', 'Price'], ['a', '1']]))) && /does not look like/.test(await throws(() => readBingFile([['Page', 'Citations'], ['hello there', '1']]))));
  db.prepare("UPDATE pages SET status_code = 404, indexable = 0 WHERE url_key = ?").run(`${B}/gone`);
  const r = await run('bing', { file: (await file(`Page,Citations\n${B}/read,"1,200"\n${B}/gone,30\n${B}/never,5\n`)) }); ok('cited pages beside Google, with the broken one first in words', r.state === 'done' && fits(r) && /^1 cited page is broken/.test(r.p.verdict) && JSON.stringify(r.rows('all')[0]) === JSON.stringify([`${B}/read`, 1200, 810, 8100, 'Works']) && r.rows('only').length === 2 && r.rows('all')[2][4] === 'Not in your last crawl', r.error ?? r.p);
  shown.set(`${B}/gone`, '<html><body>Back again</body></html>'); const back = await run('bing', { file: (await file(`Page,Citations\n${B}/gone,30\n`)) }); ok('a page mended since the crawl is not called broken', back.rows('all')[0]?.[4] === 'Works now' && !/broken/.test(back.p.verdict), back.error ?? back.p);
  const q = await run('bing', { file: (await file('Grounding query,Citations\nknown search,4\nnew thing,2\n')) }); ok('phrases, with what Google shows for the same words', q.rows('all')[0][3] === 900 && q.rows('all')[1][3] === 0 && /1 of the 2 phrases Copilot looked up was not shown/.test(q.p.verdict) && q.p.notes.some(n => /not what people typed/.test(n)), q.error ?? q.p);
  ok('another site\'s pages are refused', /another site/.test((await run('bing', { file: (await file('Page,Citations\nhttps://else.test/,3\n')) })).error ?? ''));
}

// 4. Telling Bing.
{
  ok('one crawl is not enough to say what changed', /only one so far/.test((await run('tell-bing')).error ?? ''));
  crawl('two', '2026-12-20 10:00:00', [['/', 200, 1, 'Home'], ['/buy', 200, 1, 'Buy now'], ['/read', 200, 1, 'Read'], ['/untagged', 200, 1, 'U'], ['/gone', 404, 0, 'G'], ['/hidden', 200, 0, 'H2'], ['/wobble', 200, 1, 'W'], ['/fresh', 200, 1, 'New'], ['/draft', 200, 0, 'Draft']]);
  const r = await run('tell-bing'), what = Object.fromEntries(r.rows('tell').map(x => [x[0].slice(B.length), x[1]])); ok('changed, new and gone; nothing hidden from search or left alone', JSON.stringify(Object.entries(what).sort()) === '[["/buy","Changed"],["/fresh","New"],["/gone","Gone"]]', r.error ?? r.rows('tell'));
  const key = r.p.indexNow.key; ok('looking sends nothing, and the key stays the same', !posts.length && /^[0-9a-f]{32}$/.test(key) && (await run('tell-bing')).p.indexNow.key === key);
  const send = o => h.indexnow_send({ resultId: r.resultId, confirm: true, ...o }); ok('no tick, no sending', /Tick the box/.test(await throws(() => send({ confirm: 'true' }))) && !posts.length);
  keyFile = { status: 404, text: '' }; ok('no key file, no sending', /not there yet/.test(await throws(() => send())) && !posts.length); keyFile = { status: 200, text: '<html>home</html>' }; ok('a site that answers every address with a page is not proof', /not there yet/.test(await throws(() => send())) && !posts.length);
  keyFile = { status: 200, text: `${key}\n` }; live.set(`${B}/gone`, 200); const s = await send(); ok('each page is read again, and one that came back is skipped', s.sent === 2 && s.skipped.length === 1 && /so it is not gone/.test(s.skipped[0].why) && posts.length === 1 && posts[0].host === 'site.test' && posts[0].keyLocation === `${B}/${key}.txt` && posts[0].urlList.sort().join() === `${B}/buy,${B}/fresh`, [s, posts]);
  live.set(`${B}/gone`, 404); await send(); ok('nothing is told twice', posts.length === 2 && posts[1].urlList.join() === `${B}/gone`, posts); ok('and the list empties', (await run('tell-bing')).rows('tell').length === 0);
  const { ResearchStore } = await import('../dist/core/research/store.js'); const st = new ResearchStore(dir); st.db.exec('DELETE FROM indexnow_sent'); answer = 429; const again = await run('tell-bing'), m = await throws(() => send({ resultId: again.resultId })); ok('a refusal is said, and not counted as told', /too many for now/.test(m) && st.db.prepare('SELECT COUNT(*) FROM indexnow_sent').pluck().get() === 0, m); st.close();
  let to; ok('the message goes to one fixed address', (await postIndexNow({ a: 1 }, async (u, o) => { to = [u, o.method]; return new Response(null, { status: 202 }); })) === 202 && to.join() === 'https://api.indexnow.org/indexnow,POST');
}
adb.close(); console.log(`\n${pass} passed, ${fail} failed`);
try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Windows may still hold a file */ }
process.exit(fail ? 1 : 0);
