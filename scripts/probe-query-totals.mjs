/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Google's totals per search: the date × query sync, and that every reader of a search's position and
// impressions shows Google's figures and not the ones added up from the pages.
//   npm run build:server && node scripts/probe-query-totals.mjs
// Offline: a fake Google client answers the real GscSync. "example shoes" shows three of our pages on every
// results page, at 2, 14 and 20: Google says shown 40 times a day at 2.0, the rows with a page add up to 120 at 12.0.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runAudit, runSingleCheck } from '../dist/audit/engine.js';
import { contentArchitecture } from '../dist/audit/contentArchitecture.js';
import { auditHistory } from '../dist/audit/history.js';
import { clusterKeywordList } from '../dist/audit/keywordList.js';
import { suggestPages } from '../dist/audit/opportunities.js';
import { selectReconTargets, targetFor } from '../dist/audit/recon.js';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { getDashboardData } from '../dist/core/dashboardData.js';
import { GscSync } from '../dist/core/GscSync.js';
import { dbPathFor } from '../dist/core/paths.js';
import { runQueryData } from '../dist/core/queryData.js';

let pass = 0, fail = 0;
const t = (name, cond, detail) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? ` :: ${JSON.stringify(detail)?.slice(0, 500)}` : ''}`); cond ? pass++ : fail++; };
const day = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
const SITE = 'sc-domain:example.com', at = p => `https://example.com${p}`, MAX = day(new Date().toISOString().slice(0, 10), -3), DAYS = Array.from({ length: 100 }, (_, k) => day(MAX, k - 99));

