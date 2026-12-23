// Links from other sites (won and lost, broken linked pages, mentions, Google's own list), files a user adds,
// and the four link checks. The vendor and the web are stand-ins; the upload goes through a real local server.
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { CHECKS } from '../dist/audit/checks.js';
import { isPaidLink, LINK_CHECKS } from '../dist/audit/checks-links.js';
import { WORKSTREAMS, workstreamOf } from '../dist/audit/workstreams.js';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { DataForSeoClient } from '../dist/core/DataForSeoClient.js';
import { dbPathFor } from '../dist/core/paths.js';
import { reread } from '../dist/core/research/reread.js';
import { NotRead, politeReader } from '../dist/core/politeReader.js';
import { readLinkFile, readMention, slugWords, wordAt } from '../dist/core/research/links.js';
import { researchHandlers } from '../dist/core/research/service.js';
import { dropUpload, figure, parseTable, readTable, saveUpload, textOf, uploadPath } from '../dist/core/uploads.js';
import { startDashboardServer, stopDashboardServer } from '../dist/core/webServer.js';
import { fakeDataForSeo } from './fixtures/research/fake-dataforseo.mjs';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 1200)}`); } };
const dir = mkdtempSync(path.join(os.tmpdir(), 'links-')), site = 'sc-domain:site.test', B = 'https://site.test';
const throws = async f => { try { await f(); return ''; } catch (e) { return e.message; } };

// 1. Files.
{
  ok('commas, semicolons and tabs; quotes, line breaks inside them, and a byte-order mark', JSON.stringify(parseTable('\uFEFFa,b\r\n"x, ""y""\nz",2\r\n\r\n')) === '[["a","b"],["x, \\"y\\"\\nz","2"]]' && parseTable('a;b\n1,5;2')[1].join('|') === '1,5|2' && parseTable('a\tb\n1\t2')[1][1] === '2');
  ok('figures as exports write them; words are not figures', figure('1,234') === 1234 && figure('12.5%') === 12.5 && figure('n/a') === null && figure('') === null && figure('0') === 0);
  const id = await saveUpload(dir, Readable.from([Buffer.from('a,b\n'), Buffer.from('1,2')])), same = await saveUpload(dir, Readable.from([Buffer.from('a,b\n1,2')]));
  ok('a file is kept under a name made from its contents, and read back', id === same && readTable(uploadPath(dir, id))[1][1] === '2');
  ok('no name can point outside the folder', (await Promise.all(['../x', `..${path.sep}..`, id + '/..', '', null, 'a'.repeat(32)].map(x => throws(() => uploadPath(dir, x))))).every(m => /Choose the file again/.test(m)));
  ok('too big, or empty, is refused and leaves nothing', /over 0 MB/.test(await throws(() => saveUpload(dir, Readable.from([Buffer.alloc(100)]), 50))) && /empty/.test(await throws(() => saveUpload(dir, Readable.from([])))) && readdirSync(path.join(dir, '_uploads')).length === 1);
  const old = new Date(Date.now() - 2 * 864e5); utimesSync(uploadPath(dir, id), old, old); const z = await saveUpload(dir, Readable.from([gzipSync('hello log')]));
  ok('one nobody used goes after a day', !existsSync(path.join(dir, '_uploads', id)));
  let t = ''; for await (const c of textOf(uploadPath(dir, z))) t += c; ok('a .gz is unpacked as it is read', t === 'hello log'); dropUpload(dir, z); ok('and it is gone once dropped', !existsSync(path.join(dir, '_uploads', z)));
  const x = await saveUpload(dir, Readable.from([Buffer.from('PK\x03\x04zip')])); ok('a zip or Excel file is named as one', /zip or Excel/.test(await throws(() => readTable(uploadPath(dir, x))))); dropUpload(dir, x);
  const w = await saveUpload(dir, Readable.from([Buffer.from('\uFEFFUrl,Clicks\n"a",3', 'utf16le')])); ok('the UTF-16 some Microsoft tools write', readTable(uploadPath(dir, w))[1][1] === '3'); dropUpload(dir, w);
}
// 2. What another page says.
{
  const page = (h, n = 'Acme', a) => readMention(`<body>${h}</body>`, 'https://blog.test/p', 'site.test', n, a);
  ok('a link counts on any of the domain\'s hosts, and a lookalike does not', page('<a href="//www.site.test/x">x</a>').links && !page('<a href="https://notsite.test/">x</a>').links && !page('<a href="https://site.test.evil.test/">x</a>').links);
  ok('a name is a word of its own', page('<p>We like Acme.</p>').names && !page('<p>Acmeology</p>').names && !page('<script>Acme</script>').names && wordAt('the ACME  Tools shop', 'acme tools') === 4);
  ok('the sentence it is in is quoted', page('<p>First one.</p><p>We like Acme a lot.</p>').quote.startsWith('We like Acme'), page('<p>First one.</p><p>We like Acme a lot.</p>').quote);
  ok('a word the page must also say', !page('<p>Acme, a village</p>', 'Acme', 'software').also && page('<p>Acme software</p>', 'Acme', 'software').also);
  ok('a followed link is told from a paid one', page('<a href="https://site.test">x</a>').follow && !page('<a rel="sponsored" href="https://site.test">x</a>').follow);
  ok('an address says what it is about', slugWords('https://x.test/blog/boiler-care_guide-20241105.html') === 'blog boiler care guide' && slugWords('https://x.test/') === '');
}
// 3. Google's export, whatever the language.
{
  const kind = (t) => readLinkFile(parseTable(t), 'site.test');
  const l = kind('Linking page,Last crawled\nhttps://a.test/1,2026-12-01\nhttps://b.test/2,2026-11-02'); ok('latest links', l.kind === 'links' && l.rows[0].date === '2026-12-01' && l.rows.length === 2, l);
  const t = kind('Zielseite;Eingehende Links;Verweisende Websites\nhttps://site.test/;1200;300\nhttps://www.site.test/a;5;2'); ok('top linked pages, in German', t.kind === 'targets' && t.rows[0].a === 1200 && t.rows[0].b === 300, t);
  ok('top linking sites', kind('Site,Linking pages,Target pages\na.test,30,4\nb.co.uk,2,1').kind === 'sites');
  ok('something else is refused, with what to press', /Latest links/.test(await throws(() => kind('Query,Clicks\nshoes,4'))) && /no link counts/.test(await throws(() => kind('URL\nhttps://site.test/a'))));
}
// 4. "That page is gone" is an answer; a site in trouble is still left alone.
{
  const read = politeReader({ gapMs: 1, sleep: async () => {}, fetchImpl: async u => { const p = new URL(u).pathname; return new Response('ok', { status: p === '/robots.txt' || p.startsWith('/gone') ? 404 : p.startsWith('/bad') ? 500 : 200, headers: { 'content-type': 'text/html' } }); } }), at = p => `https://up.test${p}`;
  const codes = []; for (const p of ['/gone1', '/gone2', '/gone3', '/gone4', '/fine']) { try { codes.push((await read(at(p))).status); } catch (e) { codes.push(e instanceof NotRead ? e.status ?? e.reason : e.message); } }
  ok('four gone pages do not stop a site', codes.join() === '404,404,404,404,200', codes);
  const bad = []; for (const p of ['/bad1', '/bad2', '/bad3', '/bad4']) { try { await read(at(p)); } catch (e) { bad.push(e.reason); } } ok('three real failures do', bad.at(-1) === 'stopped', bad);
}
// 4b. "Slow down" is a request: wait, ask less often, and never press someone else's site.
{
  const make = (answer, o = {}) => { let t = 0; const log = [], naps = []; const read = politeReader({ gapMs: 300, now: () => t, sleep: async ms => { naps.push(ms); t += ms; }, fetchImpl: async u => { const p = new URL(u).pathname; if (p === '/robots.txt' && !o.robots) return new Response('', { status: 404 }); log.push([p, t]); const [status, after] = answer(p, log.length); return new Response('ok', { status, headers: { 'content-type': 'text/html', ...(after != null ? { 'retry-after': String(after) } : {}) } }); }, ...o }); return { read, log, naps, at: () => t }; };
  const tryAll = async (m, n, opt) => { const out = []; for (let i = 0; i < n; i++) { try { out.push((await m.read(`https://slow.test/${i}`, opt)).status); } catch (e) { out.push(e.reason); } } return out; };
  let m = make((_p, n) => (n === 1 ? [429, 7] : [200]), { own: true }); let r = await tryAll(m, 3);
  ok('429 with Retry-After: waits that long, reads the page, and asks less often from then on', r.join() === '200,200,200' && m.log[1][1] - m.log[0][1] === 7000 && m.log[3][1] - m.log[2][1] === 1000, m.log);
  m = make((_p, n) => (n < 3 ? [429] : [200]), { own: true }); r = await tryAll(m, 1); ok('429 without one: waits longer each time', r[0] === 200 && m.log[1][1] - m.log[0][1] === 5000 && m.log[2][1] - m.log[1][1] === 10000, m.log);
  m = make(() => [429, 20], { own: true }); r = await tryAll(m, 50, { until: 90_000 }); ok('endless 429 stops inside the time limit, and says why', m.log.at(-1)[1] <= 90_000 && r.every(x => x === 'slow') && m.log.length <= 9 && /asked us to slow down/.test(await m.read('https://slow.test/x').catch(e => e.message)), [m.at(), m.log]);
  m = make(() => [429, 3600], { own: true }); await tryAll(m, 5, { until: 300_000 }); ok('a wait longer than we have is not cut short: nothing more is asked', m.log.length === 1 && m.at() < 5000, m.log);
  m = make(() => [429]); r = await tryAll(m, 5); ok("someone else's site is asked once more after a wait, then left alone: two requests, not three", m.log.length === 2 && m.log[1][1] - m.log[0][1] >= 5000 && r.every(x => x === 'slow'), m.log);
  m = make(() => [429]); await Promise.all([1, 2, 3, 4].map(i => m.read(`https://slow.test/${i}`).catch(() => 0))); ok('pages already waiting their turn there are dropped too', m.log.length === 2, m.log);
  m = make(() => [500]); r = await tryAll(m, 5); ok('three real failures still stop, with no waiting and their own reason', r.join() === 'http,http,http,stopped,stopped' && m.log.length === 3 && m.naps.every(x => x === 300), [r, m.naps]);
  m = make((p, n) => (n === 1 ? [429, 6] : p === '/robots.txt' ? [404] : [200]), { own: true, robots: true }); ok('a robots.txt that says slow down is waited for as well', (await tryAll(m, 1))[0] === 200, m.log);
  m = make((_p, n) => (n % 4 === 1 ? [429] : [200]), { own: true }); const live = await reread({ visitOwn: m.read, say() {} }, 'sc-domain:slow.test', Array.from({ length: 30 }, (_, i) => `https://slow.test/${i}`), 60_000, m.at); ok('reading pages again ends on time, with the slow site named as the reason', live.size > 0 && live.size < 30 && live.slowed && m.at() <= 75_000, [live.size, live.slowed, m.at()]);
}
// 5. The views.
const adb = new AuditDatabase(dbPathFor(dir, site)), db = adb.db; adb.upsertProperty(site, 'apex');
db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status, started_at) VALUES ('c', ?, 'site.test', 'completed', '2026-12-20 10:00:00')").run(B);
const addPage = (p, o = {}) => db.prepare("INSERT INTO pages (crawl_id, url, url_key, status_code, content_type, is_internal, indexable, title, h1, inlink_count) VALUES ('c', @u, @u, @s, 'text/html', 1, @i, @t, @t, 1)").run({ u: B + p, s: o.s ?? 200, i: o.i ?? 1, t: o.t ?? `Page ${p}` });
addPage('/', { t: 'Home' }); addPage('/boilers', { t: 'Boiler care explained' }); addPage('/dead', { s: 404, i: 0 }); addPage('/hidden', { i: 0 }); addPage('/about', { t: 'About us' });
const fake = fakeDataForSeo(), dfs = new DataForSeoClient('u', 'p', path.join(dir, 'dataforseo-cache.db'), 20, { fetchImpl: fake.fetchImpl });
const says = h => `<html><body><p>${h}</p></body></html>`, web = {
  'took-off.test/a': says('Nothing now'), 'kept.test/a': says('<a href="https://www.site.test/guide">guide</a>'), 'sold.test/a': ['https://casino.test/', says('win')], 'fixme.test/a': says('hello'),
  'says.test/p': says('We use Acme every day.'), 'links.test/p': says('<a href="https://site.test">Acme</a>'), 'silent.test/p': says('Nobody here.'), 'other.test/p': says('Acme is a village.'),
  'rival.test/back-again': says('here'), 'rival.test/sent-home': ['https://rival.test/', says('home')], 'site.test/back-again': says('x'), 'site.test/sent-home': says('x'),
  'site.test/hidden': '<html><head><meta name="robots" content="noindex"></head><body>x</body></html>',
};
const visit = async u => { const k = u.replace(/^https?:\/\//, ''), w = web[k]; if (/^shut/.test(k)) throw new NotRead('says no', 'robots'); if (!w) throw new NotRead('answered 404.', 'http', 404); return { url: Array.isArray(w) ? w[0] : u, status: 200, type: 'text/html', text: Array.isArray(w) ? w[1] : w }; };
const embed = async l => l.map(t => { const v = new Float32Array(3); v[/boiler/i.test(t) ? 0 : /tap/i.test(t) ? 1 : /zebra/i.test(t) ? 2 : 2] = /boiler|tap|zebra/i.test(t) ? 1 : 0; return v; });
const h = researchHandlers({ dataDir: () => dir, dfs: () => dfs, visit, embed });
const run = async (view, input = {}) => { const q = await h.research_quote({ view, input: { siteUrl: site, ...input }, fresh: true }), { runId } = await h.research_run({ quoteId: q.quoteId }); let r; do { await new Promise(r => setTimeout(r, 10)); r = await h.research_progress({ runId }); } while (r.state === 'running'); const p = r.resultId ? (await h.research_result({ id: r.resultId })).payload : null; return { ...r, q, p, rows: id => p?.tables.find(t => t.id === id)?.rows ?? [] }; };
const fits = r => r.p.tables.every(t => t.rows.every(x => x.length === t.columns.length));
{
  const r = await run('link-changes', { domain: 'https://www.site.test/', days: '30' }), at = s => r.rows('lost').find(x => x[0] === s), c = fake.calls.filter(x => x.path.endsWith('/backlinks/live'));
  ok('two priced calls, and every row fits', r.state === 'done' && c.length === 2 && Math.abs(r.q.usd - 0.0624) < 0.001 && fits(r), r.error ?? r.q);
  ok('new by first seen, lost by last seen', c[0].body.filters[0] === 'first_seen' && c[0].body.backlinks_status_type === 'live' && c[1].body.filters[0] === 'last_seen' && c[1].body.backlinks_status_type === 'lost' && c[0].body.target === 'site.test');
  ok('the page itself settles a lost link', at('took-off.test')[8] === 'The page is up, the link is gone' && at('kept.test')[9] === 'Nothing: it is still linked' && at('gone.test')[9] === 'Nothing to ask for' && at('shut.test')[8] === 'Could not be read' && at('sold.test')[8] === 'The page now goes to another site', r.rows('lost'));
  ok('spam is not opened or chased; a broken page of yours comes first', at('spam.test')[8] === null && /spam/.test(at('spam.test')[9]) && at('fixme.test')[9] === 'Bring back or redirect your page');
  ok('totals are the vendor\'s, and only good new links are counted as such', r.p.facts[0].value === 950 && /^1 of the 3 shown/.test(r.p.facts[0].note) && r.p.facts[2].value === 2 && r.p.notes.some(n => /strongest/.test(n)), r.p.facts);
}
{
  const r = await run('linked-pages', { rivals: ['rival.test', 'site.test'], who: true }), at = (d, p) => r.rows('broken').find(x => x[0] === `https://${d}${p}`);
  ok('five calls for two domains and who links', r.state === 'done' && fits(r) && r.q.lines.length === 5, r.error ?? r.q.lines);
  ok('broken today only: one that works again is not claimed', !at('rival.test', '/back-again') && at('rival.test', '/sent-home')?.[5] === 'Sent to the home page' && r.rows('rest').some(x => x[0].endsWith('/back-again')), r.rows('broken'));
  ok('your closest page by meaning, and none when nothing is close', at('rival.test', '/boiler-care-guide')[6] === `${B}/boilers` && at('rival.test', '/tap-repair')[6] === null && /making a page/.test(at('rival.test', '/tap-repair')[7]), r.rows('broken'));
  ok('your own broken page is redirected, not pitched', /^Redirect it to/.test(at('site.test', '/boiler-care-guide')[7]) && !/Offer/.test(at('site.test', '/tap-repair')[7]));
  ok('who links leaves out spam and dead pages', r.rows('who').length > 0 && r.rows('who').every(x => x[1] === 'fan.test'), r.rows('who'));
  ok('a page with no links is not a "most linked" page', !r.rows('best').some(x => x[0].endsWith('/none')) && r.rows('best')[0][3] === 200);
  ok('none, or six, domains are refused', /at least one/.test(await throws(() => run('linked-pages', { rivals: [] }))) && /Up to 5/.test(await throws(() => run('linked-pages', { rivals: ['a.test', 'b.test', 'c.test', 'd.test', 'e.test', 'f.test'] }))));
}
{
  const r = await run('mentions', { names: ['Acme'], domain: 'site.test' }), c = fake.calls.at(-1).body, state = s => r.rows('rest').find(x => x[1] === `${s}.test`)?.[2];
  ok('an exact phrase, one page a site, your own left out', r.state === 'done' && fits(r) && c.keyword === '"Acme"' && c.search_mode === 'one_per_domain' && c.filters.join() === 'main_domain,<>,site.test', r.error ?? c);
  ok('only a page that names you today and does not link', r.rows('none').map(x => x[1]).join() === 'says.test,other.test' && state('links') === 'Links to you' && state('silent') === 'Does not say it now' && state('shut') === 'Could not be read', r.p.tables);
  const s = await run('mentions', { names: ['Acme'], domain: 'site.test', also: 'day' }); ok('pages on your subject come first when the name means other things', r.rows('none')[0][2] === 'Unlikely' && r.p.facts[1].value === 0, r.p.facts); web['says.test/p'] = says('Acme writes about boiler care.'); const t = await run('mentions', { names: ['Acme'], domain: 'site.test' }); ok('and say so', t.rows('none').map(x => x[2]).join() === 'Yes,Unlikely', t.rows('none')); web['says.test/p'] = says('We use Acme every day.');
  ok('the extra word keeps the wrong Acme out', s.rows('none').length === 1 && s.rows('rest').some(x => x[2] === 'About something else'));
}
// 6. Through the real server, as the page does it.
const { url } = await startDashboardServer({ dataDir: () => dir, uiHtml: () => '', call: h });
const origin = new URL(url).origin, send = (body, o = {}) => fetch(`${origin}/api/upload`, { method: 'POST', body, headers: { 'content-type': 'application/octet-stream', origin, ...o } });
{
  ok('another site, a form, or no sender cannot add a file', (await send('a', { origin: 'https://evil.test' })).status === 403 && (await send('a', { 'content-type': 'text/plain' })).status === 415 && (await fetch(`${origin}/api/upload`, { method: 'POST', body: 'a', headers: { 'content-type': 'application/octet-stream' } })).status === 403);
  const add = async t => { const { id } = await (await send(t)).json(); return run('google-links', { file: id }); };
  const a = await add('Linking page,Last crawled\nhttps://www.a.test/1,2026-12-01\nhttps://a.test/2,2026-12-05\nhttps://b.test/2,2026-11-02');
  ok('links are grouped by site', a.state === 'done' && fits(a) && a.rows('sites').length === 2 && a.rows('sites')[0][1] === 2 && a.rows('sites')[0][3] === 'https://a.test/2' && a.p.facts[1].value === null, a.error ?? a.p?.tables);
  ok('the file is deleted once read', readdirSync(path.join(dir, '_uploads')).length === 0);
  const t = await add('Target page,Incoming links,Linking sites\nhttps://site.test/dead,40,12\nhttps://site.test/boilers,20,9\nhttps://site.test/hidden,3,3\nhttps://site.test/unknown,2,1');
  const s = u => t.rows('targets').find(x => x[0] === B + u)?.[3]; ok('your linked pages against the last crawl', s('/dead') === 'Broken (404)' && s('/boilers') === 'Works' && s('/hidden') === 'Kept out of Google' && s('/unknown') === 'Not in your last crawl' && t.p.facts[3].value === 2, t.p?.tables);
  web['site.test/dead'] = says('back'); web['site.test/hidden'] = says('open now'); const later = await add('Target page,Incoming links,Linking sites\nhttps://site.test/dead,40,12\nhttps://site.test/hidden,3,3'), l = u => later.rows('targets').find(x => x[0] === B + u)?.[3]; ok('a page put right since the crawl is not called broken', l('/dead') === 'Works now' && l('/hidden') === 'Works now' && later.p.facts[3].value === 0 && !/broken/.test(later.p.verdict), [later.error, later.p?.verdict, later.rows('targets')]);
  const b = await add('Linking page,Last crawled\nhttps://a.test/2,2026-12-09\nhttps://c.test/1,2026-12-08'); ok('a later file shows what is new, and calls nothing lost', b.p.facts[1].value === 1 && b.rows('sites').find(x => x[0] === 'c.test')[4] === 'Yes' && b.p.notes.some(n => /not necessarily stopped/.test(n)), b.p.facts);
  await add('Linking page,Last crawled\nhttps://a.test/2,2026-12-09\nhttps://c.test/1,2026-12-08'); ok('the same file twice is read and deleted too', readdirSync(path.join(dir, '_uploads')).length === 0);
  const { id } = await (await send('Query,Clicks\nx,1')).json(), bad = await run('google-links', { file: id }); ok('the wrong file is explained, and is not left behind for ever', bad.state === 'failed' && /Latest links/.test(bad.error), bad);
  ok('a missing file is asked for again', /Choose the file/.test(await throws(() => run('google-links', { file: 'f'.repeat(32) }))));
}
await stopDashboardServer();
// 7. The checks.
{
  const link = (s, t, a, o = {}) => db.prepare("INSERT INTO links (crawl_id, source_url, target_url, source_key, target_key, is_internal, placement, anchor_text, rel, img_alt) VALUES ('c', @s, @t, @s, @t, @n, @p, @a, @r, @i)").run({ s: s.startsWith('http') ? s : B + s, t: t.startsWith('http') ? t : B + t, a, n: o.out ? 0 : 1, p: o.p ?? 'body', r: o.r ?? null, i: o.alt ?? null });
  for (const p of ['/m1', '/m2', '/m3', '/m4', '/m5', '/t-generic', '/t-mixed', '/t-once', '/t-alt', '/guide-a', '/guide-b', '/card-a', '/card-b', '/slip-a', '/slip-b', '/menu', '/contact', '/both']) addPage(p);
  link('/m1', '/t-generic', 'Read more →'); link('/m2', '/t-generic', 'here'); link('/m1', '/t-mixed', 'Read more'); link('/m2', '/t-mixed', 'here'); link('/m3', '/t-mixed', 'boiler care'); link('/m1', '/t-once', 'here'); link('/m1', '/t-alt', null, { alt: 'Boiler diagram' }); link('/m2', '/t-alt', 'here'); link('/m3', '/t-alt', 'more');
  link('/m1', '/guide-a', 'Boiler service costs'); link('/m2', '/guide-a', 'boiler service  costs'); link('/m3', '/guide-b', 'boiler service costs'); link('/m4', '/guide-b', 'Boiler service costs');
  for (const m of ['/m1', '/m2']) { link(m, '/card-a', 'Grey castor 100mm'); link(m, '/card-b', 'Grey castor 100mm'); } link('/m1', '/slip-a', 'tap repair guide'); link('/m2', '/slip-a', 'tap repair guide'); link('/m3', '/slip-b', 'tap repair guide');
  for (const m of ['/m1', '/m2', '/m3']) { link(m, '/menu', 'Prices', { p: 'nav' }); link(m, '/contact', 'Contact', { p: 'footer' }); link(m, '/both', 'Both', { p: 'nav' }); } link('/m5', '/both', 'both of them');
  const A = 'https://www.amazon.co.uk/dp/B0?tag=shop-21'; link('/m1', A, 'Buy', { out: 1 }); link('/m2', A, 'Buy', { out: 1, r: 'sponsored noopener' }); link('/m3', A, 'Buy', { out: 1, r: 'nofollow' }); link('/m4', 'https://www.amazon.co.uk/dp/B0', 'Buy', { out: 1, r: 'noopener' }); link('/m5', 'https://www.awin1.com/cread.php?x=1', 'Buy', { out: 1, r: 'noopener' });
  const go = id => LINK_CHECKS.find(c => c.id === id).run({ db, gscMaxDate: null, siteUrl: site }), keys = id => go(id).map(f => f.urlKey.slice(B.length)).sort().join();
  ok('every link says "read more": one good link, one link, or a described image clears it', keys('generic-internal-anchors') === '/t-generic', keys('generic-internal-anchors'));
  ok('one wording, two pages: not cards on one page, not a single slip', keys('one-anchor-several-pages') === '/guide-a' && go('one-anchor-several-pages')[0].evidence.linkText === 'boiler service costs', go('one-anchor-several-pages'));
  ok('affiliate links with no mark; "nofollow" is enough, and a plain shop link is not paid', keys('unmarked-paid-links') === '/m1,/m5', keys('unmarked-paid-links'));
  ok('what counts as paid', isPaidLink('https://x.sjv.io/a') && isPaidLink('https://shop.test/p?irclickid=9') && !isPaidLink('https://shop.test/p?ref=blog') && !isPaidLink('https://notamazon.test/?tag=x-21') && !isPaidLink('https://amazon.com/s?tag=shoes'));
  ok('menu only: not a contact page, not one a sentence links to, not one with no links', keys('menu-only-pages') === '/menu', keys('menu-only-pages'));
  ok('each is registered once and belongs to a job of work', LINK_CHECKS.every(c => CHECKS.filter(x => x.id === c.id).length === 1 && WORKSTREAMS.some(w => w.id === workstreamOf(c.id, c.category))));
}
adb.close();
console.log(`\n${pass} passed, ${fail} failed`);
try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Windows may still hold a file */ }
process.exit(fail ? 1 : 0);
