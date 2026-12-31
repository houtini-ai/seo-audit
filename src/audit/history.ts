/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Audit history (summary page, slice 2): the health score per run, the check set each run used,
// and the opened / resolved / carried deltas between consecutive comparable runs.
//
// One formula, two page sets. `computeHealth` is THE health-score SQL: the dashboard's headline
// tile, the value `runAudit` stores on its own row, and the backfill of past runs all call it.
// The only thing that varies is which page set the run is measured against:
//   - live:     `pages` (is_internal = 1), i.e. the crawl on screen when the run happened;
//   - snapshot: `page_snapshots` for one crawl_id, which is how a PAST run's page set is rebuilt.
// Every `pages` row is internal by construction (both crawler INSERTs write is_internal = 1), and
// `snapshotCrawl` copies `pages` verbatim, so the two sets mean the same thing.
import { readFileSync } from 'node:fs';
import type Database from 'better-sqlite3';
import { capHealth } from '../core/displayRules.js';
import { COMPARABLE } from './drift.js';

export const HEALTH_DEFINITION = 'Share of working pages with no critical or high finding (never 100 while any page has one). Working pages are those Google may index, plus any other page with such a finding: pages gone, redirected or kept out of Google on purpose are not counted as healthy.';

/** Product-convention bands (not an industry benchmark). */
export function healthBand(score: number): 'Excellent' | 'Good' | 'Fair' | 'Weak' {
  return score >= 91 ? 'Excellent' : score >= 71 ? 'Good' : score >= 31 ? 'Fair' : 'Weak';
}

export interface Health { score: number; errorPages: number; totalPages: number }

/**
 * Health for one audit run: % of the page set carrying no crit/high finding from that run.
 * `crawlId` given → the page set is that crawl's `page_snapshots`; omitted → the live `pages` table.
 * Only pages Google may index count, plus any page with such a finding: with every address counted, three
 * domains that redirect elsewhere on every URL scored 91, 97 and 99.
 * Returns null when Google may index none of them (no score is better than a fake 100).
 */
export function computeHealth(db: Database.Database, runId: string, crawlId?: string): Health | null {
  const set = crawlId
    ? { sql: `SELECT url_key, indexable FROM page_snapshots WHERE crawl_id = ?` }
    : { sql: `SELECT url_key, indexable FROM pages WHERE is_internal = 1` };
  // Only findings on a page IN the set count, so a check whose url_key is not a crawled page
  // (ghost-pages, backlinks-to-404) can't push errorPages past the total. Pages a crit/high check
  // found past the per-check findings cap are in audit_error_pages: counting stored findings alone
  // made 1,200 pages sharing one title score 58 instead of 0.
  const overflow = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_error_pages'`).get()
    ? ` UNION SELECT url_key FROM audit_error_pages WHERE run_id = @run` : '';
  const { errorPages, totalPages, indexable } = db.prepare(
    `WITH e AS (SELECT url_key FROM findings WHERE run_id = @run AND severity IN ('crit','high') AND url_key IS NOT NULL${overflow})
     SELECT COUNT(*) totalPages, COALESCE(SUM(bad), 0) errorPages, COALESCE(SUM(indexable = 1), 0) indexable FROM (
       SELECT url_key IN (SELECT url_key FROM e) bad, indexable FROM (${set.sql.replace('?', '@crawl')})
     ) WHERE bad OR indexable = 1`,
  ).get({ run: runId, ...(crawlId ? { crawl: crawlId } : {}) }) as { errorPages: number; totalPages: number; indexable: number };
  if (indexable <= 0) return null;
  // Never 100 while any page carries a crit/high finding (1 of 495 rounds to 100 otherwise):
  // capHealth is the one display rule the dashboard applies to stored scores too.
  const score = capHealth(Math.max(0, Math.min(100, Math.round((1 - errorPages / totalPages) * 100))), errorPages);
  return { score, errorPages, totalPages };
}

/**
 * The latest audit run that finished. A failed run has its findings rolled back and a running one
 * has none yet, so taking the latest STARTED run made a site read 100 / "0 critical" while a run
 * was failing or in progress. Rows from before `status` existed count when they have a finish time.
 */
export const LATEST_COMPLETED_RUN_WHERE = `((status = 'completed' OR (status IS NULL AND finished_at IS NOT NULL)) AND COALESCE(scope, '') NOT LIKE 'categories:%')`;

