// Sites that refresh by themselves, the summary they send, an audit issue as a GitHub issue, and the printed report.
// Nothing is crawled or sent: the job queue, the audit and the webhook are stand-ins.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { issueLink, issueText, repoName } from '../dist/core/issueText.js';
import { dbPathFor } from '../dist/core/paths.js';
import { buildPrintReport } from '../dist/core/printReport.js';
import { ResearchStore } from '../dist/core/research/store.js';
import { deleteSchedule, finishDone, saveSchedule, schedules, siteSummary, startDue } from '../dist/core/siteSchedule.js';

let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 900)}`); } };
const throws = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
const dir = mkdtempSync(path.join(os.tmpdir(), 'sched-')), A = 'sc-domain:a.test', B = 'sc-domain:b.test', hook = 'https://hooks.example.com/services/SECRET';
for (const s of [A, B]) { const d = new AuditDatabase(dbPathFor(dir, s)); d.upsertProperty(s, 'apex'); d.close(); }
const s = new ResearchStore(dir), at = x => new Date(x), list = () => schedules(s), one = site => list().find(x => x.siteUrl === site);

// 1. What the user sets.
saveSchedule(s, { siteUrl: A, every: 'week', day: 1, webhook: hook }, at('2026-12-23T10:00:00Z'));
ok('off until set, then the next such day', list().length === 1 && one(A).nextAt === '2026-12-28T06:00:00.000Z' && one(A).lastAt === null);
ok('only the host of the webhook is ever shown', one(A).host === 'hooks.example.com' && !JSON.stringify(list()).includes('SECRET'));
saveSchedule(s, { siteUrl: A, every: 'month', day: 5 }, at('2026-12-23T10:00:00Z')); ok('a change keeps the webhook already given', one(A).nextAt === '2027-01-05T06:00:00.000Z' && one(A).host === 'hooks.example.com');
saveSchedule(s, { siteUrl: A, every: 'month', day: 5, webhook: '' }, at('2026-12-23T10:00:00Z')); ok('and it can be taken away', one(A).host === null);
ok('nonsense is refused', !!(await throws(() => saveSchedule(s, { siteUrl: A, every: 'hour', day: 1 }))) && !!(await throws(() => saveSchedule(s, { siteUrl: A, every: 'week', day: 7 }))) && !!(await throws(() => saveSchedule(s, { siteUrl: A, every: 'month', day: 31 }))) && !!(await throws(() => saveSchedule(s, { siteUrl: A, every: 'week', day: 1, webhook: 'http://x.test/' }))));

// 2. Running.
saveSchedule(s, { siteUrl: A, every: 'week', day: 1, webhook: hook }, at('2026-12-23T10:00:00Z')); saveSchedule(s, { siteUrl: B, every: 'week', day: 1 }, at('2026-12-23T10:00:00Z'));
const jobs = new Map(), started = [], posts = [], audits = []; let n = 0;
const manager = { submit: (type, args, run, o) => { const id = `j${++n}`; started.push({ id, type, args, o }); jobs.set(id, { id, type, state: 'queued' }); return id; }, get: id => jobs.get(id) };
const data = { clickWindows: { current: 80, prior: 100 }, healthScore: { score: 91 }, findings: { runId: 'r2', byCheck: [{ check_id: 'broken-internal-links', severity: 'high', priority: 2, urls: 3, count: 3 }, { check_id: 'title-too-long', severity: 'low', priority: 9, urls: 9, count: 9 }] }, auditDeltas: [{ runId: 'r2', opened: 1, resolved: 4 }], drift: { counts: { nowErroring: 2, noindexAdded: 0 }, top: [{ urlKey: 'https://a.test/x', severity: 'crit' }] } };
const o = { dataDir: () => dir, pick: () => manager, jobs: {}, audit: async site => { audits.push(site); }, data: async () => data, post: async (to, text) => { posts.push({ to, text }); } };
{
  ok('nothing starts before its time', startDue(s, o, at('2026-12-28T05:59:00Z')).length === 0 && !started.length);
  const other = new ResearchStore(dir), first = startDue(s, o, at('2027-01-20T09:00:00Z')), second = startDue(other, o, at('2027-01-20T09:00:00Z')); other.close();
  ok('each site starts once, whoever is looking, and once however long the computer was off', first.length === 2 && second.length === 0 && started.length === 2 && one(A).nextAt === '2027-01-25T06:00:00.000Z' && one(A).running, [first, second, started]);
  ok('it is the free steps only', started.every(j => j.type === 'refresh' && j.args.ranks === false), started);
  await finishDone(s, o, at('2027-01-20T09:01:00Z')); ok('nothing is said while it runs', !audits.length && !posts.length && one(A).running);
  for (const j of jobs.values()) j.state = 'completed'; await Promise.all([finishDone(s, o, at('2027-01-20T09:30:00Z')), (async () => { const t = new ResearchStore(dir); await finishDone(t, o, at('2027-01-20T09:30:00Z')); t.close(); })()]);
  ok('then each is audited once, and only the site with a webhook reports', audits.sort().join() === `${A},${B}` && posts.length === 1 && posts[0].to === hook && /summary sent/.test(one(A).lastResult) && one(B).lastResult === 'Refreshed and audited.' && !one(A).running, [audits, posts.length, list()]);
}
{
  startDue(s, o, at('2027-01-25T07:00:00Z')); jobs.get(started[2].id).state = 'interrupted'; jobs.get(started[3].id).state = 'cancelled'; await finishDone(s, o, at('2027-01-25T07:05:00Z')); const byId = Object.fromEntries(started.slice(2).map(j => [j.args.siteUrl, j.id]));
  const cut = started[2].args.siteUrl, off = started[3].args.siteUrl; ok('one that was cut off is tried once more, an hour later', one(cut).nextAt === '2027-01-25T08:05:00.000Z' && /try again/.test(one(cut).lastResult) && !!byId[cut]);
  ok('one the user stopped is not', one(off).nextAt === '2027-02-01T06:00:00.000Z' && one(off).lastResult === 'You stopped it.');
  startDue(s, o, at('2027-01-25T08:06:00Z')); jobs.get(started[4].id).state = 'failed'; jobs.get(started[4].id).error = 'no route'; await finishDone(s, o, at('2027-01-25T08:10:00Z')); ok('a second failure is the end of it, and is said', /did not finish: no route/.test(one(cut).lastResult) && one(cut).nextAt === '2027-02-01T06:00:00.000Z' && (cut !== A || /did not finish/.test(posts.at(-1).text)), one(cut));
  startDue(s, o, at('2027-02-01T07:00:00Z')); jobs.clear(); await finishDone(s, o, at('2027-02-01T08:00:00Z')); ok('a job nobody can find is waited for', one(A).running); await finishDone(s, o, at('2027-02-02T10:00:00Z')); ok('but not for ever', !one(A).running && /try again/.test(one(A).lastResult));
  startDue(s, o, at('2027-02-02T11:30:00Z')); for (const j of jobs.values()) j.state = 'completed'; await finishDone(s, { ...o, post: async () => { throw new Error('It answered 404.'); } }, at('2027-02-02T12:00:00Z')); ok('a webhook that is gone is said, and the audit still counts', /then a problem: It answered 404/.test(one(A).lastResult), one(A));
  // Closed in the middle of the audit: the audit is still owed, and is done once.
  startDue(s, o, at('2027-02-09T07:00:00Z')); for (const j of jobs.values()) j.state = 'completed'; const was = audits.length;
  void finishDone(s, { ...o, audit: () => new Promise(() => {}) }, at('2027-02-09T07:30:00Z')); ok('a site being audited still counts as busy', one(A).running);
  await finishDone(s, o, at('2027-02-09T07:40:00Z')); ok('a second program leaves a fresh audit alone', !audits.slice(was).includes(A));
  await finishDone(s, o, at('2027-02-09T09:00:00Z')); ok('an audit cut off by closing the program is done later', audits.slice(was).filter(x => x === A).length === 1 && !one(A).running && /audited/.test(one(A).lastResult), [audits.slice(was), one(A)]);
  // A busy job that looks dead but was alive minutes ago.
  startDue(s, o, at('2027-02-16T07:00:00Z')); const mine = started.findLast(j => j.args.siteUrl === A); jobs.get(mine.id).state = 'interrupted';
  await finishDone(s, { ...o, pick: () => ({ ...manager, possiblyRunning: () => [{ id: mine.id }] }) }, at('2027-02-16T07:05:00Z')); ok('a job that missed one sign of life is not given up', one(A).running);
  jobs.get(mine.id).state = 'completed'; const sent = posts.length; await finishDone(s, { ...o, audit: async () => saveSchedule(s, { siteUrl: A, every: 'week', day: 1, webhook: '' }, at('2027-02-16T07:30:00Z')) }, at('2027-02-16T07:30:00Z')); ok('a webhook taken away during the audit is not written to', posts.length === sent);
  ok('stopping it', deleteSchedule(s, A) && !one(A) && !deleteSchedule(s, A));
}

// 3. The summary.
{
  const t = siteSummary('a.test', data); ok('what changed, in words', /last 28 days: 80, down 20% on/.test(t) && /health: 91/.test(t) && /1 new finding, 4 fixed/.test(t) && /2 pages stopped working/.test(t) && t.includes('https://a.test/x') && /Worth fixing first/.test(t) && !/title-too-long|60 char/.test(t), t);
  const bare = siteSummary('a.test', {}); ok('nothing measured, nothing claimed', bare.split('\n').length === 1, bare); ok('few clicks give no percentage', /3 \(5 in the 28 before\)/.test(siteSummary('a.test', { clickWindows: { current: 3, prior: 5 } })) && !/%/.test(siteSummary('a.test', { clickWindows: { current: 3, prior: 5 } })));
  ok('an old comparison is not passed off as new', !/stopped working/.test(siteSummary('a.test', { drift: { ...data.drift, staleness: 'old' } }))); ok('a step that failed is said first', /with a problem/.test(siteSummary('a.test', data, 'Search Console is not connected.').split('\n')[0]));
}

// 4. A GitHub issue.
{
  ok('a repository, however it is typed', ['o/r', 'https://github.com/o/r', 'https://github.com/o/r.git', 'github.com/o/r'].map(repoName).join() === 'o/r,o/r,o/r,' && [' o/r '].map(repoName).join() === 'o/r' && ['o', 'https://gitlab.com/o/r', '../..', 'o/..', 'a b/c', ''].every(x => repoName(x) === null), ['o/r', 'github.com/o/r', 'https://gitlab.com/o/r', '../..'].map(repoName));
  const p = { site: 'a.test', title: 'Broken links', fix: 'Ask @sam about #12', severity: 'high', urls: ['https://a.test/x', 'https://a.test/<b>'], total: 9 }, t = issueText(p);
  ok('the fix and the pages, as boxes to tick', /Severity: high/.test(t) && /- \[ \] <https:\/\/a\.test\/x>/.test(t) && /2 most valuable of 9/.test(t) && !t.includes('<b>'), t); ok('it names no person and no other issue by accident', !/@sam|#12/.test(t));
  const l = issueLink('o/r', p.title, t), long = issueLink('o/r', 'T', issueText({ ...p, urls: Array.from({ length: 50 }, (_, i) => `https://a.test/${'x'.repeat(150)}/${i}`), total: 50 })); ok('the link only opens a form', l.url.startsWith('https://github.com/o/r/issues/new?title=Broken+links&body=') && !l.cut); ok('a long one is cut at a line and says so', long.cut && long.url.length <= 6000 && /did\+not\+fit/.test(long.url));
}

