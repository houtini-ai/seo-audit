/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Everything held for ONE property as a workbook with a tab per table, or a zip of the same tables as
 * CSV files. Free: it only reads what is stored. The first tab lists every other one with where it
 * came from, the dates it covers and its row count, so a file opened in six months still explains itself.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { priorHeld } from './summaryData.js';
import { Worker } from 'node:worker_threads';
import type Database from 'better-sqlite3';
import { AuditDatabase } from './AuditDatabase.js';
import { dbPathFor } from './paths.js';
import { targetForProperty } from './portfolioTarget.js';
import { ALL_PAGE_COLUMNS, EXPLORER_GROUPS, explorerOverview, explorerStream } from './crawlExplorer.js';
import { gscFreshness } from './gscFreshness.js';
import { GSC_COUNTRY_ROWS, GSC_DEVICE_ROWS, GSC_ROWS } from './gscRows.js';
import { PAGE_ROWS, pageRowsFor } from './gscPageTotals.js';
import { MAX_ROWS, writeCsvZip, writeWorkbook, type Cell, type Sheet, type SheetColumn } from './workbook.js';
import { CHECKS } from '../audit/checks.js';
import { LATEST_COMPLETED_RUN_WHERE } from '../audit/history.js';
import { WORKSTREAMS, workstreamOf } from '../audit/workstreams.js';

export type ExportFormat = 'xlsx' | 'csv';
export interface DataExport { domain: string; file: string; counts: Record<string, number> }

/** A table to export and what the contents page says about it. */
interface Table { sheet: Sheet; about: string; dates: string }
interface QueryTable { name: string; about: string; dates?: string; sql: string; args?: unknown[]; /** The SQLite table that must exist and hold a row, or the tab is left out. */ needs?: string }

const KIND: Record<string, SheetColumn['kind']> = { n: 'num', d: 'date', u: 'url' };
/** Column headings live in the SQL as aliases: "Clicks|n" is a number headed Clicks (d = date, u = URL). */
const column = (alias: string): SheetColumn => { const [label, k] = alias.split('|'); return { label, kind: k ? KIND[k] : 'text' }; };

const rate = (c: string, i: string): string => `ROUND(100.0 * ${c} / NULLIF(${i}, 0), 2)`;