/**
 * A run_audit limited to some categories is a drill-down, not the property's audit: stored as the
 * latest run it made the dashboard, list_findings and the export show only those findings, with a
 * health score of 100 when the chosen categories held no crit/high check. Such a run records its
 * scope as `categories:<a,b>` (the scope column predates every migration, so readers on any database
 * can test it), and every reader of "the latest completed run" (LATEST_COMPLETED_RUN_WHERE) and the
 * run history leave it out. The run's own reply still returns its findings.
 */
export const FILTERED_SCOPE_PREFIX = 'categories:';
export const NOT_FILTERED_RUN_SQL = `COALESCE(scope, '') NOT LIKE '${FILTERED_SCOPE_PREFIX}%'`;
/** The scope a run stores: the requested one, or `categories:<sorted list>` for a category-filtered run. */
export function runScope(scope: string | undefined, categories: string[] | undefined): string {
  return categories?.length ? `${FILTERED_SCOPE_PREFIX}${[...new Set(categories)].sort().join(',')}` : scope ?? 'core';
}

/** Canonical form of a run's check set: sorted, de-duplicated ids as a JSON array. An id may carry
 *  its finding grain as `id@N` (see REGROUPED_CHECKS); two sets are the same check set when their
 *  ids match with the grains stripped. */
export function checkIdsJson(ids: string[]): string {
  return JSON.stringify([...new Set(ids)].sort());
}

// ── Finding grain (0.16.2) ─────────────────────────────────────────────────────────────────────
//
// A check whose findings are regrouped (same problems, a different set of finding keys) can't be
// diffed across the change: in 0.16.1 the three accessibility checks below went from one finding
// per page to one per shared template part plus one per page for its extras, and the per-page
// findings "disappeared" (730 counted as resolved on simracingcockpit.gg). Grain 1 = the original
// per-page findings; grain 2 = the template roll-up. A run records `id@2` in check_ids when the
// roll-up applied (the crawl carried the element samples); for a run stored before the grain was
// recorded, the grain is read from its findings (the roll-up's findings carry `evidence.scope`;
// a page crawled before 0.16.1 still gets a per-page finding, marked as such). A pair of runs
// whose grain differs for a check leaves that check out of the pair's counts, with a note.
//
// Traffic basis (1.0.7, #118). The checks below decide which pages to flag from GSC page traffic.
// Until 1.0.7 that was the query rows, which miss anonymised clicks (58-65% on two production sites), so
// pages with real traffic read as "no traffic"; from 1.0.7 it is GSC page totals. Same mechanism:
// grain 1 = query-attributed, grain 2 = page totals, recorded as `id@2` when the run read page
// totals. A run without a recorded grain is grain 1 (findings carry no marker), so the first audit
// after the upgrade doesn't count findings as "resolved" (over a hundred on one production site)
// that nothing on the site fixed.
//
// Jump links (1.2.0). Search Console repeats a page's impressions on a row per jump link shown under its
// result, and every figure used to add them up. Leaving them out changes which findings the traffic
// checks raise, so it is a new basis: grain 4 = page totals, grain 3 = query rows, both without them.
//
// Query totals (1.6.4). A search's position and impressions were added up from the rows with a page, so a
// search shown with several pages of ours counted several times, at an average place. The checks that
// judge a whole search now read Google's own totals per search: grain 4, or 3 while a database has none.
// striking-distance also went from one finding per search and page to one per search: 6, or 5 without totals.
//
// More schema rules (1.7.0). Items the validator used to skip are checked now, and two false alarms are
// gone, so the first audit after the upgrade would report as new what was there all along.
//
// Rules changed after 1.8.3: a check that raises more, or fewer, on the same site is 2 higher (RULES_CHANGED), or a
// new set of rules where it never had a grain.
const RULES_CHANGED = new Set(['ctr-below-expected', 'striking-distance', 'canonical-ignored', 'index-bloat', 'indexed-junk-url', 'traffic-to-dead-url', 'robots-blocked-with-traffic', 'lost-queries']);
const SINCE_NOW = '1.8.4';
export const REGROUPED_CHECKS: Record<string, { grain: number; since: string; area: string; basis?: 'page' | 'query' | 'search' | 'rules' }> = {
  'a11y-link-name': { grain: 2, since: '0.16.1', area: 'accessibility' },
  'a11y-button-name': { grain: 2, since: '0.16.1', area: 'accessibility' },
  'a11y-duplicate-id': { grain: 2, since: '0.16.1', area: 'accessibility' },
  ...Object.fromEntries([
    'canonical-ignored', 'ctr-below-expected', 'faceted-spider-trap', 'ghost-pages', 'high-ipr-no-traffic',
    'high-yield-cwv-fail', 'impressions-rising-clicks-flat', 'index-bloat', 'indexed-junk-url', 'noindex-with-traffic',
    'orphan-with-impressions', 'rising-pages', 'robots-blocked-with-traffic', 'stale-content', 'traffic-decay',
    'traffic-to-dead-url', 'underlinked-editorial', 'underlinked-high-demand', 'site-wide-indexing-alarm', 'ai-search-bot-blocked',
  ].map(id => [id, { grain: RULES_CHANGED.has(id) ? 6 : 4, since: id === 'ctr-below-expected' ? '1.6.0' : RULES_CHANGED.has(id) ? SINCE_NOW : '1.2.0', area: 'search-traffic', basis: 'page' as const }])),
  ...Object.fromEntries([
    'keyword-cannibalisation', 'h1-missing-top-query',
    'body-missing-top-query', 'rag-answer-gap', 'anchor-text-incoherent', 'weak-passage-answer', 'answer-not-front-loaded',
    'title-missing-top-query', 'intent-vs-pagetype-mismatch',
  ].map(id => [id, { grain: 3, since: '1.2.0', area: 'search-traffic', basis: 'query' as const }])),
  ...Object.fromEntries([
    'striking-distance', 'lost-queries', 'position-slipping', 'nonbrand-decline-masked',
  ].map(id => [id, { grain: RULES_CHANGED.has(id) ? 6 : 4, since: id === 'lost-queries' ? SINCE_NOW : '1.6.4', area: 'search-traffic', basis: 'search' as const }])),
  ...Object.fromEntries(['invalid-schema', 'missing-required-fields', 'schema-value-errors'].map(id => [id, { grain: 2, since: '1.7.0', area: 'structured data', basis: 'rules' as const }])),
  ...Object.fromEntries(['missing-title', 'image-preview-restricted', 'excessive-links'].map(id => [id, { grain: 2, since: SINCE_NOW, area: 'on-page', basis: 'rules' as const }])),
};
const LEGACY_PAGE_NOTE = 'crawled before 0.16.1%';
const GRAIN_RE = /^(.+)@(\d+)$/;

