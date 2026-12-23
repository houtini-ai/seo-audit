// Search Console's history: whether a change worked, Google's updates beside the clicks, pages Google dropped, and
// forecasts. The figures are made up so the right answer is known; Google's list of updates is a stand-in.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { dbPathFor } from '../dist/core/paths.js';
import { compare, dateArg, forecast, googleUpdates, pageMatcher } from '../dist/core/research/history.js';
import { researchHandlers } from '../dist/core/research/service.js';
import { changesBetween, UrlInspector } from '../dist/core/UrlInspector.js';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 1200)}`); } };
const dir = mkdtempSync(path.join(os.tmpdir(), 'history-')), site = 'sc-domain:site.test', B = 'https://site.test', END = '2026-12-20', day = n => new Date(Date.parse(END) - n * 864e5).toISOString().slice(0, 10);
const throws = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, noisy = s => Math.exp((rnd() + rnd() + rnd() - 1.5) * s);

// 1. Which pages are meant, and which day.
{
  const is = pageMatcher(['/guides/*', 'https://www.site.test/One/', 'two'], site);
  ok('a path, a full address on either host, and everything in a folder', [`${B}/guides/a`, `${B}/guides`, `${B}/One`, `${B}/two`].every(is) && ![`${B}/guides-old`, `${B}/twofold`, `${B}/`].some(is));
  ok('a real day, written one way', dateArg('2026-02-28') === '2026-02-28' && (await Promise.all(['2026-02-30', '30/11/2026', '', null].map(d => throws(() => dateArg(d))))).every(m => /like this: 2026-11-30/.test(m)));
}
// 2. A change against pages left alone.
{
  const pages = (n, lift, s = 0.25) => Array.from({ length: n }, (_, i) => { const b = Math.round(40 + rnd() * 60); return { k: `${i}`, before: b, after: b * lift * noisy(s) }; });
  const up = compare(pages(8, 0.8 * 1.5), pages(80, 0.8)), flat = compare(pages(8, 0.8), pages(80, 0.8)), down = compare(pages(8, 0.4), pages(80, 0.8));
  ok('a real gain shows, though every page fell', up.chance <= 0.02 && Math.exp(up.effect) > 1.3 && Math.exp(up.effect) < 1.7 && up.low < Math.log(1.5) && up.high > Math.log(1.5) && up.extra > 0, up);
  ok('the same fall everywhere is no effect', flat.chance > 0.1 && Math.abs(flat.effect) < 0.15, flat); ok('a real loss shows', down.chance <= 0.02 && down.effect < 0 && down.extra < 0, down);
  let wrong = 0; for (let i = 0; i < 100; i++) if (compare(pages(6, 1, 0.8), pages(60, 1, 0.8)).chance <= 0.05) wrong++; ok(`nothing changed: called a change about 1 time in 20, not much more (${wrong} of 100)`, wrong <= 12, String(wrong));
  ok('too few clicks, too small a rest, or too few pages is said, not guessed', /luck/.test(compare([{ k: 'a', before: 9, after: 30 }], pages(50, 1)).why) && /three times/.test(compare(pages(20, 1), pages(20, 1)).why) && /too few other pages/.test(compare(pages(1, 1), pages(6, 1)).why));
  const t = pages(5, 1.4), r = pages(50, 1); ok('the same question gives the same answer', JSON.stringify(compare(t, r)) === JSON.stringify(compare(t, r)));
}
// 3. Forecasts, judged on weeks they have not seen.
{
  const wk = (n, f) => Array.from({ length: n }, (_, i) => Math.round(f(i)));
  ok('too short, or too quiet, gives a reason', /26 full weeks/.test(forecast(wk(20, () => 100)).why) && /too wide/.test(forecast(wk(60, () => 5)).why));
  const level = forecast(wk(40, () => 500 * noisy(0.15))); ok('a steady site stays level, in a narrow range', Math.abs(level.weeks[11].y - 500) < 80 && level.weeks[0].hi < 650, level.weeks);
  const grow = forecast(wk(50, i => 100 * 1.04 ** i)); ok('steady growth is followed, not straight-lined for ever', grow.model.id === 'trend' && grow.weeks[0].y > 650 && grow.weeks[11].y < 100 * 1.04 ** 61, [grow.model.id, grow.weeks]);
  const year = forecast(wk(70, i => 400 * (1 + 0.6 * Math.sin((i / 52) * 2 * Math.PI)))); ok('last year\'s shape is used once there is a year to test it on', year.model.id === 'season' && Math.abs(year.weeks[8].y - 400 * (1 + 0.6 * Math.sin((78 / 52) * 2 * Math.PI))) < 60, [year.model.id, year.weeks[8]]);
  ok('the range never narrows further out, and holds the middle', [level, grow, year].every(f => f.weeks.every((w, i, l) => w.lo <= w.y && w.y <= w.hi && (!i || w.hi / Math.max(1, w.y) >= l[i - 1].hi / Math.max(1, l[i - 1].y) - 0.02))));
  let hit = 0, all = 0; for (let i = 0; i < 60; i++) { let l = 300; const s = Array.from({ length: 64 }, () => Math.round((l *= noisy(0.12)) * noisy(0.2))), f = forecast(s.slice(0, 52)); if (f.why) continue; for (let h = 0; h < 12; h++) { all++; if (s[52 + h] >= f.weeks[h].lo && s[52 + h] <= f.weeks[h].hi) hit++; } }
  ok(`about 8 in 10 weeks land in the range (${Math.round((hit / all) * 100)}%)`, hit / all > 0.65 && hit / all < 0.95);
}
// 4. Two looks at a page.
{
  const key = u => u.replace(/\/$/, ''), L = (verdict, state, canonical = 'https://a/x') => ({ verdict, state, canonical });
  ok('dropped, back, redirected, and another address', changesBetween(L('PASS', 'Indexed'), L('NEUTRAL', 'Crawled - currently not indexed'), key)[0].kind === 'Dropped' && changesBetween(L('NEUTRAL', 'x'), L('PASS', 'y'), key)[0].kind === 'Indexed' && changesBetween(L('PASS', 'x'), L('NEUTRAL', 'Page with redirect'), key)[0].kind === 'Now redirects' && changesBetween(L('PASS', 'x'), L('PASS', 'x', 'https://a/z'), key)[0].kind === 'Address replaced');
  ok('a first look, the same answer, a slash, or an empty answer is no change', [changesBetween(null, L('PASS', 'x'), key), changesBetween(L('PASS', 'x'), L('PASS', 'Other words'), key), changesBetween(L('PASS', 'x'), L('PASS', 'x', 'https://a/x/'), key), changesBetween(L('PASS', 'x'), L(null, null, null), key), changesBetween(L('PASS', 'x'), L('PASS', 'x', null), key)].every(x => x.length === 0));
}
// 5. A site: 60 guides and 60 posts over 20 weeks, every page falling, eight guides changed 6 weeks ago.
const adb = new AuditDatabase(dbPathFor(dir, site)), db = adb.db; adb.upsertProperty(site, 'apex');
const change = day(41);
{
  db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status, started_at) VALUES ('c', ?, 'site.test', 'completed', '2026-12-20 10:00:00')").run(B);
  const page = db.prepare("INSERT INTO pages (crawl_id, url, url_key, status_code, content_type, is_internal, indexable, title) VALUES ('c', @u, @u, @s, 'text/html', 1, @i, @u)"), g = db.prepare('INSERT INTO gsc_page_totals (date, page, page_key, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, ?, 0, 8)');
  db.prepare("INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position) VALUES (?, 'q', ?, ?, 1, 10, 0.1, 5)").run(END, `${B}/`, `${B}/`); db.prepare("INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position) VALUES (?, 'q', ?, ?, 1, 10, 0.1, 5)").run(day(209), `${B}/`, `${B}/`);
  db.transaction(() => {
    for (const s of ['guides', 'posts']) for (let i = 0; i < 60; i++) { const u = `${B}/${s}/${i}`; page.run({ u, s: 200, i: 1 }); for (let d = 0; d < 210; d++) { const lift = s === 'guides' && i < 8 && day(d) >= change ? 1.8 : 1, c = Math.round(4 * (1 + d / 400) * lift * noisy(0.5)); g.run(day(d), u, u, c, c * 20); } }
    for (const [u, s, i] of [['/vanished', 200, 1], ['/broke', 500, 0], ['/moved', 301, 0], ['/hidden', 200, 0], ['/seldom', 200, 1], ['/quiet', 200, 1]]) { page.run({ u: B + u, s, i }); for (let d = u === '/quiet' ? 10 : 20; d < 60; d++) if (u !== '/seldom' || d % 6 === 0) g.run(day(d), B + u, B + u, 1, 10); }
  })();
}
adb.close();
const status = [{ begin: '2026-10-01T10:00:00Z', end: '2026-10-08T10:00:00Z', external_desc: 'October 2026 core update', service_name: 'Ranking', uri: 'incidents/a' }, { begin: '2026-12-16T10:00:00Z', end: null, external_desc: 'January 2027 core update', service_name: 'Ranking', uri: 'incidents/b' }, { begin: '2026-11-01T10:00:00Z', end: null, external_desc: 'Serving was experiencing an issue', service_name: 'Serving', uri: 'incidents/c' }, { begin: '2020-01-01T10:00:00Z', end: '2020-01-09T10:00:00Z', external_desc: 'An old update', service_name: 'Ranking', uri: 'incidents/d' }];
let down = false; const sources = { json: async (id, u) => { if (down) throw new Error('no'); if (id !== 'google-status' || !u.startsWith('https://status.search.google.com/')) throw new Error(`unexpected ${u}`); return status; } };
const h = researchHandlers({ dataDir: () => dir, sources: () => sources });
const run = async (view, input = {}) => { const q = await h.research_quote({ view, input: { siteUrl: site, ...input }, fresh: true }), { runId } = await h.research_run({ quoteId: q.quoteId }); let r; do { await new Promise(r => setTimeout(r, 10)); r = await h.research_progress({ runId }); } while (r.state === 'running'); const p = r.resultId ? (await h.research_result({ id: r.resultId })).payload : null; return { ...r, q, p, rows: id => p?.tables.find(t => t.id === id)?.rows ?? [] }; };
const fits = r => r.p.tables.every(t => t.rows.every(x => x.length === t.columns.length));
ok('only ranking updates, oldest first', (await googleUpdates(sources)).map(u => u.name).join('|') === 'An old update|October 2026 core update|January 2027 core update');
{
  const eight = Array.from({ length: 8 }, (_, i) => `/guides/${i}`), r = await run('change-test', { pages: eight, date: change, against: 'folder' });
  ok('the changed guides did better, by about what was put in', r.state === 'done' && r.q.usd === 0 && fits(r) && /^Yes/.test(r.p.verdict) && +/up (\d+)%/.exec(r.p.verdict)[1] > 55 && +/up (\d+)%/.exec(r.p.verdict)[1] < 105 && r.p.notes[0].includes('8 weeks before against 6 after') && r.p.notes[0].includes('same folder'), r.error ?? [r.p.verdict, r.p.notes]);
  ok('the weekly charts start in the right week, with the change marked', r.p.charts[0].points.length === 14 && r.p.charts[0].points[8].x === change && r.p.charts[0].points[8].mark === 'The change' && r.p.charts[0].points.filter(p => p.mark).length === 1, r.p.charts[0]);
  ok('an update in these weeks is pointed out', r.p.notes.some(n => /January 2027 core update/.test(n)) && !r.p.notes.some(n => /old update|Serving/.test(n)));
  const n = await run('change-test', { pages: eight.map(p => p.replace('guides', 'posts')), date: change, against: 'all' }); ok('pages nobody changed: no clear change, and no gain is claimed', /^No clear change/.test(n.p.verdict) && n.p.facts[2].value === null, n.p.verdict);
  ok('too soon, no pages, a wrong day or an unknown page is refused in words', /two full weeks/.test((await run('change-test', { pages: ['/guides/1'], date: day(5) })).error) && /Type the pages/.test(await throws(() => run('change-test', { pages: [], date: change }))) && /like this/.test(await throws(() => run('change-test', { pages: ['/a'], date: 'last week' }))) && /None of those pages/.test((await run('change-test', { pages: ['/nope'], date: change })).error));
}
{
  await h.note_add({ siteUrl: site, date: change, text: ' New   titles ' }); const bad = await throws(() => h.note_add({ siteUrl: site, date: change, text: ' ' })), bad2 = await throws(() => h.note_add({ siteUrl: 'sc-domain:other.test', date: change, text: 'x' }));
  const r = await run('timeline', { days: '180' }), at = n => r.rows('events').find(x => x[0] === n); ok('a note needs words and one of your sites', /Say what/.test(bad) && /not in the console/.test(bad2));
  ok('updates and notes sit on the days they happened', r.state === 'done' && fits(r) && r.p.charts[0].points.length === 180 && r.p.charts[0].points.filter(p => p.mark).map(p => `${p.x} ${p.mark}`).join('|') === `2026-10-01 October 2026 core update|${change} New titles|2026-12-16 January 2027 core update`, r.error ?? r.p.charts[0].points.filter(p => p.mark));
  ok('two weeks each side; an update not finished has no "after"', at('New titles')[4] > 0 && at('New titles')[5] > at('New titles')[4] && at('January 2027 core update')[5] === null && at('January 2027 core update')[6] === null, r.rows('events'));
  await h.note_delete({ siteUrl: site, id: r.p.chartNotes[0].id }); down = true; const s = await run('timeline'); ok('a note can be removed; without Google\'s list the rest stands, and it is said', s.p.chartNotes.length === 0 && s.p.facts[0].value === null && s.p.notes.some(n => /could not be read/.test(n)), s.p.facts); down = false;
}
{
  // Two looks, through the real inspector.
  const say = { '/guides/1': ['PASS', 'Submitted and indexed', '/guides/1'], '/guides/2': ['PASS', 'Submitted and indexed', '/guides/2'], '/moved': ['PASS', 'Submitted and indexed', '/moved'] };
  const gsc = { inspectUrl: async (_s, u) => { const x = say[u.slice(B.length)] ?? ['PASS', 'Submitted and indexed', u.slice(B.length)]; return { indexStatusResult: { verdict: x[0], coverageState: x[1], googleCanonical: B + x[2], userCanonical: u } }; } };
  const look = () => new UrlInspector(gsc, dir).run(site, { limit: 200, delayMs: 0 }, () => {}, new AbortController().signal);
  await look(); let r = await run('index-watch'); ok('after one look there is nothing to compare', r.p.facts[3].value === 0 && r.rows('changes').length === 0 && fits(r), r.error);
  say['/guides/1'] = ['NEUTRAL', 'Crawled - currently not indexed', '/guides/1']; say['/guides/2'][2] = '/guides/3'; say['/moved'] = ['NEUTRAL', 'Page with redirect', '/moved']; await look(); r = await run('index-watch');
  ok('the second look keeps what changed', r.rows('changes').map(x => `${x[0].slice(B.length)}:${x[1]}`).sort().join() === '/guides/1:Dropped,/guides/2:Address replaced,/moved:Now redirects', r.rows('changes'));
  ok('a redirect is not a page Google left out', r.rows('out').length === 1 && r.rows('other').length === 1 && r.p.notes.some(n => /1 inspected address redirects/.test(n)), r.rows('out'));
  const gone = Object.fromEntries(r.rows('gone').map(x => [x[0].slice(B.length), x[1]]));
  ok('gone for two weeks, with what we know; not one seen last week or seldom', Object.keys(gone).sort().join() === '/broke,/hidden,/moved,/vanished' && gone['/broke'] === 'It answers 500' && /own settings/.test(gone['/hidden']) && /No reason/.test(gone['/vanished']) && r.p.facts[0].value === 2 && /2 you redirected/.test(r.p.facts[0].note), [gone, r.p.facts[0]]);
}
{
  const r = await run('forecast'), last = r.p.charts[0].points.filter(p => p.lo == null).at(-1), f = await run('forecast', { pages: ['/posts/*'] });
  ok('the forecast starts the week after the figures end', r.state === 'done' && fits(r) && r.rows('weeks')[0][0] === day(-1) && last.x === day(6) && r.p.charts[0].points.at(-1).hi >= r.p.charts[0].points.at(-1).lo, r.error ?? [r.rows('weeks')[0], last]);
  ok('one folder can be forecast by itself', +f.p.facts[0].note.replace(/\D/g, '') < +r.p.facts[0].note.replace(/\D/g, '') * 0.6 && /\/posts\/\*/.test((await h.research_result({ id: f.resultId })).title), f.p.facts[0]);
}
console.log(`\n${pass} passed, ${fail} failed`);
try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Windows may still hold a file */ }
process.exit(fail ? 1 : 0);