/** The Search Console tables: the chosen period beside the same number of days before it. */
function gscTables(db: Database.Database, days: number): QueryTable[] {
  const to = gscFreshness(db).effectiveMax;
  if (!to) return [];
  const back = (end: string, n: number): string => new Date(Date.parse(end) - n * 86_400_000).toISOString().slice(0, 10);
  const from = back(to, days - 1);
  const first = (t: string): string | null => (db.prepare(`SELECT MIN(date) d FROM ${t}`).get() as { d: string | null }).d;
  const dates = `${from} to ${to}`;
  const daysHeld = (table: string, end: string): number => {
    const any = db.prepare(`SELECT 1 FROM ${table} WHERE date = ? LIMIT 1`);
    return Array.from({ length: days }, (_, i) => any.get(back(end, i))).filter(Boolean).length;
  };
  const compared = (table: string): { cols: string; lo: string; from: string; to: string; pTo: string; dates: string } => {
    const start = first(table);
    // Country and device rows have their own sync and can end earlier: both periods end where they do.
    const last = (db.prepare(`SELECT MAX(date) d FROM ${table}`).get() as { d: string | null }).d;
    const end = last && last < to ? last : to;
    const from = back(end, days - 1), pFrom = back(end, 2 * days - 1), pTo = back(end, days), dates = `${from} to ${end}`;
    const cur = 'date >= @from', prev = 'date <= @pTo';
    const now = `SUM(CASE WHEN ${cur} THEN clicks ELSE 0 END) "Clicks|n", SUM(CASE WHEN ${cur} THEN impressions ELSE 0 END) "Impressions|n",
      ${rate(`SUM(CASE WHEN ${cur} THEN clicks END)`, `SUM(CASE WHEN ${cur} THEN impressions END)`)} "CTR %|n",
      ROUND(SUM(CASE WHEN ${cur} THEN position * impressions END) / NULLIF(SUM(CASE WHEN ${cur} THEN impressions END), 0), 1) "Average position|n"`;
    // Without the whole earlier period the comparison would be against part of it: leave it out.
    if (!priorHeld(start, pFrom, daysHeld(table, end), daysHeld(table, pTo))) return { cols: now, lo: from, from, to: end, pTo, dates: `${dates}. No earlier period: ${!start || start > pFrom ? `the data starts ${start}` : 'too many of its days are missing'}.` };
    return { cols: `${now}, SUM(CASE WHEN ${prev} THEN clicks ELSE 0 END) "Clicks, period before|n", SUM(CASE WHEN ${prev} THEN impressions ELSE 0 END) "Impressions, period before|n",
      ROUND(SUM(CASE WHEN ${prev} THEN position * impressions END) / NULLIF(SUM(CASE WHEN ${prev} THEN impressions END), 0), 1) "Average position, period before|n"`, lo: pFrom, from, to: end, pTo, dates: `${dates}, against ${pFrom} to ${pTo}` };
  };
  const by = (name: string, about: string, table: string, key: string, group: string, needs?: string): QueryTable => {
    const c = compared(table);
    return { name, about, dates: c.dates, needs, args: [{ from: c.from, to: c.to, pTo: c.pTo, lo: c.lo }],
      sql: `SELECT ${key}, ${c.cols} FROM ${table} WHERE date BETWEEN @lo AND @to GROUP BY ${group} ORDER BY "Clicks|n" DESC, "Impressions|n" DESC` };
  };
  const pages = pageRowsFor(db, to, days).table;
  const hidden = 'Google hides rare searches, so these add up to less than the page totals.';
  const span = first(pages);
  return [
    { name: 'Google by date', about: `Every day held, all pages. ${pages === PAGE_ROWS ? 'Complete totals.' : hidden}`, dates: `${span} to ${to}`, args: [{ to }],
      sql: `SELECT date "Date|d", SUM(clicks) "Clicks|n", SUM(impressions) "Impressions|n", ${rate('SUM(clicks)', 'SUM(impressions)')} "CTR %|n", ROUND(SUM(position * impressions) / NULLIF(SUM(impressions), 0), 1) "Average position|n" FROM ${pages} WHERE date <= @to GROUP BY date ORDER BY date DESC` },
    by('Google queries', `What people searched. ${hidden}`, GSC_ROWS, 'query "Query"', 'query'),
    by('Google pages', 'Clicks and impressions per page, hidden searches included.', pages, 'MIN(page) "Page|u"', 'page_key'),
    by('Google queries by page', `Which page showed for which search. ${hidden}`, GSC_ROWS, 'query "Query", MIN(page) "Page|u"', 'query, page_key'),
    by('Google countries', `By country (three-letter code). ${hidden}`, GSC_COUNTRY_ROWS, 'UPPER(country) "Country"', 'country', GSC_COUNTRY_ROWS),
    by('Google devices', `By device. ${hidden}`, GSC_DEVICE_ROWS, 'device "Device"', 'device', GSC_DEVICE_ROWS),
    { name: 'Google AI, Lens, Discover', about: 'Pages shown in Google\'s AI features, Lens and Discover. These are separate from the web figures: do not add them together.', dates, needs: 'gsc_surface_totals', args: [{ from, to }],
      sql: `SELECT CASE surface WHEN 'ai_web' THEN 'AI Overviews and AI Mode' WHEN 'ai_visual' THEN 'AI results in Lens' WHEN 'ai_discover' THEN 'AI results in Discover' WHEN 'visual' THEN 'Lens' WHEN 'discover' THEN 'Discover' ELSE surface END "Where", MIN(page) "Page|u", SUM(clicks) "Clicks|n", SUM(impressions) "Impressions|n" FROM gsc_surface_totals WHERE date BETWEEN @from AND @to GROUP BY surface, page_key ORDER BY surface, 4 DESC` },
  ];
}