/** The ids of a stored check set, grains stripped ('a11y-link-name@2' -> 'a11y-link-name'). */
export function baseCheckIds(json: string | null): string[] | null {
  if (json == null) return null;
  try { return [...new Set((JSON.parse(json) as string[]).map(id => GRAIN_RE.exec(id)?.[1] ?? id))].sort(); } catch { return null; }
}

/** The grain a run's findings for a regrouped check were stored at: the check's roll-up grain when
 *  any finding is a roll-up one, 1 when all are per-page, null when the run has none (nothing to
 *  mis-compare). */
export function findingsGrain(db: Database.Database, runId: string, checkId: string): number | null {
  const r = db.prepare(
    `SELECT COUNT(*) n,
            SUM(CASE WHEN json_extract(evidence, '$.scope') IS NOT NULL
                      AND COALESCE(json_extract(evidence, '$.note'), '') NOT LIKE ? THEN 1 ELSE 0 END) rolled
     FROM findings WHERE run_id = ? AND check_id = ?`,
  ).get(LEGACY_PAGE_NOTE, runId, checkId) as { n: number; rolled: number | null };
  if (!r.n) return null;
  return r.rolled ? REGROUPED_CHECKS[checkId]?.grain ?? 2 : 1;
}

/** check_ids for a finished run: the check ids, with `@N` on a regrouped check stored at grain N > 1. */
export function checkIdsWithGrain(db: Database.Database, runId: string, ids: string[], opts: { pageTotals?: boolean; queryTotals?: boolean } = {}): string {
  return checkIdsJson(ids.map(id => {
    if (!REGROUPED_CHECKS[id]) return id;
    const basis = REGROUPED_CHECKS[id].basis;
    if (basis === 'rules') return `${id}@${REGROUPED_CHECKS[id].grain}`;
    const totals = (basis === 'page' && opts.pageTotals) || (basis === 'search' && opts.queryTotals);
    // +2 for a check that also changed what it raises: the usual click rate from the site's own results
    // (1.6.0), one striking-distance finding per search (1.6.4), and the rest of RULES_CHANGED.
    if (basis) return `${id}@${(totals ? 4 : 3) + (RULES_CHANGED.has(id) ? 2 : 0)}`;
    const g = findingsGrain(db, runId, id);
    return g && g > 1 ? `${id}@${g}` : id;
  }));
}

