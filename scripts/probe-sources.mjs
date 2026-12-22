// The free data sources (src/core/sources): one queue, cache and back-off for each host, and the
// Settings view over them. A fake fetch and a fake clock, so no network and no waiting.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { SourceClient, SOURCE_USER_AGENT, SourceUnavailable, sourcesFor } from '../dist/core/sources/SourceClient.js';
import { SOURCES } from '../dist/core/sources/registry.js';
import { WikidataClient } from '../dist/core/WikidataClient.js';
import { fetchGoogleNews } from '../dist/core/googleNews.js';
import { buildWebCallHandlers } from '../dist/core/webHandlers.js';
import { listLocalProperties } from '../dist/core/webServer.js';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)}`); } };
const root = mkdtempSync(path.join(os.tmpdir(), 'sources-'));
const clients = [];
let n = 0;
function setup({ replies = [], env = {}, dir = path.join(root, `d${n++}`) } = {}) {
  const w = { t: Date.parse('2026-12-01T10:00:00Z'), calls: [], live: 0, most: 0, dir };
  const fetchImpl = async (url, init) => {
    w.calls.push({ url: String(url), at: w.t, ua: init.headers['user-agent'] });
    w.most = Math.max(w.most, ++w.live);
    await new Promise(r => setTimeout(r, 2));
    w.live--;
    const r = replies.shift() ?? { body: '{"n":1}' };
    return new Response(r.body ?? '', { status: r.status ?? 200, headers: r.headers ?? {} });
  };
  w.c = new SourceClient(dir, { fetchImpl, now: () => w.t, sleep: async ms => { w.t += ms; }, env });
  clients.push(w.c);
  return w;
}
const thrown = async p => { try { await p; return null; } catch (e) { return e; } };
const WD = 'https://www.wikidata.org/w/api.php?x=';

// Registry facts every source must carry.
ok('every source has an id, host, gap, cache time, licence and an official page', SOURCES.every(s => s.id && s.host && s.minGapMs > 0 && s.cacheDays > 0 && s.licence && /^https:\/\//.test(s.docsUrl) && (s.auth === 'none' || s.keyEnv)));
ok('ids are unique', new Set(SOURCES.map(s => s.id)).size === SOURCES.length);
ok('the User-Agent names the product and a page, and no email', /^seo-audit-console\/\d+\.\d+\.\d+ \(\+https:\/\/github\.com\//.test(SOURCE_USER_AGENT) && !/@/.test(SOURCE_USER_AGENT), SOURCE_USER_AGENT);

{ // Queue and cache
  const w = setup();
  await Promise.all([1, 2, 3].map(i => w.c.json('wikidata', WD + i)));
  ok('requests to a host never overlap', w.most === 1 && w.calls.length === 3, w.most);
  ok('requests are spaced by the source\'s gap', w.calls[1].at - w.calls[0].at >= 300 && w.calls[2].at - w.calls[1].at >= 300, w.calls);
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
  ok('a second process waits for the first one\'s gap', b.calls[0].at - a.calls[0].at >= 300, b.calls[0].at - a.calls[0].at);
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
  ok('with no time given the wait doubles', first === 60_000 && second === 120_000, { first, second });
}
{ // Failures
  const w = setup({ replies: [{ body: '{"n":7}' }, { status: 500 }, { status: 404 }] });
  await w.c.get('wikidata', WD); w.t += 50 * 86400_000;
  const r = await w.c.get('wikidata', WD);
  ok('an old answer stands in for a failed request, marked as old', r.stale && JSON.parse(r.body).n === 7 && /answered 500/.test(w.c.list()[0].lastError), r);
  const e = await thrown(w.c.get('wikidata', WD + 'new'));
  ok('a failure with nothing stored is an error, and is not stored', e?.reason === 'http' && w.c.list()[0].cachedAnswers === 1);
  ok('another host is refused before any request', /only read from/.test((await thrown(w.c.get('wikidata', 'https://evil.test/')))?.message ?? '') && w.calls.length === 3);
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
  ok('so does the news feed, and a row with no title is dropped', g.articles.length === 1 && g.articles[0].source === 'The Paper', g);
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