/** Everything else that is one stored table each. */
const STORED: QueryTable[] = [
  { name: 'Google index status', about: 'What Google says about each inspected page.', needs: 'url_inspection',
    sql: `SELECT url "Page|u", coverage_state "Status", last_crawl_time "Last crawled by Google|d", google_canonical "Google's canonical|u", user_canonical "Your canonical|u", crawled_as "Crawled as", page_fetch_state "Fetch", robots_txt_state "robots.txt", inspected_at "Inspected|d" FROM url_inspection ORDER BY url` },
  { name: 'Field speed', about: 'What real Chrome visitors experienced (p75: three in four visits were at least this good).', needs: 'crux_metrics',
    sql: `SELECT target "Site or page|u", form_factor "Device", metric "Metric", period_last "28 days ending|d", p75 "p75|n", ROUND(good * 100, 1) "Good %|n", ROUND(ni * 100, 1) "Needs improvement %|n", ROUND(poor * 100, 1) "Poor %|n" FROM crux_metrics ORDER BY target, form_factor, metric, period_last DESC` },
  { name: 'External links', about: 'Links from this site to other sites, and whether they still work.', needs: 'external_link_status',
    sql: `WITH l AS MATERIALIZED (SELECT target_url, COUNT(*) n, MIN(source_key) example FROM links WHERE is_internal = 0 GROUP BY target_url)
      SELECT e.url "Link|u", e.status "Status|n", e.final_url "Ends at|u", e.verdict "Verdict", l.n "Links to it|n", l.example "Example page|u", e.checked_at "Checked|d" FROM external_link_status e LEFT JOIN l ON l.target_url = e.url ORDER BY COALESCE(e.status, 999) DESC, e.url` },
  { name: 'Referring domains', about: 'Sites linking here, from the latest backlink pull. Rank is DataForSEO\'s 0-1000 domain rank.', needs: 'referring_domains',
    sql: `SELECT domain "Domain", rank "Rank|n", backlinks "Links|n", referring_pages "Pages linking|n", nofollow_pages "Pages with nofollow|n", spam_score "Spam score|n", first_seen "First seen|d", lost_date "Lost|d" FROM referring_domains WHERE snapshot_at = (SELECT MAX(snapshot_at) FROM referring_domains) ORDER BY rank DESC` },
  { name: 'Backlinks by page', about: 'Which pages here other sites link to.', needs: 'page_backlinks',
    sql: `SELECT url "Page|u", backlinks "Links|n", referring_domains "Domains|n", dofollow "Followed links|n", status_code "Page status|n", trust_flow "Trust Flow|n", fetched_at "Pulled|d" FROM page_backlinks ORDER BY referring_domains DESC, backlinks DESC` },
  { name: 'Backlink anchors', about: 'The words other sites link with, from the latest pull.', needs: 'backlink_anchors',
    sql: `SELECT anchor "Anchor text", kind "Kind", backlinks "Links|n", referring_domains "Domains|n", first_seen "First seen|d", lost_date "Lost|d" FROM backlink_anchors WHERE snapshot_at = (SELECT MAX(snapshot_at) FROM backlink_anchors) ORDER BY referring_domains DESC` },
  { name: 'Backlinks by month', about: 'Referring domains gained and lost each month.', needs: 'backlink_history',
    sql: `SELECT date "Month|d", backlinks "Links|n", referring_domains "Domains|n", new_referring_domains "Domains gained|n", lost_referring_domains "Domains lost|n" FROM backlink_history ORDER BY date DESC` },
  { name: 'Link prospects', about: 'Sites that link to competitors but not here.', needs: 'link_prospects',
    sql: `SELECT domain "Domain", intersections "Competitors it links to|n", (SELECT group_concat(value, ', ') FROM json_each(linked_targets)) "Which", domain_trust "Rank|n", trust_flow "Trust Flow|n", spam_score "Spam score|n", CASE dofollow WHEN 1 THEN 'yes' ELSE 'no' END "Followed", contact_email "Contact" FROM link_prospects ORDER BY dofollow DESC, COALESCE(trust_flow, 0) DESC, domain_trust DESC` },
  { name: 'Rankings by month', about: 'DataForSEO\'s estimate of how many keywords rank where.', needs: 'rank_history',
    sql: `SELECT period "Month|d", pos_1_3 "Positions 1-3|n", pos_4_10 "Positions 4-10|n", pos_11_20 "Positions 11-20|n", pos_21_100 "Positions 21-100|n", keyword_count "Keywords|n", ROUND(etv) "Estimated monthly visits|n" FROM rank_history ORDER BY period DESC` },
  { name: 'Content to-dos', about: 'Saved content recommendations and their status.', needs: 'recon_todo',
    sql: `SELECT url_key "Page|u", query "Query", action "Action", rationale "Why", status "Status", ROUND(priority) "Priority|n", created_at "Added|d" FROM recon_todo ORDER BY priority DESC` },
];