/** A regrouped check's grain in a run: recorded (`id@N`) or read from the run's findings. */
function grainIn(db: Database.Database, runId: string, checkIds: string | null, checkId: string): number | null {
  let ids: string[] = [];
  try { ids = checkIds ? JSON.parse(checkIds) as string[] : []; } catch { ids = []; }
  const recorded = ids.map(id => GRAIN_RE.exec(id)).find(m => m && m[1] === checkId);
  if (recorded) return Number(recorded[2]);
  if (REGROUPED_CHECKS[checkId]?.basis) return 1; // traffic basis or an earlier set of rules: unrecorded = the first
  return findingsGrain(db, runId, checkId);
}

/** The checks of a comparable pair whose finding grain changed between the two runs. */
export function regroupedBetween(db: Database.Database, prev: { run_id: string; check_ids: string | null }, cur: { run_id: string; check_ids: string | null }): string[] {
  const out: string[] = [];
  for (const id of Object.keys(REGROUPED_CHECKS)) {
    const a = grainIn(db, prev.run_id, prev.check_ids, id), b = grainIn(db, cur.run_id, cur.check_ids, id);
    if (a != null && b != null && a !== b) out.push(id);
  }
  return out.sort();
}

/** The note shown wherever a pair's counts leave regrouped checks out. */
export function regroupedNote(checkIds: string[]): string {
  if (checkIds.length && checkIds.every(id => REGROUPED_CHECKS[id]?.area === 'search-traffic')) {
    return 'search-traffic findings re-measured: rules corrected (1.8.4), searches by Google\'s own totals (1.6.4), jump links no longer counted as impressions (1.2.0), or page totals adopted (1.0.7); not counted';
  }
  const since = [...new Set(checkIds.map(id => REGROUPED_CHECKS[id]?.since).filter(Boolean))].join(', ');
  const areas = [...new Set(checkIds.map(id => REGROUPED_CHECKS[id]?.area).filter(Boolean))];
  return `${areas.length === 1 ? areas[0] : 'some'} findings regrouped in ${since || 'a newer version'}; not counted`;
}

let cachedVersion: string | null | undefined;
/** package.json version (dist/audit/history.js → ../../package.json); null if unreadable. */
export function serverVersion(): string | null {
  if (cachedVersion !== undefined) return cachedVersion;
  try {
    cachedVersion = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version?: string }).version ?? null;
  } catch { cachedVersion = null; }
  return cachedVersion;
}

// A run counts as finished-and-good when it says so, or is a pre-status legacy row with a finish.
const COMPLETED_SQL = `(status = 'completed' OR (status IS NULL AND finished_at IS NOT NULL))`;

/**
 * Backfill health for past completed runs, honestly. Lazy and idempotent: each run is visited once,
 * because the attempt always writes `health_basis` (a 'none:<reason>' when no score can be rebuilt).
 * Cheap once done: the probe is one query over the small audit_runs table.
 *
 * Old runs never recorded their crawl, so it is inferred, and only when unambiguous:
 *   candidate = the latest COMPLETED crawl that finished at or before the run started;
 *   ambiguous = any other crawl (any status) started between the candidate's start and the run's
 *               start, because it could have written `pages` before the run read it.
 * (A crawl that started BEFORE the candidate can't be on screen: the candidate wipes `pages` on its
 * first write.) The score is then rebuilt from that crawl's `page_snapshots`; with no snapshot, NULL.
 * Scores from before `audit-2` counted every address, so they are worked out again too: one line on the
 * chart, one definition. Never estimated. `check_ids` stays NULL for past runs: the check set wasn't recorded.
 */