// 5. The printed report.
{
  const rec = (checkId, title, fix, urls) => ({ checkId, title, fix, severity: 'high', count: urls.length, examples: urls.map(urlKey => ({ urlKey })) });
  const d = { siteUrl: A, clickWindows: { current: 80, prior: 100 }, monthly: { months: [{ month: '2026-10', clicks: 50, impressions: 1, days: 31 }, { month: '2026-11', clicks: 100, impressions: 1, days: 30 }, { month: '2026-12', clicks: 20, impressions: 1, days: 9, partial: true }], gscMinDate: '2026-10-01', gscMaxDate: '2026-12-09' }, strikingDistance: [{ query: 'just off', position: 12, impressions: 50, clicks: 0 }, { query: 'far away', position: 40, impressions: 900, clicks: 0 }],
    findings: { runId: 'r', total: 5, finishedAt: '2026-12-09', byCategory: [], top: [], byCheck: [{ check_id: 'broken-internal-links', category: 'crawlability', severity: 'high', count: 2, urls: 2, priority: 9 }, { check_id: 'title-too-long', category: 'onpage', severity: 'low', count: 3, urls: 3, priority: 1 }], recommendations: [{ category: 'x', checks: [rec('broken-internal-links', 'Links that go nowhere', 'Change <them>. Then check again. And a third sentence.', ['https://a.test/1', 'https://a.test/2']), rec('title-too-long', 'Long titles', 'Shorten.', ['https://a.test/3'])] }] } };
  const cols = ['section', 'where', 'pages', 'ok', 'clicks', 'change', 'share', 'idle', 'position', 'issues'].map(key => ({ key, label: key, kind: 'num' })), sections = { id: 's', label: 'S', columns: cols, rows: [['Guides', '/g/*', 9, 9, 70, -12.4, 87, 2, 5, 1], ['Tags', '/t/*', 9, 0, 0, null, 0, 0, null, 0], ['Everything else', null, 3, 3, 10, null, 13, 1, 9, 0]] };
  const h = buildPrintReport({ data: d, portfolio: null, domain: 'a.test', sections, version: '1' }), where = x => h.indexOf(x);
  ok('jobs in order, each issue once with its fix and pages', where('Fix broken pages and redirects') > 0 && where('Fix broken pages and redirects') < where('Win more clicks') && h.includes('Change &lt;them&gt;. Then check again.') && !h.includes('third sentence') && h.includes('/1<br>/2'));
  ok('a drawn month by month, with unfinished months marked', (h.match(/class="part"/g) ?? []).length === 1 && /height:50\.0%/.test(h) && /pale bar/.test(h)); ok('sections, without the ones Google keeps out', h.includes('Guides') && h.includes('-12%') && !h.includes('>Tags<')); ok('only searches that really are just off the first page', h.includes('just off') && !h.includes('far away'));
  const bare = buildPrintReport({ data: { siteUrl: A }, portfolio: null, domain: 'a.test', version: '1' }); ok('no data, no empty tables', !/<table/.test(bare) && !/class="bars"/.test(bare));
}
s.close(); console.log(`\n${pass} passed, ${fail} failed`);
try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Windows may still hold a file */ }
process.exit(fail ? 1 : 0);