/** Per day: each search with our pages on it. Google's own total is one impression per results page, at the best place. */
const SEARCHES = [
  { q: 'example shoes', shown: 40, pages: [['/shoes', 2, 4], ['/blog/shoes', 14, 1], ['/shoes/red', 20, 0]] },
  // Really at 12 (striking distance), and a second page far below that used to drag it to 26.
  { q: 'trail boots', shown: 30, pages: [['/boots', 12, 1], ['/blog/boots', 40, 0]] },
  { q: 'trail boots sale', shown: 20, pages: [['/boots', 15, 0]] },
  // On page one for a page that Google shows, not striking distance: added up it read 13.
  { q: 'walking poles', shown: 10, pages: [['/poles', 7, 0], ['/blog/poles', 19, 0]] },
];
function google({ failTotals = false } = {}) {
  const calls = [];
  return { calls, async fetchSearchAnalytics(_site, o, _signal, onPage) {
    const dims = o.dimensions.join(','); calls.push({ dims, start: o.startDate, end: o.endDate });
    if (dims === 'date,query' && failTotals) throw new Error('no totals today');
    const rows = [], add = (keys, clicks, impressions, position) => rows.push({ keys, clicks, impressions, ctr: clicks / impressions, position });
    for (const d of DAYS.filter(d => d >= o.startDate && d <= o.endDate)) for (const s of SEARCHES) {
      if (dims === 'date,query') add([d, s.q], s.pages.reduce((n, p) => n + p[2], 0), s.shown, Math.min(...s.pages.map(p => p[1])));
      else for (const [p, pos, clicks] of s.pages) add(dims === 'date,page' ? [d, at(p)] : [d, s.q, at(p)], clicks, s.shown, pos);
    }
    if (dims === 'date,page') { const by = new Map(); for (const r of rows) by.set(r.keys.join(), r); rows.splice(0, rows.length, ...by.values()); }
    onPage({ rows, totalSoFar: rows.length, startRow: 0 }); return rows.length;
  } };
}
const dir = mkdtempSync(path.join(tmpdir(), 'sac-query-totals-')), sync = (g, o = {}) => new GscSync(g, dir, { surfaces: false }).run(SITE, { startDate: day(MAX, -89), endDate: MAX, ...o }, () => {}, new AbortController().signal);
const use = fn => { const a = new AuditDatabase(dbPathFor(dir, SITE)); try { return fn(a.db); } finally { a.close(); } };
try {
  // A database as the last version left it: rows with a page, no totals per search.
  await sync(google(), { startDate: DAYS[0] });
  use(db => {
    db.exec('DELETE FROM gsc_query_totals');
    db.exec(`DELETE FROM search_analytics WHERE date > '${day(MAX, -2)}'`);
    db.prepare("INSERT INTO crawl_metadata (crawl_id,base_url,base_domain,status,urls_crawled,max_pages) VALUES ('c1','https://example.com','example.com','completed',2,100)").run();
    const p = db.prepare("INSERT INTO pages (crawl_id, url, url_key, status_code, indexable, content_type, click_depth, ipr, inlink_count) VALUES ('c1', ?, ?, 200, 1, 'text/html', 1, 60, 5)");
    for (const u of new Set(SEARCHES.flatMap(s => s.pages.map(x => x[0])))) p.run(at(u), at(u));
  });
  const kw = (d, q = 'example shoes') => d.topKeywords.find(k => k.query === q);
  const old = getDashboardData(dir, SITE), oldRun = runAudit(dir, SITE, {});
  t('without the totals: the old figures, and it says so', old.queryTotalsSource === 'added-up' && kw(old).position === 12 && oldRun.queryTotalsSource === 'added-up', [old.queryTotalsSource, kw(old)]);

  let threw = false; try { await sync(google({ failTotals: true })); } catch { threw = true; }
  t('when the totals cannot be fetched, nothing is written', threw && use(db => db.prepare('SELECT MAX(date) FROM search_analytics').pluck().get()) === day(MAX, -2));

  const g = google(), r = await sync(g), asked = g.calls.find(c => c.dims === 'date,query');
  t('the next sync fetches them back to the first stored day', asked?.start === DAYS[0] && r.queryTotals?.backfill === true && r.queryTotals.rowsFetched === 400, [asked, r.queryTotals]);
  t('while the other rows only fetch the last days', g.calls.find(c => c.dims === 'date,query,page').start === day(MAX, -6), g.calls);
  const g2 = google(); await sync(g2);
  t('the sync after that is a few days, with no row twice', g2.calls.find(c => c.dims === 'date,query').start === day(MAX, -4) && use(db => db.prepare('SELECT COUNT(*) FROM gsc_query_totals').pluck().get()) === 400, g2.calls);

  const d = getDashboardData(dir, SITE), k = kw(d), wins = q => d.quickWins.find(x => x.query === q);
  t("a search answered by three pages shows Google's position", d.queryTotalsSource === 'query-totals' && k.position === 2 && k.prevPosition === 2, k);
  t('and the same clicks as before', k.clicks === 28 * 5 && k.clicks === kw(old).clicks, [k, kw(old)]);
  t('quick wins count it once, at that position', wins('example shoes')?.impressions === 40 * 28 && wins('example shoes').position === 2, wins('example shoes'));
  t('striking distance on the dashboard is the searches Google puts on page two', d.strikingDistance.map(x => x.query).sort().join() === 'trail boots,trail boots sale' && d.strikingDistance.find(x => x.query === 'trail boots').position === 12, d.strikingDistance);
  t('the spread of positions counts each search once a day', d.rankingDistribution.every(x => x.b1 === 40 && x.b2 === 10 && x.b3 === 50 && x.b4 === 0), d.rankingDistribution[0]);
  const split = d.brandedSplit; t('the brand split adds up to what Google showed', split.branded.impressions === 40 * 28 && split.nonBranded.impressions === 60 * 28, split);
  const both = d.cannibalisationTable.find(x => x.query === 'example shoes');
  t('pages competing for a search still list each page, and the search counts once', both?.urls.length >= 2 && both.totalImpressions === 40 * 90, both);

  const found = runSingleCheck(dir, SITE, 'striking-distance').findings, boots = found.find(f => f.evidence.query === 'trail boots');
  t('the check raises one finding per search, on the page shown most', found.length === 2 && boots?.evidence.position === 12 && boots.evidence.impressions === 30 * 28 && boots.urlKey === at('/boots'), found);
  const rival = runSingleCheck(dir, SITE, 'keyword-cannibalisation').findings.find(f => f.evidence.query === 'walking poles');
  t('and the competing-pages check gives the search its own impressions', rival?.evidence.impressions === 10 * 28 && rival.evidence.competingUrls === 2, rival);

  use(db => {
    const topic = contentArchitecture(db).clusters.flatMap(c => c.members).find(m => m.topic === 'trail boots');
    t('topic clusters use its demand and position', topic?.impressions === 30 * 28 && topic.position === 12 && topic.status === 'thin', topic);
    const list = clusterKeywordList(db, ['example shoes'], { maxDate: MAX }).clusters[0];
    t('so does a keyword list', list?.bestPosition === 2 && list.url && list.impressions % 40 === 0 && list.impressions <= 40 * 90, list);
    const target = targetFor(db, at('/shoes/red'), MAX), picked = selectReconTargets(db, { maxDate: MAX, limit: 20 });
    t('and content recon, for a page you name and the ones it picks', target?.position === 2 && target.impressions === 40 * 28 && !picked.some(p => p.query === 'example shoes') && picked.find(p => p.query === 'trail boots')?.priorPosition === 12, [target, picked]);
    t('no new page is suggested for a search on page one', !suggestPages(db, { minImpressions: 1 }).proposals.some(p => p.queries.includes('example shoes') || p.queries.includes('walking poles')));
  });

  const file = dbPathFor(dir, SITE), read = table => runQueryData(file, { table, groupBy: ['query'], metrics: [{ fn: 'sum', column: 'impressions' }], filters: [{ column: 'query', op: 'eq', value: 'example shoes' }] });
  t('query_data reads the table', read('gsc_query_totals').structured.groups[0].sum_impressions === 4000, read('gsc_query_totals').structured);
  t('and points to it when impressions are added up from the pages', /gsc_query_totals/.test(read('search_analytics').markdown) && !/Note:/.test(read('gsc_query_totals').markdown));

  runAudit(dir, SITE, {}); const last = () => use(db => auditHistory(db).auditDeltas.at(-1));
  const first = last(); t('the first audit with them counts nothing opened or resolved by the change', first.excluded?.checkIds.includes('striking-distance') && first.excluded.checkIds.includes('position-slipping') && /own totals/.test(first.excluded.note), first);
  runAudit(dir, SITE, {}); t('the one after compares as usual', !last().excluded, last());

  await sync(google(), { searchType: 'image', replaceHistory: true });
  t('another search type replaces them whole', use(db => db.prepare('SELECT DISTINCT search_type FROM gsc_query_totals').pluck().all()).join() === 'image');
} finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