export function backfillAuditHealth(db: Database.Database): { visited: number; scored: number } {
  const runs = db.prepare(
    `SELECT run_id, crawl_id, started_at, finding_count n FROM audit_runs WHERE (health_basis IS NULL OR health_basis = 'audit' OR health_basis LIKE 'snapshot:%') AND ${COMPLETED_SQL}`,
  ).all() as { run_id: string; crawl_id: string | null; started_at: string | null; n: number | null }[];
  if (!runs.length) return { visited: 0, scored: 0 };
  const crawls = db.prepare(
    `SELECT crawl_id, status, julianday(started_at) s, julianday(finished_at) f FROM crawl_metadata`,
  ).all() as { crawl_id: string; status: string | null; s: number | null; f: number | null }[];
  const hasSnap = db.prepare(`SELECT 1 FROM page_snapshots WHERE crawl_id = ? LIMIT 1`);
  const jd = db.prepare(`SELECT julianday(?) j`), hasFindings = db.prepare(`SELECT 1 FROM findings WHERE run_id = ? LIMIT 1`);
  const write = db.prepare(
    `UPDATE audit_runs SET health_score=?, health_error_pages=?, health_total_pages=?, health_basis=? WHERE run_id=?`,
  );
  let scored = 0;
  db.transaction(() => {
    for (const r of runs) {
      let crawlId = r.crawl_id;
      if (!crawlId) {
        const rs = r.started_at ? (jd.get(r.started_at) as { j: number | null }).j : null;
        const cand = rs == null ? undefined : crawls
          .filter(c => c.status === 'completed' && c.f != null && c.s != null && c.f <= rs)
          .sort((a, b) => b.f! - a.f!)[0];
        if (rs == null || !cand) { write.run(null, null, null, 'none:no-crawl-before-run', r.run_id); continue; }
        const rival = crawls.some(c => c.crawl_id !== cand.crawl_id && c.s != null && c.s >= cand.s! && c.s <= rs);
        if (rival) { write.run(null, null, null, 'none:ambiguous-crawl', r.run_id); continue; }
        crawlId = cand.crawl_id;
      }
      if (!hasSnap.get(crawlId)) { write.run(null, null, null, 'none:no-snapshot', r.run_id); continue; }
      // Findings of old runs can be pruned: with none left to count, the score would come out as 100.
      if (r.n && !hasFindings.get(r.run_id)) { write.run(null, null, null, 'none:findings-pruned', r.run_id); continue; }
      const h = computeHealth(db, r.run_id, crawlId);
      write.run(h?.score ?? null, h?.errorPages ?? null, h?.totalPages ?? null, h ? `snapshot-2:${crawlId}` : 'none:no-pages', r.run_id);
      if (h) scored++;
    }
  })();
  return { visited: runs.length, scored };
}

export interface HealthPoint {
  runId: string; at: string | null; score: number | null; errorPages: number | null; totalPages: number | null;
  /** 'audit-2' = written by runAudit; 'snapshot-2:<crawlId>' = rebuilt from snapshots; 'none:<reason>' = not computable. */
  basis: string | null;
}
export type DeltaSkip = 'different-scope' | 'crawl-size-changed' | 'check-set-changed' | 'check-set-unknown' | `run-${string}`;
export interface AuditDelta {
  runId: string; at: string | null; prevRunId: string | null;
  opened: number | null; resolved: number | null; carried: number | null;
  skipped?: DeltaSkip;
  /** Checks left out of this pair's counts because their finding grain changed (REGROUPED_CHECKS), only
   *  part of what they found is kept, or their data was collected for one of the two audits only, with the plain-words note the UI shows. */
  excluded?: { checkIds: string[]; note: string };
}
export interface AuditHistory {
  healthHistory: HealthPoint[];
  auditDeltas: AuditDelta[];
  /** Set when the run list was bounded — never cap silently. */
  truncated?: { shownRuns: number; totalRuns: number };
}

const MAX_RUNS = 60;

/**
 * The delta key of a finding within its check. Its page, unless something steadier names it: a finding about one
 * file, search or shared template part is listed under whichever page has most clicks that month, so keyed by page
 * the same unmended image read as one resolved and one new. A site-level finding with nothing to name it is 'site'.
 */
const KEY_PARTS = (...names: string[]): string => names.map(n => `COALESCE(json_extract(evidence, '$.${n}'), '')`).join(' || char(31) || ');
export const FINDING_KEY_SQL = `CASE WHEN NOT json_valid(evidence) THEN COALESCE(url_key, 'site')
    WHEN COALESCE(json_extract(evidence, '$.asset'), json_extract(evidence, '$.image')) IS NOT NULL THEN 'file' || char(31) || ${KEY_PARTS('asset', 'image')}
    WHEN json_extract(evidence, '$.scope') = 'template' AND json_extract(evidence, '$.elements') IS NOT NULL THEN 'template' || char(31) || ${KEY_PARTS('elements')}
    WHEN json_extract(evidence, '$.syncHeadScripts') IS NOT NULL THEN 'head' || char(31) || ${KEY_PARTS('syncHeadScripts', 'blockingStylesheets')}
    WHEN json_extract(evidence, '$.query') IS NOT NULL OR url_key IS NULL THEN 'site' || char(31) || ${KEY_PARTS('query', 'page', 'sitemap', 'host', 'element', 'kind', 'metric', 'target', 'formFactor')}
    ELSE url_key END`;

