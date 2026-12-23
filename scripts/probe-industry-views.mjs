// Jobs, Google traffic by type, authors and old articles, and AI crawler rules, and the opt-in notice to Google
// about job pages. Everything outside is a stand-in: no key, no network, nothing is ever sent.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { GoogleError, googleError } from '../dist/core/googleApi.js';
import { ensureSurfaceSchema, surfacesSynced, SURFACES, syncSurfaces } from '../dist/core/gscSurfaces.js';
import { dbPathFor } from '../dist/core/paths.js';
import { storeRobotsTxt } from '../dist/core/robotsStore.js';
import { pacificDay, PER_DAY, PER_PRESS, roleOf } from '../dist/core/research/jobs.js';
import { contentSignals, oldAdvice, robotsFile, robotsLines } from '../dist/core/research/publisher.js';
import { researchHandlers } from '../dist/core/research/service.js';
import { PAID_CALLS } from '../dist/core/research/types.js';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 1000)}`); } };
const dir = mkdtempSync(path.join(os.tmpdir(), 'industry-views-')), site = 'sc-domain:site.test', B = 'https://site.test', END = '2026-12-20', day = n => new Date(Date.parse(END) - n * 864e5).toISOString().slice(0, 10);

// 1. The small rules.
ok('a role is the title without its place, pay or reference', ['Nurse - Leeds (Nights)', 'NURSE', 'Nurse, £30k', 'Nurse | Acme'].every(t => roleOf(t) === 'nurse') && roleOf('Director, Delivery') === 'director, delivery' && roleOf('Front-end developer') === 'front-end developer', roleOf('Nurse - Leeds (Nights)'));
ok("Google's day ends at midnight in California", pacificDay(new Date('2026-12-20T07:30:00Z')) === '2026-12-19' && pacificDay(new Date('2026-12-20T08:30:00Z')) === '2026-12-20');
{
  const A = o => oldAdvice({ clicks: 0, lastYear: 0, shown: 0, shownYear: 0, position: null, ...o }).what;
  ok('old articles: each answer', A({ clicks: 50, lastYear: 60 }) === 'Keep' && A({ clicks: 20, lastYear: 60 }) === 'Update' && A({ clicks: 2, shown: 400, shownYear: 5000, position: 9 }) === 'Update' && A({ shownYear: 3 }) === 'Merge or retire' && A({ clicks: 2, shown: 60, shownYear: 900, position: 45 }) === 'Leave for now');
  ok('with under a year of figures nothing is called unread', A({ lastYear: null, shownYear: null }) === 'Leave for now' && A({ clicks: 12, lastYear: null, shownYear: null }) === 'Keep');
}
{
  const s = contentSignals('Content-Signal: search=yes, ai-train=no\n# Content-Signal: ai-input=no\nUser-agent: *');
  ok('licence lines are read, and comments are not', s.search === true && s['ai-train'] === false && !('ai-input' in s), s);
  const open = robotsLines('User-agent: *\nDisallow: /cart\n', 'answers'), shut = robotsLines('User-agent: *\nDisallow: /cart\nDisallow: /\n', 'answers');
  ok('training is blocked and answers left alone when all are open', open.block.includes('GPTBot') && open.allow.length === 0 && open.lines.at(-1) === 'Disallow: /' && !open.lines.includes('User-agent: OAI-SearchBot'), open);
  ok('letting one in keeps your other rules for it', shut.block.length === 0 && shut.allow.includes('OAI-SearchBot') && shut.lines.includes('Disallow: /cart') && !shut.lines.includes('Disallow: /'), shut);
  const own = ['User-agent: GPTBot', 'Allow: /', '', 'User-agent: CCBot', 'User-agent: Bingbot', 'Disallow: /private', '', 'User-agent: *', 'Disallow: /cart', '', 'Sitemap: https://a.test/s.xml'].join('\n'), r = robotsLines(own, 'answers'), file = robotsFile(own, r), again = robotsLines(file, 'answers');
  ok('a crawler with rules of its own is taken out of them first', r.named.includes('GPTBot') && r.named.includes('CCBot') && again.block.length + again.allow.length === 0, [r.named, file]);
  ok('and everything else in the file stays as it was', /User-agent: Bingbot\nDisallow: \/private/.test(file) && /User-agent: \*\nDisallow: \/cart/.test(file) && file.includes('Sitemap: https://a.test/s.xml') && (file.match(/GPTBot/g) ?? []).length === 1 && !/^Allow: \/$/m.test(file), file);
  ok('nothing to do gives no lines', robotsLines('', 'all').lines.length === 0);
  const after = robotsLines(`User-agent: *\nDisallow: /cart\n\n${open.lines.join('\n')}`, 'answers'); ok('adding the lines does what was asked', after.block.length + after.allow.length === 0, after);
}
// 2. A site.
const adb = new AuditDatabase(dbPathFor(dir, site)), db = adb.db; adb.upsertProperty(site, 'apex');
{
  const crawl = db.prepare("INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status, started_at) VALUES (?, ?, 'site.test', 'completed', ?)"); crawl.run('c1', B, '2026-12-10 10:00:00'); crawl.run('c2', B, '2026-12-20 10:00:00');
  const add = db.prepare("INSERT INTO pages (crawl_id, url, url_key, status_code, content_type, is_internal, indexable, title, h1, inlink_count, robots, json_ld, body_chunks) VALUES ('c2', @u, @u, @s, 'text/html', 1, @i, @t, @t, @n, @r, @j, @b)");
  const page = (p, t, nodes, o = {}) => add.run({ u: B + p, s: o.s ?? 200, i: o.i ?? 1, t, n: o.n ?? 1, r: o.r ?? null, j: nodes ? JSON.stringify([].concat(nodes).map(x => JSON.stringify(x))) : null, b: JSON.stringify([{ heading: t, level: 1, text: o.text ?? `${t} and more words about it` }]) });
  const job = (title, o = {}) => ({ '@type': 'JobPosting', title, hiringOrganization: { name: 'Acme' }, validThrough: '2027-03-01', ...o });
  page('/', 'Home', null); page('/nurse-1', 'Nurse', job('Nurse - Leeds')); page('/nurse-2', 'Nurse', job('Nurse (Nights)', { datePosted: '2026-12-14' })), page('/nurse-0', 'Nurse', job('Nurse', { datePosted: '2026-05-01' })), page('/cook-2', 'Baker', job('Baker')), page('/nurse-ad', 'Nurse at our jobs board', null); page('/nurse-3', 'Nurse', job('Nurse', { validThrough: undefined }));
  page('/closed', 'Cook', job('Cook'), { text: 'This job is no longer available' }); page('/old', 'Porter', job('Porter', { validThrough: '2026-12-15' })); page('/jobs', 'All jobs', [job('A'), job('B')]);
  page('/welder-1', 'Welder', job('Welder')); page('/welder-jobs', 'Welder jobs', null); page('/gone', 'x', null, { s: 410, i: 0 }); page('/hid', 'x', null, { i: 0, r: 'noindex' }); page('/plain', 'Now plain', null); page('/moved', 'x', null, { s: 301, i: 0 });
  const art = (o = {}) => ({ '@type': 'BlogPosting', headline: 'h', author: { '@type': 'Person', name: 'Ann' }, datePublished: '2024-01-01', ...o });
  page('/a-keep', 'Boiler care guide', art()); page('/a-update', 'Tap repair guide', art({ author: [{ name: 'Ann' }, { name: 'Bob' }] })); page('/a-dead', 'Boiler care tips', art({ author: undefined })); page('/a-fresh', 'Pump news', art({ dateModified: '2026-12-01' })); page('/a-new', 'New drains', art({ datePublished: '2026-12-01' })); page('/a-undated', 'No date', art({ datePublished: undefined }));
  const snap = db.prepare("INSERT INTO page_snapshots (crawl_id, url_key, captured_at, status_code, indexable, schema_types) VALUES (?, ?, ?, 200, 1, ?)");
  for (const p of ['/nurse-1', '/closed', '/old', '/welder-1', '/gone', '/hid', '/plain', '/moved', '/never-reached']) snap.run('c1', B + p, '2026-12-10', 'JobPosting'); snap.run('c1', `${B}/nurse-3`, '2026-12-10', 'WebPage'); snap.run('c2', `${B}/`, '2026-12-20', null);
  const link = db.prepare("INSERT INTO links (crawl_id, source_url, target_url, source_key, target_key, is_internal, placement) VALUES ('c2', @s, @t, @s, @t, 1, 'body')"); for (const [s, t] of [['/welder-jobs', '/welder-1'], ['/nurse-ad', '/nurse-1'], ['/nurse-1', '/nurse-2'], ['/nurse-1', '/nurse-3']]) link.run({ s: B + s, t: B + t });
  db.prepare('INSERT INTO sitemap_urls (url_key, url) VALUES (?, ?)').run(`${B}/old`, `${B}/old`);
  const q = db.prepare("INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position) VALUES (?, 'q', ?, ?, 1, 10, 0.1, 5)"); q.run(END, `${B}/`, `${B}/`);
  const g = db.prepare('INSERT INTO gsc_page_totals (date, page, page_key, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, ?, 0, 8)');
  db.transaction(() => { for (let d = 0; d < 400; d++) { const old = d >= 364; for (const [p, c, i] of [['/', 1, 10], ['/a-keep', 2, 20], ['/a-update', old ? 5 : 1, 20], ['/nurse-1', 1, 5]]) g.run(day(d), B + p, B + p, c, i); } })();
  storeRobotsTxt(db, B, { status: 200, body: 'User-agent: *\nDisallow: /cart\n' });
}
// 3. Search Console's other types: asked for, stored, and "none" told apart from "not known".
{
  const asked = [], gsc = { fetchSearchAnalytics: async (_s, o, _x, on) => { asked.push(`${o.searchType}${o.scope ? '+ai' : ''}`); if (o.searchType === 'video') throw new Error('refused'); const n = { discover: 6, googleNews: 2, image: 1 }[o.searchType]; if (n && !o.scope) on({ rows: Array.from({ length: 56 }, (_, d) => ({ keys: [day(d), `${B}/a-keep`], clicks: d < 28 ? n : 1, impressions: 50 })) }); return 0; } };
  await syncSurfaces(db, gsc, site, { endDate: END, retentionStart: '2025-08-20', hostForm: 'apex', signal: new AbortController().signal });
  ok('each type is asked for by its documented name', asked.join() === 'web+ai,webMultimodal+ai,discover+ai,webMultimodal,discover,image,video,news,googleNews', asked);
  const got = surfacesSynced(db); ok('an empty answer is "none"; a refused one is "not known"', got.has('news') && !got.has('video') && got.size === SURFACES.length - 1, [...got]);
}
adb.close();
// 4. The views, through the same door as the dashboard.
const state = { calls: [], refuse: null, hours: null, live: {} };
const google = { email: 'robot@project.test', call: async (url, o) => { state.calls.push({ url, ...o }); if (state.refuse) throw state.refuse; if (/searchAnalytics/.test(url)) return { rows: (state.hours ?? (() => []))(o.body.dimensions) }; return {}; } };
const web = { '/robots.txt': 'User-agent: *\nDisallow: /cart\nContent-Signal: ai-train=no\nLicense: https://site.test/l.xml\n', '/.well-known/tdmrep.json': '[{"location":"/","tdm-reservation":1}]', '/': '<html></html>' };
const embed = async l => l.map(t => { const v = new Float32Array(3); v[/boiler/i.test(t) ? 0 : /tap/i.test(t) ? 1 : 2] = 1; return v; });
const deps = { dataDir: () => dir, google: () => (state.none ? null : google), embed, visit: async u => { const p = new URL(u).pathname; if (web[p] == null) throw new Error('404'); return { url: u, status: 200, type: '', text: web[p] }; }, probe: async l => l.map(({ url }) => ({ url, status: 200, metaRobots: 'max-image-preview:none', xRobotsTag: null, ...state.live[url.slice(B.length)] })) };
const h = researchHandlers(deps);
const run = async (view, input = {}) => { const q = await h.research_quote({ view, input: { siteUrl: site, ...input }, fresh: true }), { runId } = await h.research_run({ quoteId: q.quoteId }); let r; do { await new Promise(r => setTimeout(r, 10)); r = await h.research_progress({ runId }); } while (r.state === 'running'); const p = r.resultId ? (await h.research_result({ id: r.resultId })).payload : null; return { ...r, usd: q.usd, p, rows: t => p?.tables.find(x => x.id === t)?.rows ?? [] }; };
{
  const r = await run('jobs'), at = u => r.rows('jobs').find(x => x[7] === B + u), tell = r.rows('tell').map(x => `${x[0].slice(B.length)}:${x[1]}`).sort();
  ok('free, and every row fits its columns', r.state === 'done' && r.usd === 0 && r.p.tables.every(t => t.rows.every(x => x.length === t.columns.length)), r.error);
  ok('each job has its state', at('/closed')?.[1] === 'Closed, but marked up as open' && at('/old')?.[1] === 'Expired' && /sitemap and your own links/.test(at('/old')[2]) && at('/nurse-3')?.[1] === 'Open, with no end date' && at('/nurse-1')?.[1] === 'Open' && at('/nurse-1')[4] === 28, r.rows('jobs'));
  ok('a page listing jobs is not a job', !at('/jobs'));
  ok('a role with three jobs and no page is one to make; one with a page is not', r.rows('roles')[0][0] === 'Nurse' && r.rows('roles')[0][1] === 4 && r.rows('roles')[0][4] === 'Make a page listing them' && r.rows('roles').find(x => x[0] === 'Welder')[3] === `${B}/welder-jobs`, r.rows('roles'));
  ok('what to tell Google: new, expired, gone, hidden and unmarked, but not moved, unreached, or older than the last crawl', tell.join() === '/gone:Removed,/hid:Removed,/nurse-2:New or changed,/nurse-3:New or changed,/old:New or changed,/plain:New or changed' && r.p.notes.some(n => /1 job page was not reached/.test(n)) && r.p.notes.some(n => /1 open job has no datePosted/.test(n)), tell);
  // The notice.
  const refused = async a => { try { await h.jobs_notify(a); return false; } catch (e) { return e.message; } };
  ok('it needs the tick, a jobs result, and the page itself as the sender', /Tick/.test(await refused({ resultId: r.resultId })) && /gone/.test(await refused({ resultId: 999, confirm: true })) && PAID_CALLS.has('jobs_notify') && state.calls.length === 0);
  state.live = { '/gone': { status: 410 }, '/hid': { metaRobots: 'noindex' }, '/plain': { status: 404 }, '/nurse-3': { status: null } };
  const s = await h.jobs_notify({ resultId: r.resultId, confirm: true, urls: ['https://evil.test/'] });
  ok('each page is read again, and only what still holds is sent', s.sent === 4 && s.skipped.map(x => x.url.slice(B.length)).sort().join() === '/nurse-3,/plain' && state.calls.every(c => c.url === 'https://indexing.googleapis.com/v3/urlNotifications:publish' && c.scope === 'https://www.googleapis.com/auth/indexing' && c.body.url.startsWith(B)), s);
  ok('a removed page is sent as removed, and nothing else is', state.calls.map(c => `${c.body.url.slice(B.length)}:${c.body.type}`).sort().join() === '/gone:URL_DELETED,/hid:URL_DELETED,/nurse-2:URL_UPDATED,/old:URL_UPDATED' && state.calls.every(c => Object.keys(c.body).sort().join() === 'type,url'));
  state.calls.length = 0; const again = await h.jobs_notify({ resultId: r.resultId, confirm: true }); ok('nothing is sent twice', again.sent === 0 && state.calls.length === 0, again);
  const r2 = await run('jobs'); ok('what was sent is shown, with what is left today', r2.rows('tell').filter(x => x[3]).length === 4 && r2.p.notify.waiting === 2 && r2.p.notify.left === PER_DAY - 4 && r2.p.notify.press === PER_PRESS, r2.p.notify);
  state.live['/nurse-3'] = {}; const say = async e => { state.refuse = e; return (await h.jobs_notify({ resultId: r.resultId, confirm: true })).stopped; };
  ok('each refusal says what to do, and is not counted as sent', /Turn on "Web Search Indexing API"/.test(await say(new GoogleError('x', 403, 'SERVICE_DISABLED'))) && /make robot@project.test an Owner/.test(await say(googleError({ response: { status: 403, data: { error: { status: 'PERMISSION_DENIED', message: 'Failed to verify the URL ownership.' } } } }))) && /tomorrow/.test(await say(new GoogleError('q', 429, 'RESOURCE_EXHAUSTED'))));
  state.refuse = null; state.none = true; ok('with no key there is no offer to send', !(await run('jobs')).p.notify && /No Google service account/.test(await refused({ resultId: r.resultId, confirm: true }))); state.none = false; state.live = {}; state.calls.length = 0;
}
{
  const hours = [...Array(60)].map((_, i) => new Date(Date.parse('2026-12-21T05:00:00Z') - i * 36e5).toISOString().slice(0, 13)).filter((_, i) => i !== 3);
  state.hours = d => (d.length === 1 ? hours.map(x => ({ keys: [`${x}:00:00-08:00`], clicks: 2, impressions: 9 })) : hours.slice(0, 30).map((x, i) => ({ keys: [`${B}/${i % 2 ? "" : "#part"}`, `${x}:00:00-08:00`], clicks: 1, impressions: 3 })));
  const r = await run('traffic'), type = n => r.rows('types').find(x => x[0] === n);
  ok('each type has its clicks, change and "not measured"', r.state === 'done' && type('Discover')[1] === 168 && type('Discover')[2] === 28 && type('Discover')[3] === 500 && type('News tab')[1] === 0 && type('Videos tab')[1] === null && r.p.notes.some(n => /Not measured yet: Videos tab/.test(n)), r.error ?? r.rows('types'));
  ok('AI clicks stay inside normal search', type('Normal search')[1] === 28 * 5 && r.p.facts[2].value === 168 + 56 + 28, r.p.facts);
  ok('hours: an hour Google left out is zero, and the last day is counted', r.p.charts[0].points.length === 60 && r.p.charts[0].points.at(-4).y === 0 && r.p.facts[3].value === 46 && r.rows('hours')[0][1] === 23 && r.rows('hours')[0][2] === 7, [r.p.facts[3], r.rows('hours')]);
  ok('it only reads, and with the read-only permission', state.calls.every(c => /searchAnalytics\/query$/.test(c.url) && c.scope.endsWith('webmasters.readonly') && c.body.dataState === 'hourly_all'));
  state.refuse = new Error('no'); const x = await run('traffic'); ok('without the hours the rest still stands', x.state === 'done' && x.p.charts.length === 0 && x.p.facts[3].value === null && x.p.notes.some(n => /Google said: no/.test(n)), x.error); state.refuse = null;
}
{
  const r = await run('authors'), old = r.rows('old'), who = n => r.rows('authors').find(x => x[0] === n);
  ok('old articles only: changed, new and undated ones are left out', old.map(x => `${x[8].slice(B.length)}:${x[1]}`).join() === '/a-update:Update,/a-dead:Merge or retire,/a-keep:Keep' && r.p.notes.some(n => /1 article has no date/.test(n)), r.error ?? old);
  ok('an unread article is offered the closest page people do find', old[1][7] === `${B}/a-keep`, old[1]);
  ok('two authors both count; no author is said, not hidden', who('Ann')[1] === 5 && who('Bob')[1] === 1 && who('No author named')[1] === 1 && r.p.facts[1].value === 2, r.rows('authors'));
  ok('Discover and Google News are counted per author', who('Ann')[6] === 28 * 8 && who('Bob')[6] === 0, who('Ann'));
}
{
  const r = await run('airules', { wish: 'answers' }), bot = n => r.rows('bots').find(x => x[0] === n);
  ok('each crawler: what it may do and what to change', r.state === 'done' && bot('GPTBot')[5] === 'Block it' && bot('OAI-SearchBot')[5] === 'Nothing' && bot('GPTBot')[6] === 100 && /^User-agent: GPTBot\n/.test(r.p.copy.text) && r.p.copy.text.endsWith('Disallow: /') && /lets in 8 AI crawlers you want kept out\./.test(r.p.verdict), r.error ?? r.rows('bots'));
  ok('all three licence signals are found', r.rows('licence').map(x => x[1]).join('|') === 'training: no|Points to https://site.test/l.xml|Rights reserved', r.rows('licence'));
  ok('a signal that says one thing while the rules say another is pointed out', /says no training/.test(r.p.notes[0]));
  delete web['/robots.txt']; web['/.well-known/tdmrep.json'] = '<html>not found</html>'; const s = await run('airules', { wish: 'all' });
  ok('an unreadable file falls back to the last crawl, and says so', s.rows('licence').every(x => /^Not/.test(x[1])) && s.p.notes.some(n => /stored on/.test(n)) && s.p.facts[2].value === 0 && !s.p.copy, s.error ?? s.p.notes);
}
console.log(`\n${pass} passed, ${fail} failed`);
try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Windows may still hold a file */ }
process.exit(fail ? 1 : 0);
