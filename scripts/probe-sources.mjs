// The free data sources (src/core/sources): one queue, cache and back-off for each host, and the
// Settings view over them. A fake fetch and a fake clock, so no network and no waiting.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { SourceClient, SOURCE_USER_AGENT, SourceUnavailable, sourcesFor } from '../dist/core/sources/SourceClient.js';
import { SOURCES } from '../dist/core/sources/registry.js';
import { WikidataClient } from '../dist/core/WikidataClient.js';
import { fetchGoogleNews } from '../dist/core/googleNews.js';
import { buildWebCallHandlers } from '../dist/core/webHandlers.js';
import { listLocalProperties } from '../dist/core/webServer.js';

// Run as one of several processes (below): ask a fake local server a few questions through the client.
if (process.env.PROBE_SOURCES_CHILD) {
  const { dir, port, name, count } = JSON.parse(process.env.PROBE_SOURCES_CHILD);
  const c = new SourceClient(dir, { fetchImpl: (u, i) => fetch(`http://127.0.0.1:${port}/?${new URL(u).searchParams}`, i) });
  let got = 0;
  for (let i = 0; i < count; i++) if ((await c.json('wikidata', `https://www.wikidata.org/w/api.php?x=${name}${i}`)).n === 1) got++;
  c.close(); await new Promise(r => setTimeout(r, 100)); console.log(got); process.exit(0);
}

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)}`); } };
const root = mkdtempSync(path.join(os.tmpdir(), 'sources-'));
const clients = [];
let n = 0;
function setup({ replies = [], env = {}, random = () => 0, dir = path.join(root, `d${n++}`) } = {}) {
  const w = { t: Date.parse('2026-12-01T10:00:00Z'), calls: [], live: 0, most: 0, dir };
  const fetchImpl = async (url, init) => {
    w.calls.push({ url: String(url), at: w.t, ua: init.headers['user-agent'] });
    w.most = Math.max(w.most, ++w.live);
    await new Promise(r => setTimeout(r, 2));
    w.live--;
    const r = replies.shift() ?? { body: '{"n":1}' };
    if (r.dead) throw new TypeError('fetch failed');
    return new Response(r.body ?? '', { status: r.status ?? 200, headers: r.headers ?? {} });
  };
  w.c = new SourceClient(dir, { fetchImpl, now: () => w.t, sleep: async ms => { w.t += ms; }, random, env });
  clients.push(w.c);
  return w;
}
const thrown = async p => { try { await p; return null; } catch (e) { return e; } };
const WD = 'https://www.wikidata.org/w/api.php?x=';

// Registry facts every source must carry.
ok('every source has an id, host, gap, cache time, licence and an official page', SOURCES.every(s => s.id && s.host && s.minGapMs > 0 && s.cacheDays > 0 && s.licence && /^https:\/\//.test(s.docsUrl) && (s.auth === 'none' || s.keyEnv)));
// Published: Wikimedia 200 a minute, CrUX 150 a minute (its two APIs together). Checked 22 Dec 2026.
ok('each source is asked more slowly than its published limit, or slowly where none is', Object.entries({ wikidata: 200, crux: 150 }).every(([id, perMin]) => 60000 / SOURCES.find(s => s.id === id).minGapMs <= perMin * 0.85) && SOURCES.find(s => s.id === 'google-news').minGapMs >= 5000);
ok('ids are unique', new Set(SOURCES.map(s => s.id)).size === SOURCES.length);
ok('the User-Agent names the product and a page, and no email', /^seo-audit-console\/\d+\.\d+\.\d+ \(\+https:\/\/github\.com\//.test(SOURCE_USER_AGENT) && !/@/.test(SOURCE_USER_AGENT), SOURCE_USER_AGENT);

{ // Queue and cache
  const w = setup();
  await Promise.all([1, 2, 3].map(i => w.c.json('wikidata', WD + i)));
  ok('requests to a host never overlap', w.most === 1 && w.calls.length === 3, w.most);
  ok('requests are spaced by the source\'s gap', w.calls[1].at - w.calls[0].at >= 500 && w.calls[2].at - w.calls[1].at >= 500, w.calls);
  ok('the shared User-Agent is sent', w.calls.every(c => c.ua === SOURCE_USER_AGENT));
  const r = await w.c.get('wikidata', WD + 1);
  ok('a stored answer is used, with no request', r.cached && !r.stale && w.calls.length === 3);
  const two = await Promise.all([w.c.get('wikidata', WD + 9), w.c.get('wikidata', WD + 9)]);
  ok('the same question asked twice at once is fetched once', w.calls.length === 4 && two.filter(x => x.cached).length === 1, w.calls.length);
  w.t += 46 * 86400_000;
  await w.c.get('wikidata', WD + 1);
  ok('an answer past its cache time is asked for again', w.calls.length === 5);
  const again = new SourceClient(w.dir, { fetchImpl: async () => { throw new Error('asked'); }, now: () => w.t, env: {} }); clients.push(again);
  ok('a second process reads the same store', (await again.get('wikidata', WD + 1)).cached);
}
{ // Two processes share the spacing
  const a = setup(), b = setup({ dir: a.dir });
  await a.c.get('wikidata', WD + 'a');
  await b.c.get('wikidata', WD + 'b');
  ok('a second process waits for the first one\'s gap', b.calls[0].at - a.calls[0].at >= 500, b.calls[0].at - a.calls[0].at);
}
{ // Back-off
  const w = setup({ replies: [{ status: 429, headers: { 'retry-after': '5' } }, { body: '{"n":2}' }] });
  ok('a short "slow down" is waited out once', (await w.c.json('wikidata', WD)).n === 2 && w.calls[1].at - w.calls[0].at >= 5000, w.calls);
  const x = setup({ replies: [{ status: 429, headers: { 'retry-after': '600' } }] });
  const e = await thrown(x.c.get('wikidata', WD));
  ok('a long one is reported with the time', e instanceof SourceUnavailable && e.reason === 'waiting' && /10:10 UTC/.test(e.message), e?.message);
  await thrown(x.c.get('wikidata', WD + 2));
  ok('and nothing is asked until then', x.calls.length === 1 && !!x.c.list().find(s => s.id === 'wikidata').waitUntil);
  x.t += 601_000;
  ok('after it, asking works again and the wait is cleared', (await x.c.json('wikidata', WD)).n === 1 && x.c.list().find(s => s.id === 'wikidata').waitUntil === null);
  const y = setup({ replies: [{ status: 429 }, { status: 429 }] });
  await thrown(y.c.get('wikidata', WD)); const first = Date.parse(y.c.list()[0].waitUntil) - y.t;
  y.t += first; await thrown(y.c.get('wikidata', WD)); const second = Date.parse(y.c.list()[0].waitUntil) - y.t;
  const j = setup({ random: () => 1, replies: [{ status: 429 }] }); await thrown(j.c.get('wikidata', WD));
  const k = setup({ random: () => 1, replies: [{ status: 429, headers: { 'retry-after': '600' } }] }); await thrown(k.c.get('wikidata', WD));
  ok('jitter makes a wait longer, never shorter', Date.parse(j.c.list()[0].waitUntil) - j.t === 75_000 && Date.parse(k.c.list()[0].waitUntil) - k.t === 601_000);
  ok('a refusal says "rate limited", when to try again, and is never an empty result', /^Rate limited by Wikidata\. Try again after 10:10 UTC\.$/.test(e.message), e.message);
  ok('with no time given the wait doubles', first === 60_000 && second === 120_000, { first, second });
}
{ // Held by another process
  const a = setup(), b = setup({ dir: a.dir });
  await a.c.get('wikidata', WD + 'a'); b.t = a.t + 1000;
  const db = new Database(path.join(a.dir, '_sources.db'));
  db.prepare(`UPDATE source_host SET lease_until = ?, lease_token = 'someone-else'`).run(b.t + 20_000); db.close();
  const t = b.t; await b.c.get('wikidata', WD + 'b');
  ok('a request another process has open is waited for; if that process died, only until its hold runs out', b.calls[0].at - t >= 20_000 && b.calls[0].at - t < 21_000, b.calls[0].at - t);
}
{ // Three real processes, one fake server
  const dir = path.join(root, 'shared'), seen = []; let live = 0, most = 0, refused = 0;
  const srv = http.createServer((req, res) => {
    const at = Date.now(), n = seen.push(at); most = Math.max(most, ++live);
    setTimeout(() => { live--; if (n === 3) { refused = Date.now(); res.writeHead(429, { 'retry-after': '2', connection: 'close' }); res.end(); } else { res.writeHead(200, { 'content-type': 'application/json', connection: 'close' }); res.end('{"n":1}'); } }, n % 2 ? 700 : 5);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const child = name => new Promise(r => { let out = ''; const p = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, PROBE_SOURCES_CHILD: JSON.stringify({ dir, port: srv.address().port, name, count: 3 }) } }); p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; }); p.on('close', () => r(out.trim())); });
  const got = await Promise.all(['a', 'b', 'c'].map(child));
  srv.close();
  const gaps = seen.slice(1).map((t, i) => t - seen[i]);
  ok('three processes at once: every question is answered', got.join() === '3,3,3' && seen.length === 10, got);
  ok('and only one request is ever open, even when the server is slow', most === 1, most);
  ok('and they share one spacing', gaps.every(g => g >= 440), gaps); // 500 ms less network jitter
  ok('and one process being refused holds back all three', seen[3] - refused >= 1950, seen[3] - refused);
}
{ // CrUX goes the same way
  const { CruxSync } = await import('../dist/core/CruxSync.js');
  const site = 'https://crux.test/', dir = path.join(root, 'crux'); let asked = 0, uaOk = true;
  const answer = [200, 200, 429];
  const fetchImpl = async (u, i) => { uaOk &&= i.headers['user-agent'] === SOURCE_USER_AGENT; const s = answer[asked++] ?? 429; return new Response(s === 200 ? JSON.stringify({ record: { collectionPeriod: { firstDate: { year: 2026, month: 11, day: 1 }, lastDate: { year: 2026, month: 11, day: 28 } }, collectionPeriods: [], metrics: {} } }) : '{}', { status: s, headers: s === 429 ? { 'retry-after': '900' } : {} }); };
  const go = () => new CruxSync('AIzaSyProbe123', dir, { fetchImpl }).run(site, { urls: ['https://crux.test/a', 'https://crux.test/b'], formFactors: ['PHONE'] }, () => {}, new AbortController().signal);
  clients.push(sourcesFor(dir));
  const r = await go();
  ok('CrUX refused part-way: it stops, keeps what it has, and says what was not read', asked === 3 && r.ok === 1 && r.errors.length === 0 && /Rate limited by Chrome UX Report.*2 of 3 targets were not read/.test(r.stopped), { asked, r });
  const again = await thrown(go());
  ok('and asked again too soon it is refused without a request, not reported as "no data"', asked === 3 && /Rate limited/.test(again?.message ?? ''), again?.message);
  ok('the shared User-Agent is sent there too', uaOk);
}
{ // Failures
  const w = setup({ replies: [{ body: '{"n":7}' }, { status: 500 }, { status: 502 }, { dead: true }, { status: 404 }] });
  await w.c.get('wikidata', WD); w.t += 50 * 86400_000;
  const r = await w.c.get('wikidata', WD);
  ok('an old answer stands in for a failed request, marked as old', r.stale && JSON.parse(r.body).n === 7 && /not answering/.test(w.c.list()[0].lastError), r);
  ok('a server error or no answer is tried again, each wait longer, then left alone for minutes', w.calls.length === 4 && w.calls[2].at - w.calls[1].at >= 2000 && w.calls[3].at - w.calls[2].at >= 4000 && Date.parse(w.c.list()[0].waitUntil) - w.t >= 300_000, w.calls);
  const left = await thrown(w.c.get('wikidata', WD + 'other'));
  ok('while left alone nothing is asked, and it says when to try again', w.calls.length === 4 && left.reason === 'waiting' && /not answering\. Try again after \d\d:\d\d UTC/.test(left.message), left?.message);
  w.t += 301_000;
  const e = await thrown(w.c.get('wikidata', WD + 'new'));
  ok('a failure with nothing stored is an error, and is not stored', e?.reason === 'http' && w.c.list()[0].cachedAnswers === 1);
  ok('another host is refused before any request', /only read from/.test((await thrown(w.c.get('wikidata', 'https://evil.test/')))?.message ?? '') && w.calls.length === 5);
  ok('a plain "not found" is an answer, not a failure: it slows nothing down', w.c.list()[0].waitUntil === null);
}
{ // On, off, needs a key
  const w = setup();
  const state = id => w.c.list().find(s => s.id === id).state;
  ok('no key: needs a key; keyless: on', state('crux') === 'needs-key' && state('wikidata') === 'on');
  ok('a placeholder key still needs a key', setup({ env: { CRUX_API_KEY: 'your-key-here' } }).c.state('crux') === 'needs-key');
  ok('a real key turns it on', setup({ env: { CRUX_API_KEY: 'AIzaSyProbe123' } }).c.state('crux') === 'on');
  w.c.setEnabled('wikidata', false);
  const e = await thrown(w.c.get('wikidata', WD));
  ok('switched off: refused, no request', state('wikidata') === 'off' && e?.reason === 'off' && w.calls.length === 0);
  w.c.setEnabled('wikidata', true);
  ok('and on again', state('wikidata') === 'on');
  let threw = false; try { w.c.setEnabled('nope', true); } catch { threw = true; }
  ok('an unknown source is refused', threw);
}
{ // The clients that moved onto it
  const w = setup({ replies: [{ body: '{"search":[{"id":"Q1","label":"Thing"}]}' }, { body: '<rss><channel><item><title>Big story - The Paper</title><link>https://a.test/1</link><pubDate>Tue, 01 Dec 2026 09:00:00 GMT</pubDate></item><item><title></title></item></channel></rss>' }] });
  ok('Wikidata lookups go through it', (await new WikidataClient(w.c).searchEntity('thing'))?.id === 'Q1');
  const g = await fetchGoogleNews(w.c, 'big story');
  ok('so does the news feed, and a row with no title is dropped', g.articles.length === 1 && g.articles[0].source === 'The Paper' && g.staleFrom === null, g);
  { const s = setup({ replies: [{ body: '<rss><channel><item><title>Old - P</title></item></channel></rss>' }, { status: 429 }] }); await fetchGoogleNews(s.c, 'x'); s.t += 7200_000; const o = await fetchGoogleNews(s.c, 'x'); ok('old news shown because the feed refused says how old it is', o.articles.length === 1 && o.staleFrom?.startsWith('2026-12-01T10:00'), o); }
  ok('hosts have separate queues', w.calls[1].at - w.calls[0].at < 300);
}
{ // Answers kept by earlier versions
  const dir = path.join(root, 'old'); const w0 = setup({ dir: path.join(root, 'old-seed') }); void w0;
  const { mkdirSync } = await import('node:fs'); mkdirSync(dir);
  const old = new Database(path.join(dir, 'wikidata-cache.db'));
  old.exec(`CREATE TABLE wd_cache (url TEXT PRIMARY KEY, body TEXT NOT NULL, fetched_at TEXT NOT NULL); INSERT INTO wd_cache VALUES ('${WD}kept', '{"n":42}', '2026-11-20 10:00:00')`); old.close();
  const w = setup({ dir });
  ok('Wikidata answers from before are still used', (await w.c.json('wikidata', WD + 'kept')).n === 42 && w.calls.length === 0);
}
{ // The Settings handlers
  const dir = path.join(root, 'web');
  const h = buildWebCallHandlers({ dataDir: () => dir, apiKeys: () => ({ dataforseo: true, majestic: false }) });
  const s = await h.settings({});
  ok('settings lists each source and account, as set or not set', s.sources.length === SOURCES.length && s.accounts.dataforseo === true && s.accounts.majestic === false && s.accounts.searchConsole === false, s.accounts);
  ok('no key value is in it', !/AIza|apiKey|password/i.test(JSON.stringify(s)));
  ok('the switch works from the page', (await h.set_source_enabled({ id: 'google-news', enabled: false })).sources.find(x => x.id === 'google-news').state === 'off');
  ok('the store is not taken for a website', listLocalProperties(dir).length === 0, listLocalProperties(dir));
  clients.push(sourcesFor(dir));
}
for (const c of clients) c.close();
rmSync(root, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