/** What is noted of a run beside its findings: the checks it kept only part of, and those it had no data for (null = not noted then). */
interface RunNotes { run_id: string; crawl_id: string | null; health_total_pages: number | null; capped: string | null; not_collected: string | null }
const parsed = <T>(j: string | null): T | null => { try { return j ? JSON.parse(j) as T : null; } catch { return null; } };
const OLD_CAP = 500; // a run from before `capped` was noted: this many of one check means there were more
/** Checks of a run that found more than it kept. */
export function cappedChecks(db: Database.Database, r: { run_id: string; capped: string | null }): Set<string> {
  return new Set([...Object.keys(parsed<Record<string, number>>(r.capped) ?? {}),
    ...(db.prepare(`SELECT check_id id FROM findings WHERE run_id = ? GROUP BY check_id HAVING COUNT(*) >= ${OLD_CAP}`).all(r.run_id) as { id: string }[]).map(x => x.id)]);
}
/**
 * Checks of a pair whose counts can't be told apart from what was kept or collected. With 600 found and 500 kept,
 * mending 100 brings 100 old ones into view as "new"; and a check that had data last time and none now finds nothing,
 * which is not the same as mended. Only checks that found something in either run are worth naming.
 */
function partlySeen(db: Database.Database, prev: RunNotes, cur: RunNotes): { capped: string[]; uncollected: string[] } {
  const found = new Set((db.prepare('SELECT DISTINCT check_id id FROM findings WHERE run_id IN (?, ?)').all(prev.run_id, cur.run_id) as { id: string }[]).map(x => x.id));
  const was = parsed<string[]>(prev.not_collected), now = parsed<string[]>(cur.not_collected), pick = (ids: Iterable<string>): string[] => [...new Set(ids)].filter(id => found.has(id)).sort();
  return {
    capped: pick([...cappedChecks(db, prev), ...cappedChecks(db, cur)]),
    uncollected: pick([...(now ?? []).filter(id => !was?.includes(id)), ...(now ? (was ?? []).filter(id => !now.includes(id)) : [])]),
  };
}
/** The two runs read crawls of very different size: every page only one of them reached would read as opened or resolved. */
function crawlSizeChanged(db: Database.Database, prev: RunNotes, cur: RunNotes): boolean {
  if (prev.crawl_id && prev.crawl_id === cur.crawl_id) return false;
  const size = (r: RunNotes): number | null => (r.crawl_id && (db.prepare('SELECT COUNT(*) n FROM page_snapshots WHERE crawl_id = ?').get(r.crawl_id) as { n: number }).n) || null;
  const a = size(prev), b = size(cur), [x, y] = a && b ? [a, b] : [prev.health_total_pages, cur.health_total_pages];
  return !!x && !!y && Math.min(x, y) < COMPARABLE * Math.max(x, y);
}

/**
 * Health per completed run + deltas between consecutive COMPLETED runs, oldest first.
 * Delta key = check_id + FINDING_KEY_SQL. Opened = in run N, not N-1; resolved = in N-1,
 * not N; carried = in both. A pair is compared only with the same scope AND the same recorded check
 * set (grains stripped); otherwise it carries a `skipped` reason and null counts. A check whose
 * finding grain changed between the two runs (REGROUPED_CHECKS) is left out of the counts and
 * listed in `excluded`. Failed / interrupted / running runs
 * get their own skipped entry and are stepped over (the next completed run compares to the last
 * completed one).
 */