const holds = (db: Database.Database, t: string): boolean => { try { return !!db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get(); } catch { return false; } };

function queryTable(db: Database.Database, t: QueryTable): Table | null {
  if (t.needs && !holds(db, t.needs)) return null;
  const st = db.prepare(t.sql).raw();
  return { about: t.about, dates: t.dates ?? '', sheet: { name: t.name, columns: st.columns().map(c => column(c.name)), rows: lazy(() => st.iterate(...(t.args ?? [])) as Iterable<Cell[]>) } };
}
/** Runs the query when its sheet is written, not when the list is built. */
const lazy = (make: () => Iterable<Cell[]>): Iterable<Cell[]> => ({ [Symbol.iterator]: () => make()[Symbol.iterator]() });

const SEVERITY: Record<string, string> = { crit: 'Critical', high: 'High', med: 'Medium', low: 'Low' };
const TONE = { issue: 'Fix', warn: 'Check', info: 'For information' };

function crawlTables(db: Database.Database): Table[] {
  const o = explorerOverview(db);
  if (!o.pages) return [];
  const dates = `Crawled ${(o.crawledAt ?? '').slice(0, 10)}${o.clicksTo ? `. Clicks are the 28 days to ${o.clicksTo}` : ''}`;
  const table = (name: string, id: string, about: string, cols?: string[]): Table | null => {
    if (!o.groups.find(g => g.id === id.split('.')[0])?.views.find(v => v.id === id)?.count) return null;
    return { about, dates, sheet: { name, ...explorerStream(db, id, cols) } };
  };
  const summary: Table = { about: 'What the crawl found, as counts. The same numbers as the dashboard\'s Crawl tab.', dates, sheet: {
    name: 'Crawl summary', columns: [{ label: 'Group' }, { label: 'What', width: 44 }, { label: 'Kind' }, { label: 'URLs', kind: 'num' }],
    rows: o.groups.flatMap(g => g.views.filter(v => v.count != null).map(v => [g.label, v.label, TONE[v.tone], v.count])),
  } };
  return [summary,
    table('Crawled pages', 'pages.all', 'Every URL the crawl reached with every field recorded.', ALL_PAGE_COLUMNS),
    table('Images', 'images.all', EXPLORER_GROUPS.find(g => g.id === 'images')!.about),
    table('Redirects', 'redirects.all', 'Every address that redirects, and where it ends.'),
    table('Internal links', 'links.all', 'Every link from one page of this site to another. A page\'s links to itself are left out.'),
    table('Sitemap URLs', 'sitemaps.all', 'Every address in the XML sitemap.'),
  ].filter((t): t is Table => t != null);
}