export function auditHistory(db: Database.Database): AuditHistory {
  // Category-filtered runs (runScope) are not the property's audit: no health point, no delta.
  const totalRuns = (db.prepare(`SELECT COUNT(*) n FROM audit_runs WHERE ${NOT_FILTERED_RUN_SQL}`).get() as { n: number }).n;
  const rows = (db.prepare(
    `SELECT run_id, scope, status, started_at, finished_at, check_ids, health_score, health_error_pages, health_total_pages, health_basis, crawl_id, capped, not_collected,
            ${COMPLETED_SQL} done
     FROM audit_runs WHERE ${NOT_FILTERED_RUN_SQL} ORDER BY started_at DESC, rowid DESC LIMIT ${MAX_RUNS}`,
  ).all() as {
    run_id: string; scope: string | null; status: string | null; started_at: string | null; finished_at: string | null; check_ids: string | null;
    health_score: number | null; health_error_pages: number | null; health_total_pages: number | null; health_basis: string | null; crawl_id: string | null; capped: string | null; not_collected: string | null; done: number;
  }[]).reverse();

  const healthHistory: HealthPoint[] = rows.filter(r => r.done).map(r => ({
    runId: r.run_id, at: r.finished_at, score: r.health_score, errorPages: r.health_error_pages,
    totalPages: r.health_total_pages, basis: r.health_basis,
  }));

  // Check ids are registry ids (letters, digits, hyphens), never user input; quoted all the same.
  const keysOf = (skip: string[]): string => `SELECT DISTINCT check_id, ${FINDING_KEY_SQL} FROM findings WHERE run_id = ?` +
    (skip.length ? ` AND check_id NOT IN (${skip.map(id => `'${id.replace(/'/g, "''")}'`).join(', ')})` : '');
  const countOf = (sql: string, a: string, b: string): number => (db.prepare(`SELECT COUNT(*) n FROM (${sql})`).get(a, b) as { n: number }).n;
  const sameSet = (a: string | null, b: string | null): boolean => JSON.stringify(baseCheckIds(a)) === JSON.stringify(baseCheckIds(b));
  const auditDeltas: AuditDelta[] = [];
  let prev: (typeof rows)[number] | null = null;
  for (const r of rows) {
    if (!r.done) {
      // Not completed: failed / running / interrupted (a legacy row with no status and no finish).
      const state = r.status ?? 'interrupted';
      auditDeltas.push({ runId: r.run_id, at: r.finished_at ?? r.started_at, prevRunId: prev?.run_id ?? null, opened: null, resolved: null, carried: null, skipped: `run-${state}` });
      continue;
    }
    if (prev) {
      const base = { runId: r.run_id, at: r.finished_at, prevRunId: prev.run_id };
      const skip: DeltaSkip | null = (prev.scope ?? '') !== (r.scope ?? '') ? 'different-scope'
        : prev.check_ids == null || r.check_ids == null ? 'check-set-unknown'
        : !sameSet(prev.check_ids, r.check_ids) ? 'check-set-changed'
        : crawlSizeChanged(db, prev, r) ? 'crawl-size-changed'
        : null;
      if (skip) auditDeltas.push({ ...base, opened: null, resolved: null, carried: null, skipped: skip });
      else {
        // A check regrouped between the two runs isn't comparable: its old findings didn't resolve,
        // they were re-keyed. Leave it out of all three counts and say so.
        const regrouped = regroupedBetween(db, prev, r);
        const part = partlySeen(db, prev, r), left = [...new Set([...regrouped, ...part.capped, ...part.uncollected])].sort();
        const seen = new Set(regrouped), capped = part.capped.filter(id => !seen.has(id) && !!seen.add(id)), uncollected = part.uncollected.filter(id => !seen.has(id));
        const say = (n: number, why: string): string => `${n} ${n === 1 ? 'check' : 'checks'} not counted: ${why}`;
        const note = [regrouped.length ? regroupedNote(regrouped) : '', capped.length ? say(capped.length, 'only part of what they found is kept') : '', uncollected.length ? say(uncollected.length, 'their data was collected for only one of the two audits') : ''].filter(Boolean).join('; ');
        const keys = keysOf(left);
        auditDeltas.push({
          ...base,
          opened: countOf(`${keys} EXCEPT ${keys}`, r.run_id, prev.run_id),
          resolved: countOf(`${keys} EXCEPT ${keys}`, prev.run_id, r.run_id),
          carried: countOf(`${keys} INTERSECT ${keys}`, r.run_id, prev.run_id),
          ...(left.length ? { excluded: { checkIds: left, note } } : {}),
        });
      }
    }
    prev = r;
  }
  return totalRuns > rows.length
    ? { healthHistory, auditDeltas, truncated: { shownRuns: rows.length, totalRuns } }
    : { healthHistory, auditDeltas };
}