/** Evidence as readable text: "titleLength: 71; titlePx: 640". */
const evidenceText = (json: string): string => {
  try { return Object.entries(JSON.parse(json) as Record<string, unknown>).map(([k, v]) => `${k}: ${v != null && typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join('; '); } catch { return json; }
};

const fixText = (json: string): string => { try { return (JSON.parse(json) as { text?: string }).text ?? json; } catch { return json; } };

function issueTables(db: Database.Database): Table[] {
  const run = db.prepare(`SELECT run_id, started_at FROM audit_runs WHERE ${LATEST_COMPLETED_RUN_WHERE} ORDER BY started_at DESC, rowid DESC LIMIT 1`).get() as { run_id: string; started_at: string } | undefined;
  if (!run) return [];
  const checks = new Map(CHECKS.map(c => [c.id, c]));
  const job = (id: string, category: string): string => WORKSTREAMS.find(w => w.id === workstreamOf(id, category))?.label ?? '';
  const dates = `Audited ${run.started_at.slice(0, 10)}`;
  const n = (label: string): SheetColumn => ({ label, kind: 'num' });
  // Ranked by the ten best findings, as on the dashboard (byCheck.best in dashboardData.ts).
  const groups = db.prepare(`SELECT check_id id, category, severity, COUNT(*) n, COUNT(DISTINCT url_key) urls, SUM(CASE WHEN r <= 10 THEN priority END) p, MIN(recommendation) fix
    FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY check_id ORDER BY priority DESC) r FROM findings WHERE run_id = ?) GROUP BY check_id ORDER BY p DESC`).all(run.run_id) as { id: string; category: string; severity: string; n: number; urls: number; p: number; fix: string }[];
  return [
    { about: 'One row per issue, most valuable first. Start here.', dates, sheet: { name: 'Issues', columns: [{ label: 'Issue', width: 48 }, { label: 'Part of' }, { label: 'Severity', width: 12 }, n('Findings'), n('URLs'), { label: 'How to fix it', width: 100 }],
      rows: groups.map(g => [checks.get(g.id)?.title ?? g.id, job(g.id, g.category), SEVERITY[g.severity] ?? g.severity, g.n, g.urls, fixText(g.fix)]) } },
    { about: 'Every finding with its evidence, most valuable first.', dates, sheet: { name: 'Findings', columns: [{ label: 'Issue', width: 48 }, { label: 'Severity', width: 12 }, { label: 'URL', kind: 'url' }, { label: 'Evidence', width: 80 }, { label: 'Part of' }],
      rows: lazy(function* () {
        for (const f of db.prepare(`SELECT check_id id, category, severity, url_key, evidence FROM findings WHERE run_id = ? ORDER BY priority DESC`).iterate(run.run_id) as Iterable<{ id: string; category: string; severity: string; url_key: string | null; evidence: string }>) {
          yield [checks.get(f.id)?.title ?? f.id, SEVERITY[f.severity] ?? f.severity, f.url_key, evidenceText(f.evidence), job(f.id, f.category)];
        }
      }) } },
  ];
}

/** Write the export into `outDir` now, on this thread. Null when nothing is held for the property. */
export function writeDataExport(dataDir: string, siteUrl: string, format: ExportFormat, days: number, outDir: string): DataExport | null {
  const dbFile = dbPathFor(dataDir, siteUrl);
  if (!existsSync(dbFile)) return null; // opening it would create it
  const db = new AuditDatabase(dbFile);
  try {
    const query = (t: QueryTable): Table | null => queryTable(db.db, t);
    const tables = [...issueTables(db.db), ...gscTables(db.db, days).map(query), ...crawlTables(db.db), ...STORED.map(query)].filter((t): t is Table => t != null);
    if (!tables.length) return null;
    const domain = targetForProperty(siteUrl);
    const contents: Sheet = { name: 'Read me', columns: [{ label: 'Tab', width: 28 }, { label: 'Rows', kind: 'num' }, { label: 'What it is', width: 90 }, { label: 'Dates', width: 60 }],
      rows: counts => [
        ...tables.map(t => [t.sheet.name, counts[t.sheet.name], `${t.about}${format === 'xlsx' && counts[t.sheet.name] >= MAX_ROWS - 1 ? ' CUT SHORT at Excel\'s row limit: the CSV export has every row.' : ''}`, t.dates]),
        [], [`All data held for ${domain} (${siteUrl}), exported ${new Date().toISOString().slice(0, 10)}. A tab with nothing in it yet is left out.`],
      ] };
    const file = path.join(outDir, `data.${format === 'xlsx' ? 'xlsx' : 'zip'}`);
    const counts = (format === 'xlsx' ? writeWorkbook : writeCsvZip)(file, [contents, ...tables.map(t => t.sheet)]);
    return { domain, file, counts };
  } finally { db.close(); }
}

/** The same on a worker thread: a large property takes a while and must not hold up the dashboard. */
export function writeDataExportAsync(dataDir: string, siteUrl: string, format: ExportFormat, days: number, outDir: string): Promise<DataExport | null> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./dataExportWorker.js', import.meta.url), { workerData: { dataDir, siteUrl, format, days, outDir } });
    w.once('message', (m: { ok: boolean; data?: DataExport | null; error?: string }) => (m.ok ? resolve(m.data ?? null) : reject(new Error(m.error))));
    w.once('error', reject);
    w.once('exit', code => reject(new Error(`the export stopped early (code ${code})`))); // no effect once settled
  });
}
