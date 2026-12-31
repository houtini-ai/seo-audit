/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { CHUNK_CHARS, MAX_CHUNKS } from '../core/extract.js';
import { pageRowsFor } from '../core/gscPageTotals.js';
import { QUERY_BASIS_DAYS, queryRowsFor, queryTotals } from '../core/gscQueryTotals.js';
import { rollupA11y } from './templateRollup.js';
import type Database from 'better-sqlite3';
import type { SiteType } from '../core/siteProfileStore.js';
import { TITLE_MAX_CHARS, META_DESC_MAX_CHARS } from '../core/onPageLimits.js';
import type { FindingLabel, Severity } from '../core/AuditDatabase.js';
import { validateJsonLdColumn, type SchemaIssueKind } from './schema-validate.js';
import { parseJsonLdNodes, nodeType } from './templates.js';
import { collectTypedNodes, typesOf, hasSchemaType, orgOrWebSitePresence, ownOrganizationNodes, BREADCRUMB_TYPES } from './schemaTypes.js';
import { expectedCtr } from '../core/ctrModel.js';
import { PUBLISHED, type ClickRates } from '../core/clickRates.js';
import { latestTwoCrawls } from './drift.js';
import { HTML_CT, notPagination } from '../core/sql.js';
import { fold, wordsOf } from './lexical.js';
import { loadBrandQueries, brandPredicate } from '../core/brand.js';
import { SIGNAL_CHECKS } from './checks-signals.js';
import { REDIRECT_CHECKS, redirectChainFindings, redirectChainFix } from './checks-redirects.js';
import type { FixGenerator } from './fixes.js';
import { ECOMMERCE_CHECKS } from './checks-ecommerce.js';
import { HREFLANG_CHECKS, HREFLANG_EXISTING_CHECKS } from './checks-hreflang.js';
import { ASSET_CHECKS } from './checks-assets.js';
import { PROBE_CHECKS } from './checks-probes.js';
import { RENDER_CHECKS } from './checks-render.js';
import { HYGIENE_CHECKS } from './checks-hygiene.js';
import { HTML_CHECKS } from './checks-html.js';
import { INDUSTRY_CHECKS } from './checks-industry.js';
import { LINK_CHECKS } from './checks-links.js';
import { urlKey, hostFormForProperty } from '../core/url-key.js';
import { aiByPage } from '../core/gscSurfaces.js';
import { generateJsonLd, suggestRedirect, suggestInternalLinks } from '../generators/index.js';
import { priorHeld } from '../core/summaryData.js';
import { SITE_PROBE_SOURCE, HOST_FAIL } from '../core/siteProbes.js';
import { isAffiliateRedirect } from '../core/affiliate.js';

/**
 * Check registry. Each check is a pure read over the AuditDatabase (crawl + GSC +
 * url_inspection, joined on url_key/page_key) returning affected items with evidence.
 * Scoring + persistence happen in engine.ts. Grounded in research/01 (master checklist),
 * research/05 (merged GSC×crawl) and research/02 (war-stories); taxonomy cross-checked
 * against SEOmator's MIT 251-rule set.
 */
export interface CheckContext {
  db: Database.Database;
  gscMaxDate: string | null; // null = no GSC data; G-checks skip
  brand?: string | null;     // registrable brand label (alnum), for excluding branded queries; null = unknown
  rates?: ClickRates;        // this site's own click rates by place; absent = the published curve
  siteUrl?: string;          // the property: branded queries are detected from its domain stem (core/brand.ts)
}
export interface RawFinding {
  urlKey?: string | null;
  evidence: Record<string, unknown>;
}
interface CheckDefBase {
  id: string;
  category: 'crawlability' | 'indexation' | 'onpage' | 'content' | 'schema' | 'security' | 'performance' | 'accessibility' | 'war-stories' | 'merged';
  severity: Severity;
  labels: FindingLabel[];
  certainty: number; // 1.0 deterministic, 0.5 judgement
  effortBase: number; // Fibonacci ≈ effort HOURS: 1 trivial, 3 small, 5 medium, 8 hard, 13 epic
  yieldCoef?: number; // 6e: expected % traffic uplift from the fix (0–1). Omitted → derived from category×severity.
  /**
   * 0.16.1: the share of the keyed page's clicks a finding can plausibly move (0–1). Omitted → 1 for
   * most checks, and PAGE_EXPERIENCE_STAKE_SHARE for accessibility checks (engine.ts stakeShareOf).
   * Set on page-experience findings about one asset or element of a page (an oversized image, an
   * uncached script), which are keyed to the page with the most clicks but don't put all of them at stake.
   */
  stakeShare?: number;
  /**
   * How a finding's traffic-at-stake (T, the "payoff" in the priority model) is read from its page
   * or query (engine.ts). Default 'clicks' = the real GSC clicks the fix protects or recovers.
   *   - 'ctr-gap':  a snippet/CTR fix on a page that already ranks — the recoverable gap,
   *                 impressions × expected-CTR(current position) − clicks.
   *   - 'rank-gap': a page-2 query a push could move to page 1 — impressions × expected-CTR@8 − clicks.
   *   - 'lost-clicks': a page that lost traffic — the clicks it lost (evidence.clicks), which is what a
   *                 refresh wins back; its current clicks shrink as the loss grows.
   * Only set it on checks whose fix IS closing that gap; everything else stakes the page's own clicks
   * (pricing T at the curve would claim a well-ranking page's whole curve-implied traffic for, say, an
   * oversized image — 75× its real clicks on a page with a SERP-feature CTR gap).
   */
  stakeModel?: 'clicks' | 'ctr-gap' | 'rank-gap' | 'lost-clicks';
  /** An industry check: skipped when the user has said the site is another type. Omitted = every site. */
  siteTypes?: readonly SiteType[];
  title: string;
  fix: string;
  run(ctx: CheckContext): RawFinding[];
  /**
   * Optional: whether the data this check reads was collected at all. null = collected (zero findings
   * then means "passed"); a string = NOT collected, saying how to collect it, so an empty table is
   * reported as unknown rather than passing silently. Surfaced as AuditResult.notCollected.
   */
  collected?(ctx: CheckContext): string | null;
  /**
   * For a check that is a shortlist of opportunities, best first: how many the audit keeps. `run` still
   * returns every one, so the real number is reported beside the list (AuditResult.truncatedChecks).
   */
  most?: number;
}
/**
 * A Check. `fixType` is also the effort-model input (engine.ts effortScale). Its Fix generator
 * (src/audit/fixes.ts) writes a Generated fix for one of the Check's Findings, hands it off to a
 * human, or reports it stale; fix_finding asks for it. An Automated check must carry one (a
 * compile error otherwise); a per-page or global check may.
 */
export type CheckDef = CheckDefBase & (
  | { fixType: 'automated'; generateFix: FixGenerator }
  | { fixType: 'global' | 'per-page'; generateFix?: FixGenerator }
);

const rows = (ctx: CheckContext, sql: string, ...args: unknown[]): any[] => ctx.db.prepare(sql).all(...args);
const hostFormOf = (c: CheckContext): 'apex' | 'www' | 'asis' => { try { return ((c.db.prepare(`SELECT host_form h FROM property_meta LIMIT 1`).get() as { h?: string } | undefined)?.h ?? 'asis') as 'apex' | 'www' | 'asis'; } catch { return 'asis'; } };
/**
 * The homepage row, for the homepage schema checks. The root URL first (scheme://host/ with no path or
 * query): click_depth can be empty when a crawl's link graph wasn't finalised, and the old fallback,
 * the most-inlinked page, then picked an arbitrary 0-inlink page (/agents.md on one property) and
 * reported the real homepage's Organization as missing. Then click depth 0, then the most-linked page.
 */
function homepageRow(c: CheckContext): { urlKey: string; jsonLd: string | null; microdata: string | null } | undefined {
  return rows(c, `SELECT url_key urlKey, json_ld jsonLd, microdata FROM pages WHERE status_code=200 AND url_key LIKE '%/' AND url_key NOT LIKE '%?%'
      AND LENGTH(url_key) - LENGTH(REPLACE(url_key, '/', '')) = 3 ORDER BY COALESCE(inlink_count, 0) DESC, LENGTH(url_key) LIMIT 1`)[0]
    ?? rows(c, `SELECT url_key urlKey, json_ld jsonLd, microdata FROM pages WHERE status_code=200 AND click_depth=0 LIMIT 1`)[0]
    ?? rows(c, `SELECT url_key urlKey, json_ld jsonLd, microdata FROM pages WHERE status_code=200 ORDER BY inlink_count DESC LIMIT 1`)[0];
}
// Streaming variant — yields one row at a time instead of materialising the whole result set. Use for
// checks that scan a large/fat column (e.g. body_chunks) and only need independent per-row work, so a
// big content site doesn't load every page's body text into one array.
const iterRows = (ctx: CheckContext, sql: string, ...args: unknown[]): IterableIterator<any> => ctx.db.prepare(sql).iterate(...args) as IterableIterator<any>;
// d is the finalised GSC date (partial trailing days already trimmed upstream); cap the window at
// it so checks never count unfinalised days. winPrev already caps below d, so it's unaffected.
// Page and site totals (#118): GSC page totals (date × page) when they cover the window, else the
// query rows. `days` is how far back the check reads (both windows of a period comparison), so one
// check never mixes sources. Anything that needs the query AND the page stays on gsc_rows.
const PT = (c: CheckContext, days: number): string => pageRowsFor(c.db, c.gscMaxDate, days).table;
// A search's own position and impressions: Google's totals per search (date × query) when they cover the
// window, else the rows with a page, which count a search once for every page of ours it showed.
// One source for every check that reads it, chosen for the longest window any of them compares.
const QT = (c: CheckContext): string => queryRowsFor(c.db, c.gscMaxDate, QUERY_BASIS_DAYS).table;
/** The page of ours Google showed most for a search in the last 28 days. */
const leadingPage = (c: CheckContext): ((query: string) => string | null) => {
  const q = c.db.prepare(`SELECT page_key FROM gsc_rows WHERE query = ? AND page_key IS NOT NULL AND ${win(c.gscMaxDate!)} GROUP BY page_key ORDER BY SUM(impressions) DESC, SUM(clicks) DESC, page_key LIMIT 1`).pluck();
  return query => (q.get(query) as string | undefined) ?? null;
};
const win = (d: string): string => `date > date('${d}', '-28 days') AND date <= '${d}'`;
// Prior 28-day window (the 28 days BEFORE the current window) — for period-over-period checks.
const winPrev = (d: string): string => `date <= date('${d}', '-28 days') AND date > date('${d}', '-56 days')`;
// SQL clause to drop branded queries. Branded multi-URL ranking is sitelinks, not cannibalisation;
// branded top-queries aren't anchor targets. With the property known, a query is branded when a run
// of its whole words spells the domain stem ("sim racing cockpit"; core/brand.ts), the same rule as
// the dashboard's branded split. Without it, the bare token as one whole word - re-sanitised to
// alnum HERE (not trusting the caller) so inlining it into SQL is unconditionally injection-safe.
const brandExcl = (c: CheckContext): string => {
  if (c.siteUrl) return loadBrandQueries(c.db, c.siteUrl) ? `AND NOT (${brandPredicate()})` : '';
  const b = (c.brand ?? '').replace(/[^a-z0-9]/g, '');
  return b ? `AND (' ' || LOWER(query) || ' ') NOT LIKE '% ${b} %'` : '';
};
// Days of GSC history actually held — period-over-period checks need enough span to be meaningful.
const spanDays = (c: CheckContext): number => {
  // Span must be measured up to the FINALISED max date the windows actually key off
  // (gscMaxDate is trimmed ~3 days below raw MAX(date)) — measuring the raw span lets the
  // ≥56-day guard pass while the previous-28d window still reaches before MIN(date),
  // undercounting the prior period (rising-pages FPs, traffic-decay FNs).
  const r = c.db.prepare(`SELECT julianday(?) - julianday(MIN(date)) d FROM gsc_rows`).get(c.gscMaxDate ?? null) as { d: number | null };
  return r?.d ?? 0;
};
/**
 * Both windows of a comparison are held: `days` up to the last finalised day, and as many ending `back` days
 * earlier. Days missing from one of them read as clicks won or lost. The dashboard's rule (priorHeld), asked both ways.
 * Google sends nothing for a day the site was not shown, so on a quiet site a gap is a quiet day and not a missing one.
 */
const QUIET = 10; // impressions a day: every site measured above this had all its days, and those below it had gaps
const windowsHeld = (c: CheckContext, table: string, days = 28, back = 28): boolean => {
  const d = c.gscMaxDate!, held = (from: number, to: number): { n: number; i: number } => rows(c, `SELECT COUNT(DISTINCT date) n, COALESCE(SUM(impressions), 0) i FROM ${table} WHERE date > date(?, ?) AND date <= date(?, ?)`, d, `-${from} days`, d, `-${to} days`)[0];
  const a = held(days, 0), b = held(back + days, back), now = a.n, before = b.n;
  if (Math.max(a.i / (now || 1), b.i / (before || 1)) < QUIET) return true;
  const start = new Date(Date.parse(d) - (back + days - 1) * 864e5).toISOString().slice(0, 10);
  return priorHeld(rows(c, `SELECT MIN(date) m FROM ${table}`)[0].m, start, now, before) && priorHeld(start, start, before, now);
};
const NOT_BOTH = 'Days are missing from the last 28 days or the 28 before, so the two can\'t be compared. Sync Search Console, or wait until both are held.';
/** For the checks that set the last 28 days against the 28 before. No Search Console data at all is said elsewhere. */
const PAGE_WINDOWS = (c: CheckContext): string | null => (!c.gscMaxDate || windowsHeld(c, PT(c, 56)) ? null : NOT_BOTH);
const SEARCH_WINDOWS = (c: CheckContext): string | null => (!c.gscMaxDate || windowsHeld(c, QT(c)) ? null : NOT_BOTH);
/** A search shown at most this share of the times it was before has dropped out; above it, people stopped clicking. */
const GONE_SHARE = 0.1;
// Newest dateModified/datePublished anywhere in a page's JSON-LD (recurses @graph/arrays) — the
// effective "last meaningfully updated" date. json_ld is a JSON array of raw block strings.
export const newestSchemaDate = (jl: string | null): string | null => {
  if (!jl) return null;
  let best = -Infinity, bestStr: string | null = null;
  const scan = (o: any): void => {
    if (!o || typeof o !== 'object') return;
    for (const key of ['dateModified', 'datePublished']) {
      const v = o[key];
      if (typeof v === 'string') { const t = Date.parse(v); if (!isNaN(t) && t > best) { best = t; bestStr = v; } }
    }
    for (const k in o) if (o[k] && typeof o[k] === 'object') scan(o[k]);
  };
  try { for (const block of JSON.parse(jl) as string[]) { try { scan(JSON.parse(block)); } catch { /* skip block */ } } } catch { /* skip */ }
  return bestStr;
};
// Significant query terms (drop stopwords; keep ≥2 chars so "vr"/"pc"/"ai" count).
const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'for', 'to', 'in', 'on', 'with', 'your', 'you', 'is', 'are', 'best', 'how', 'what', 'vs', 'why', 'can']);
const terms = (s: string): string[] =>
  wordsOf(s).filter(t => t.length >= 2 && !STOP.has(t));
// A query term is "present" in the title if a TITLE WORD matches it (exact, or a
// plural/stem prefix either way for ≥4-char tokens), or the space-collapsed title
// contains it (for multi-word brands like "sync mesh" ≈ "syncmesh", ≥5 chars).
// Word-level avoids substring false-matches (e.g. "art" inside "smart").
const titleHasTerm = (title: string, term: string): boolean => {
  const t = fold(title);
  const words = wordsOf(title);
  if (words.some(w => w === term || (term.length >= 4 && w.startsWith(term)) || (w.length >= 4 && term.startsWith(w)))) return true;
  // Chinese, Japanese and Thai put no spaces between words.
  if (/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}]/u.test(term)) return t.includes(term);
  return term.length >= 5 && t.replace(/[^\p{L}\p{N}]+/gu, '').includes(term);
};

/** True when the stored text is not the whole page (extract.ts cuts it): "not on the page" can't be said. */
const textCut = (chunks: { text?: string }[]): boolean => chunks.length >= MAX_CHUNKS || chunks.some(k => (k.text ?? '').length >= CHUNK_CHARS);

/**
 * The crawl behind the current pages reached its end. If it hit its page limit, was cancelled or
 * failed, a page with no links to it, or absent, may only be one whose neighbours were not fetched.
 * A crawl since `capped` says itself whether its limit left anything out. Before that: max_pages NULL = no limit, and addresses FOUND are held against it too: one that redirects to a page already
 * held, or fails, takes a place in the queue without counting as crawled, so a crawl can stop short of its limit.
 */
function completeCrawl(c: CheckContext): { id: string } | null {
  const m = c.db.prepare('SELECT crawl_id id, status, urls_crawled c, urls_discovered d, max_pages m, capped k FROM crawl_metadata WHERE crawl_id = (SELECT crawl_id FROM pages LIMIT 1)').get() as { id: string; status: string | null; c: number; d: number | null; m: number | null; k: number | null } | undefined;
  return !m || m.status !== 'completed' || m.c === 0 || (m.k != null ? m.k === 1 : m.m != null && Math.max(m.c, m.d ?? 0) >= m.m) ? null : m;
}
const NEEDS_WHOLE_CRAWL = (c: CheckContext): string | null => completeCrawl(c) ? null : 'The last crawl stopped before the end of the site (page limit, cancelled or failed), so pages without links to them can\'t be told apart. Crawl again with a higher limit.';

/** A page's JSON-LD and microdata as one column, for checks that ask whether a type is there at all. */
const bothFormats = (r: { jsonLd: string | null; microdata: string | null }): string | null => (!r.microdata ? r.jsonLd : JSON.stringify([r.jsonLd, r.microdata].flatMap(x => { try { return JSON.parse(x || '[]') as unknown[]; } catch { return []; } })));

// Validate captured structured data per page, keeping findings whose issue-kinds match `kinds`.
function schemaFindings(ctx: CheckContext, kinds: SchemaIssueKind[]): RawFinding[] {
  const set = new Set(kinds);
  const out: RawFinding[] = [];
  for (const r of rows(ctx, `SELECT url_key urlKey, json_ld jsonLd, microdata FROM pages WHERE status_code=200 AND (COALESCE(json_ld, '') != '' OR microdata IS NOT NULL)`)) {
    const hits = validateJsonLdColumn(r.jsonLd, r.microdata).filter(i => set.has(i.kind));
    if (hits.length) out.push({ urlKey: r.urlKey, evidence: { issues: hits.map(h => ({ type: h.type, detail: h.detail, fields: h.fields, ...(h.format ? { format: h.format } : {}) })) } });
  }
  return out;
}

// `collected` for a check whose only source is an optional table (filled by a separate tool): with
// the table empty (or `where` matching nothing) the check has nothing to read, so zero findings is
// "unknown", reported in AuditResult.notCollected with the step that fills it, not a pass.
const needsRows = (table: string, how: string, where = '1=1') => (c: CheckContext): string | null => {
  try { if (c.db.prepare(`SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`).get()) return null; } catch { /* table or column absent: not collected */ }
  return `not collected: ${how}`;
};
const NEEDS_INSPECTION = needsRows('url_inspection', 'no URL Inspection data. Run inspect_urls.');
const NEEDS_BACKLINKS = needsRows('page_backlinks', 'no backlink data. Run pull_backlinks (DataForSEO Backlinks).');

// Position→expected-CTR curve lives in core/ctrModel (shared with the dashboard). Re-export it so
// existing `import { expectedCtr } from './checks.js'` call sites keep working.
export { expectedCtr };
/** A page or search that should have had fewer clicks than this can't be judged on its click rate. */
const MIN_EXPECTED_CLICKS = 5;
/** What Googlebot reads of an HTML page, uncompressed (Google's Googlebot page, read 28 Dec 2026). */
const GOOGLE_HTML_BYTES = 2 * 1024 * 1024;

// ── Fix generators (fixes.ts) for the checks below ──────────────────────────
/**
 * internal-links-to-redirects: the flagged key is a redirect SOURCE; the crawler recorded where it
 * actually goes. Find the chain containing it and use that real destination.
 */
const linksToRedirectsFix: FixGenerator = (finding, data) => {
  const hostForm = hostFormForProperty(data.siteUrl) ?? 'asis';
  let finalUrl = (data.db.prepare('SELECT final_url f FROM redirect_sources WHERE url_key = ?').get(finding.urlKey) as { f: string | null } | undefined)?.f ?? null;
  if (!finalUrl) for (const row of data.db.prepare(`SELECT url, redirects FROM pages WHERE redirects IS NOT NULL AND redirects <> ''`).iterate() as IterableIterator<{ url: string; redirects: string }>) {
    try {
      const hops = JSON.parse(row.redirects) as { from?: string }[];
      if (hops.some(h => h.from && urlKey(String(h.from), { hostForm }) === finding.urlKey)) { finalUrl = row.url; break; }
    } catch { /* skip malformed */ }
  }
  if (!finalUrl) return { outcome: 'stale', reason: `The latest crawl holds no redirect for ${finding.urlKey} - re-crawl and re-audit.` };
  // The server already redirects, so a rule adds nothing: what is wrong is on the pages that link to the old address.
  const MOST = 100, from = data.db.prepare('SELECT DISTINCT p.url page, l.target_url link FROM links l JOIN pages p ON p.url_key = l.source_key WHERE l.target_key = ? AND l.is_internal = 1 ORDER BY p.ipr DESC LIMIT ?').all(finding.urlKey, MOST + 1) as { page: string; link: string }[];
  return { outcome: 'generated', kind: 'link-edits', fix: { changeLinkTo: finalUrl, on: from.slice(0, MOST), ...(from.length > MOST ? { more: `Only the first ${MOST} are listed.` } : {}), note: 'Edit the link on each page. The redirect itself already works and needs no new rule.' } };
};
/**
 * broken-internal-links and ipr-bleed-by-status: a dead target. Only 404 and 410 say the page has gone. A page that
 * errors (5xx) or asks for a sign-in (401, 403) may well come back, and a permanent redirect would take it away for good.
 */
const deadTargetFix: FixGenerator = (finding, data, options) => {
  const status = (data.db.prepare('SELECT status_code s FROM pages WHERE url_key = ?').get(finding.urlKey) as { s: number | null } | undefined)?.s ?? Number(finding.evidence.status);
  if (status !== 404 && status !== 410) return { outcome: 'hand-off', reason: status >= 500 ? `This address answers ${status}, a server error, so the page may still exist. Fix the error first. Don't redirect it.` : `This address answers ${status || 'nothing we recorded'}, which doesn't mean the page has gone. Check whether visitors should be able to open it, then repoint the links or open the page.` };
  const livePages = data.db
    .prepare('SELECT url FROM pages WHERE status_code = 200 AND indexable = 1')
    .all() as { url: string }[];
  return { outcome: 'generated', kind: 'redirect', fix: suggestRedirect(finding.urlKey ?? '', livePages, options.redirectFormat) };
};
/**
 * invalid-schema and missing-required-fields: the page has markup that needs correcting. A new block guessed from the
 * address would be a second, different one, and only the owner knows the missing facts (a date, a place, a price).
 */
const schemaIssuesFix: FixGenerator = (finding) => {
  const issues = finding.evidence.issues as { type?: string | null; detail?: string; fields?: string[] }[] | undefined;
  if (!issues?.length) return { outcome: 'stale', reason: `The latest audit holds no such fault for ${finding.urlKey} - re-crawl and re-audit.` };
  return { outcome: 'hand-off', reason: `Correct the markup already on the page, with facts from the page itself: ${issues.slice(0, 10).map(i => `${i.type ?? 'a block'}: ${i.fields?.length ? `add ${i.fields.join(', ')}` : i.detail ?? 'not valid'}`).join('; ')}.` };
};
/** The structured-data checks: a JSON-LD block filled from the crawled page. No crawled page = a Stale finding. */
const jsonLdFix: FixGenerator = (finding, data) => {
  const page = data.db
    .prepare('SELECT url, url_key, title, h1, meta_description, og_tags FROM pages WHERE url_key = ?')
    .get(finding.urlKey) as Record<string, unknown> | undefined;
  if (!page) return { outcome: 'stale', reason: `No crawled page for ${finding.urlKey} - re-crawl and re-audit.` };
  return { outcome: 'generated', kind: 'json-ld', fix: generateJsonLd(page) };
};
/** orphan-with-impressions / striking-distance: internal links into the page from strong, related donors. */
const internalLinksFix: FixGenerator = (finding, data) => {
  const page = data.db.prepare('SELECT h1, title FROM pages WHERE url_key = ?').get(finding.urlKey) as
    | { h1: string | null; title: string | null }
    | undefined;
  // Prefer the GSC query as anchor, but fall back to H1/title when it's a
  // boolean/over-long search string (common on job boards) — not usable anchor text.
  const q = finding.evidence.query as string | undefined;
  const cleanQuery = q && q.length <= 60 && !/["()]|\bor\b|\bnot\b|\s-\w/i.test(q) ? q : undefined;
  // Never fall back to the raw q — it was just rejected as unusable anchor text.
  const anchor = cleanQuery ?? page?.h1 ?? page?.title ?? '';
  return { outcome: 'generated', kind: 'internal-links', fix: suggestInternalLinks(data.db, finding.urlKey ?? '', anchor) };
};

export const CHECKS: CheckDef[] = [
  // ── On-page (crawl, deterministic) ──────────────────────────────────────
  {
    id: 'missing-title', category: 'onpage', severity: 'crit', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Missing title tag', fix: 'Add a unique, descriptive <title> (~50–60 chars).',
    run: (c) => rows(c, `SELECT url_key urlKey FROM pages WHERE status_code=200 AND indexable=1 AND ${HTML_CT} AND (title IS NULL OR TRIM(title)='')`).map(r => ({ urlKey: r.urlKey, evidence: {} })),
  },
  {
    id: 'duplicate-title', category: 'onpage', severity: 'high', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Duplicate title tag', fix: 'Make each indexable page’s title unique.',
    run: (c) => rows(c, `SELECT url_key urlKey, title FROM pages WHERE status_code=200 AND indexable=1 AND ${notPagination()} AND title IS NOT NULL AND TRIM(title)!='' AND LOWER(TRIM(title)) IN (SELECT LOWER(TRIM(title)) FROM pages WHERE status_code=200 AND indexable=1 AND ${notPagination()} AND title IS NOT NULL GROUP BY LOWER(TRIM(title)) HAVING COUNT(*)>1)`).map(r => ({ urlKey: r.urlKey, evidence: { title: r.title } })),
  },
  {
    id: 'missing-meta-description', category: 'onpage', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Missing meta description', fix: 'Add a unique meta description (~120–155 chars).',
    run: (c) => rows(c, `SELECT url_key urlKey FROM pages WHERE status_code=200 AND indexable=1 AND ${notPagination()} AND (meta_description IS NULL OR TRIM(meta_description)='')`).map(r => ({ urlKey: r.urlKey, evidence: {} })),
  },
  {
    id: 'missing-h1', category: 'onpage', severity: 'med', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Missing H1', fix: 'Add a single descriptive <h1>.',
    run: (c) => rows(c, `SELECT url_key urlKey FROM pages WHERE status_code=200 AND indexable=1 AND (h1_count IS NULL OR h1_count=0)`).map(r => ({ urlKey: r.urlKey, evidence: {} })),
  },
  {
    id: 'multiple-h1', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Multiple H1s', fix: 'Use one H1 per page.',
    run: (c) => rows(c, `SELECT url_key urlKey, h1_count FROM pages WHERE status_code=200 AND h1_count>1`).map(r => ({ urlKey: r.urlKey, evidence: { h1Count: r.h1_count } })),
  },
  {
    id: 'thin-content', category: 'content', severity: 'med', labels: ['D', 'N'], certainty: 0.6, effortBase: 5, fixType: 'per-page',
    title: 'Thin content', fix: 'Expand or consolidate - under ~200 words of body text.',
    run: (c) => rows(c, `SELECT url_key urlKey, word_count FROM pages WHERE status_code=200 AND indexable=1 AND word_count < 200`).map(r => ({ urlKey: r.urlKey, evidence: { wordCount: r.word_count } })),
  },
  {
    // N / judgement (gated). Needs find_duplicates to populate near_duplicates first; empty otherwise.
    id: 'near-duplicate-content', category: 'content', severity: 'med', labels: ['N'], certainty: 0.7, effortBase: 5, fixType: 'per-page',
    title: 'Near-duplicate content (semantic)', fix: 'Two or more pages are semantically near-identical (local embedding cosine at/above the threshold). Consolidate to one canonical page (301 or rel=canonical the weaker variants), or genuinely differentiate them. Run `find_duplicates` to populate this; verify each pair before merging - the model reads roughly the first 200 words of title+body.',
    // One finding per page, citing its highest-similarity partner (SQLite returns the partner from the MAX row).
    run: (c) => rows(c, `SELECT urlKey, dup, MAX(similarity) sim FROM (SELECT url_key_a urlKey, url_key_b dup, similarity FROM near_duplicates UNION ALL SELECT url_key_b urlKey, url_key_a dup, similarity FROM near_duplicates) GROUP BY urlKey`).map(r => ({ urlKey: r.urlKey, evidence: { duplicateOf: r.dup, similarity: r.sim } })),
  },
  {
    // Response vs Render (render tier). Needs render_pages to populate render_audit first; empty otherwise.
    id: 'content-only-in-rendered-dom', category: 'crawlability', severity: 'high', labels: ['D'], certainty: 1, effortBase: 8, fixType: 'per-page',
    title: 'Content or links only in the rendered DOM', fix: 'Links and/or body text exist only after JavaScript runs - the raw HTML (what a first-pass crawl, and Google before it renders, sees) is missing them. Server-side render or pre-render the critical content and in-site links so they are in the initial HTML; don’t rely on client-side JS for primary navigation or copy. Run render_pages to populate this.',
    // Flag the real Response-vs-Render gaps: internal links only after JS, body only after JS, or a title only after JS.
    // Matches dependsOnJsFlag() exactly: links only after JS, body only after JS, or title only after JS
    // (raw title empty AND rendered title present) — not merely a title that changed.
    collected: needsRows('render_audit', 'render_audit is empty. Run render_pages (a bounded sample in headless Chromium; needs the optional Playwright).'),
    run: (c) => rows(c, `SELECT url_key urlKey, links_only_rendered lor, raw_word_count rwc, rendered_word_count rdwc, raw_title rawt, rendered_title rt
      FROM render_audit
      WHERE links_only_rendered > 0
         OR (raw_word_count < 50 AND rendered_word_count >= 100)
         OR (COALESCE(TRIM(raw_title),'') = '' AND COALESCE(TRIM(rendered_title),'') != '')`)
      .map(r => ({ urlKey: r.urlKey, evidence: { linksOnlyRendered: r.lor, rawWordCount: r.rwc, renderedWordCount: r.rdwc, titleOnlyAfterRender: !String(r.rawt ?? '').trim() && !!String(r.rt ?? '').trim() } })),
  },
  // ── Indexation / crawlability ───────────────────────────────────────────
  {
    // RETIRED: 'canonical-mismatch' (was HIGH). A 200 page whose canonical points to a *healthy*
    // 200 indexable URL is intentional consolidation (slug variants, category merges) — normal SEO,
    // not an issue, yet it fired HIGH on every such page (pure noise). Every actionable case is
    // already covered by a higher-signal check: broken-canonical-target (unhealthy target),
    // canonical-ignored (Google ranks the non-canonical page), canonical-conflict (GSC disagrees).
    // So plain "canonical points elsewhere" has no high-confidence residual — removed.
    id: 'broken-internal-links', category: 'crawlability', severity: 'crit', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'automated',
    title: 'Internal links to 4xx/5xx', fix: 'Repoint internal links to a live, canonical URL.',
    run: (c) => rows(c, `SELECT l.target_key urlKey, p.status_code status, COUNT(DISTINCT l.source_key) sources FROM links l JOIN pages p ON p.url_key=l.target_key WHERE l.is_internal=1 AND p.status_code >= 400 AND p.status_code NOT IN (429,503) GROUP BY l.target_key`).map(r => ({ urlKey: r.urlKey, evidence: { status: r.status, linkingPages: r.sources } })),
    generateFix: deadTargetFix,
  },
  // ── Extractor-dependent (images + canonical shape) ──────────────────────
  {
    id: 'image-alt', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Images missing alt text', fix: 'Add descriptive alt text to content images (alt="" only for decorative).',
    run: (c) => rows(c, `SELECT url_key urlKey, images_without_alt missing, image_count total FROM pages WHERE status_code=200 AND indexable=1 AND images_without_alt > 0`).map(r => ({ urlKey: r.urlKey, evidence: { missing: r.missing, total: r.total } })),
  },
  {
    // #36: outbound links whose target is gone (4xx/5xx, DNS, timeout, refused, TLS). Keyed by the
    // LINKING page (that's where the fix happens). Bot walls (401/403/429, Cloudflare challenges)
    // are 'unverifiable' and never counted here. Needs the post-crawl external-link pass.
    id: 'external-broken', category: 'onpage', severity: 'med', labels: ['D'], certainty: 0.9, effortBase: 2, fixType: 'per-page',
    title: 'Broken outbound links', fix: 'Replace or remove each dead external link: point it at the current page on that site, a better source, or drop it. Dead outbound links read as neglect to users and to quality raters.',
    // Only an HTTP answer proves a link dead (4xx/5xx, or a 3xx with no Location). A request that got
    // no answer at all (timeout, refused, DNS, "fetch failed") is reported by external-unreachable:
    // from one machine that can be its own network or a site refusing automated clients (amd.com,
    // nasdaq.com on the first live report). Single-label hosts (http://umbrel/, a LAN example in an
    // article) are not public URLs and are reported by neither.
    run: (c) => externalByPage(c, `s.verdict = 'broken' AND s.status IS NOT NULL`).map(p => ({ ...p, items: p.items.filter(i => isPublicTarget(i.target)) })).filter(p => p.items.length)
      .map(p => ({ urlKey: p.urlKey, evidence: { broken: p.items.length, outboundLinks: p.outbound, examples: p.items.slice(0, 10).map(i => ({ target: i.target, status: i.status ?? i.error, anchor: i.anchor })) } })),
  },
  {
    id: 'external-unreachable', category: 'onpage', severity: 'low', labels: ['D'], certainty: 0.5, effortBase: 1, fixType: 'per-page',
    title: 'Outbound links that could not be reached from this machine',
    fix: 'Open each link in a browser before acting. These got no HTTP answer at all (a timeout, a refused connection, a DNS failure), which can be this machine\'s network or a site that refuses automated requests rather than a dead page. Replace or remove only the ones that also fail for you. Links that answered with an HTTP error are in external-broken.',
    run: (c) => externalByPage(c, `s.verdict = 'broken' AND s.status IS NULL`).map(p => ({ ...p, items: p.items.filter(i => isPublicTarget(i.target)) })).filter(p => p.items.length)
      .map(p => ({ urlKey: p.urlKey, evidence: { unreachable: p.items.length, outboundLinks: p.outbound, examples: p.items.slice(0, 10).map(i => ({ target: i.target, error: i.error, anchor: i.anchor })) } })),
  },
  {
    // #36: permanent redirects on outbound links ("update the link"). A deep link that now 301s to
    // the target site's HOMEPAGE usually means the product or doc was removed — flagged per item.
    id: 'external-redirected', category: 'onpage', severity: 'low', labels: ['D'], certainty: 0.9, effortBase: 1, fixType: 'per-page',
    title: 'Outbound links that permanently redirect', fix: 'Update each link to its final URL. Where a deep link now lands on the site\'s homepage, the page it pointed at is probably gone: find the replacement or remove the link. Affiliate tracking links (an affiliate-network host such as sjv.io or awin1.com, or a link carrying its destination in u= or url=) redirect by design and are not reported; each page notes how many were left out.',
    // User report: affiliate hops must stay, so they are left out, and counted.
    run: (c) => externalByPage(c, `s.verdict = 'redirected' AND s.permanent = 1`).map(p => {
      const items = p.items.filter(i => !isAffiliateRedirect(i.target, i.finalUrl));
      const affiliate = p.items.length - items.length;
      return { urlKey: p.urlKey, items, affiliate };
    }).filter(p => p.items.length).map(p => ({ urlKey: p.urlKey, evidence: {
      redirected: p.items.length, toHomepage: p.items.filter(i => i.toHomepage).length,
      ...(p.affiliate ? { affiliateLinksNotReported: p.affiliate } : {}),
      examples: p.items.slice(0, 10).map(i => ({ target: i.target, finalUrl: i.finalUrl, ...(i.toHomepage ? { note: 'deep link now redirects to the homepage: likely removed' } : {}), anchor: i.anchor })),
    } })),
  },
  {
    // Judgement (#21): alt="" is right for decorative images, so it can't be a deterministic
    // finding. But empty alt on images INSIDE the main content (main/article/figure, outside the
    // site chrome) is often a content image whose alt was never written — e.g. WordPress
    // wp-block-image figures. Flags pages where such images exist; verify before fixing.
    id: 'image-empty-alt-content', category: 'accessibility', severity: 'low', labels: ['N'], certainty: 0.5, effortBase: 3, fixType: 'per-page',
    title: 'Content images with empty alt text', fix: 'Check each empty-alt image inside the main content: give content images (screenshots, product shots, charts, figures) descriptive alt text; keep alt="" only for genuinely decorative ones.',
    run: (c) => rows(c, `SELECT url_key urlKey, images_empty_alt_content contentEmpty, images_empty_alt empty, image_count total FROM pages WHERE status_code=200 AND indexable=1 AND images_empty_alt_content > 0`).map(r => ({ urlKey: r.urlKey, evidence: { emptyAltInContent: r.contentEmpty, emptyAltTotal: r.empty, total: r.total } })),
  },
  {
    id: 'canonical-relative', category: 'indexation', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Canonical declared as a relative URL', fix: 'Use an absolute https URL in rel=canonical - relative canonicals are error-prone.',
    run: (c) => rows(c, `SELECT url_key urlKey, canonical_url canonical FROM pages WHERE status_code=200 AND canonical_relative=1`).map(r => ({ urlKey: r.urlKey, evidence: { canonical: r.canonical } })),
  },
  {
    id: 'multiple-canonical', category: 'indexation', severity: 'high', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Multiple canonical tags', fix: 'Keep exactly one rel=canonical - conflicting canonicals let Google pick (or ignore) one.',
    run: (c) => rows(c, `SELECT url_key urlKey, canonical_count cnt FROM pages WHERE status_code=200 AND canonical_count > 1`).map(r => ({ urlKey: r.urlKey, evidence: { canonicalCount: r.cnt } })),
  },
  // ── Extractor additions (CLS, headings, mixed content, directives, social) ───
  {
    id: 'images-missing-dimensions', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    // Lint, NOT a measured Core Web Vital. Missing width/height attributes only cause CLS if the
    // CSS doesn't already reserve space — modern themes using aspect-ratio / fixed boxes have ~0
    // measured CLS despite missing attributes. So we report it as a hygiene lint and explicitly say
    // it's not a confirmed CWV issue; escalate only against field CLS (high-yield-cwv-fail does that).
    title: 'Images missing width/height attributes', fix: 'Add width & height (or rely on CSS aspect-ratio) so the browser reserves space. NOTE: this is a lint - if your CSS already reserves space (aspect-ratio / fixed box) measured CLS is likely ~0 and there is nothing to fix. Confirm with field CLS before prioritising.',
    run: (c) => rows(c, `SELECT url_key urlKey, images_missing_dimensions n, image_count total FROM pages WHERE status_code=200 AND indexable=1 AND images_missing_dimensions > 0`).map(r => ({ urlKey: r.urlKey, evidence: { missingDimensions: r.n, total: r.total, note: 'lint only - no measured CLS impact unless field data shows layout shift' } })),
  },
  {
    id: 'heading-hierarchy', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Skipped heading levels', fix: 'Use headings in order (don’t jump e.g. h1→h3) - keeps the document outline accessible and parseable.',
    run: (c) => rows(c, `SELECT url_key urlKey, heading_skips n FROM pages WHERE status_code=200 AND indexable=1 AND heading_skips > 0`).map(r => ({ urlKey: r.urlKey, evidence: { skippedLevels: r.n } })),
  },
  {
    id: 'mixed-content', category: 'security', severity: 'high', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Mixed content (http on https)', fix: 'Serve every subresource over https - browsers block or warn on insecure resources.',
    run: (c) => rows(c, `SELECT url_key urlKey, mixed_content_count n FROM pages WHERE status_code=200 AND url LIKE 'https://%' AND mixed_content_count > 0`).map(r => ({ urlKey: r.urlKey, evidence: { insecureResources: r.n } })),
  },
  // ── Accessibility (static axe-core subset — decidable from raw HTML; full axe needs the render tier) ──
  {
    id: 'a11y-link-name', category: 'accessibility', severity: 'med', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Links with no accessible name', fix: 'Give every link discernible text: visible anchor text, an aria-label, or (for an icon/image link) an <img> with real alt text. A nameless link is unusable with a screen reader and tells search engines nothing about the destination (axe link-name).',
    // 0.16.1: one finding per shared set of theme elements (scope "template"), plus one per page for its extras.
    run: (c) => rollupA11y(c, { kind: 'links', countCol: 'a11y_links_no_name', countKey: 'namelessLinks', unit: 'occurrences' }),
  },
  {
    id: 'a11y-button-name', category: 'accessibility', severity: 'med', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Buttons with no accessible name', fix: 'Give every button text, a value (for input buttons), or an aria-label - an icon-only button with no label can’t be operated by assistive tech (axe button-name).',
    run: (c) => rollupA11y(c, { kind: 'buttons', countCol: 'a11y_buttons_no_name', countKey: 'namelessButtons', unit: 'occurrences' }),
  },
  {
    id: 'a11y-form-label', category: 'accessibility', severity: 'med', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Form fields with no label', fix: 'Associate every visible input/select/textarea with a <label for> (or wrap it in a <label>, or give it an aria-label). Unlabelled fields are a top WCAG failure and hurt form completion (axe label).',
    run: (c) => rows(c, `SELECT url_key urlKey, a11y_inputs_no_label n FROM pages WHERE status_code=200 AND indexable=1 AND a11y_inputs_no_label > 0`).map(r => ({ urlKey: r.urlKey, evidence: { unlabelledFields: r.n } })),
  },
  {
    id: 'a11y-viewport-zoom-disabled', category: 'accessibility', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Pinch-zoom disabled in the viewport meta', fix: 'Remove user-scalable=no and any maximum-scale below 2 from the <meta name="viewport"> - disabling zoom is a WCAG 1.4.4 failure and hurts low-vision users on mobile (axe meta-viewport).',
    run: (c) => rows(c, `SELECT url_key urlKey FROM pages WHERE status_code=200 AND indexable=1 AND a11y_viewport_zoom_disabled=1`).map(r => ({ urlKey: r.urlKey, evidence: { zoomDisabled: true } })),
  },
  {
    id: 'a11y-duplicate-id', category: 'accessibility', severity: 'low', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Duplicate id attributes', fix: 'Make every id unique on the page - duplicate ids break label/for associations, aria-labelledby references and in-page anchors (axe duplicate-id).',
    run: (c) => rollupA11y(c, { kind: 'dupIds', countCol: 'a11y_duplicate_ids', countKey: 'duplicateIds', unit: 'distinct' }),
  },
  {
    id: 'a11y-positive-tabindex', category: 'accessibility', severity: 'low', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Positive tabindex values', fix: 'Avoid tabindex greater than 0 - it overrides the natural DOM focus order and makes keyboard navigation unpredictable. Use tabindex="0" / "-1" and order the DOM instead (axe tabindex).',
    run: (c) => rows(c, `SELECT url_key urlKey, a11y_positive_tabindex n FROM pages WHERE status_code=200 AND indexable=1 AND a11y_positive_tabindex > 0`).map(r => ({ urlKey: r.urlKey, evidence: { positiveTabindex: r.n } })),
  },
  {
    id: 'meta-nofollow', category: 'crawlability', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Meta robots nofollow', fix: 'Remove nofollow from meta robots unless you intend to drop all link equity from this page.',
    run: (c) => rows(c, `SELECT url_key urlKey, robots FROM pages WHERE status_code=200 AND indexable=1 AND robots LIKE '%nofollow%'`).map(r => ({ urlKey: r.urlKey, evidence: { robots: r.robots } })),
  },
  {
    id: 'missing-social-tags', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'No social share tags', fix: 'Add Open Graph (og:title/og:image) and/or Twitter Card tags so shared links render a rich preview.',
    run: (c) => rows(c, `SELECT url_key urlKey FROM pages WHERE status_code=200 AND indexable=1 AND (og_tags IS NULL OR og_tags='') AND (twitter_tags IS NULL OR twitter_tags='')`).map(r => ({ urlKey: r.urlKey, evidence: {} })),
  },
  {
    // Partial Open Graph: the page sets some og: tags but not the three every share preview reads.
    // A page with no social tags at all is missing-social-tags; an article missing og:title or
    // og:image is discover-missing-og, so those two keys are left to it on Discover-eligible pages.
    id: 'og-incomplete', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Open Graph tags incomplete', fix: 'Add the missing og:title, og:description or og:image. Facebook, LinkedIn, Slack and most chat apps build the link preview from these three; without one the preview falls back to whatever the platform scrapes, or shows no image. Usually one template setting covers every page of a type.',
    run: (c) => rows(c, `SELECT url_key urlKey, og_tags og, json_ld jsonLd FROM pages WHERE status_code=200 AND indexable=1 AND og_tags IS NOT NULL AND og_tags != ''`).flatMap(r => {
      const og = parseOg(r.og);
      if (!Object.keys(og).length) return [];
      const discover = isDiscoverEligible(r.jsonLd, r.og);
      const missing = OG_REQUIRED.filter(k => !String(og[k] ?? '').trim()).filter(k => !(discover && (k === 'og:title' || k === 'og:image')));
      return missing.length ? [{ urlKey: r.urlKey, evidence: { missing, present: Object.keys(og).filter(k => /^og:/.test(k)).slice(0, 12) } }] : [];
    }),
  },
  {
    // The page tells social platforms it is a product (og:type=product, or a product:price tag), but
    // its JSON-LD has no Product: no product snippet or merchant listing in Search. Seen live on
    // example.com.au's special-order variant pages (BreadcrumbList only). HTTP-only crawl, so a Product
    // added by script after load is not seen: hence certainty 0.8 and the render_pages pointer.
    id: 'product-schema-missing', category: 'schema', severity: 'med', labels: ['D'], certainty: 0.8, effortBase: 3, fixType: 'per-page',
    title: 'Product page without Product schema', fix: 'Add Product JSON-LD (name, image, offers with price and priceCurrency, availability) to this page type. The page declares itself a product in its Open Graph tags, but without Product markup it is not eligible for product snippets or merchant listings. If a script adds the markup after load, confirm with a rendered check (render_pages) before changing the template.',
    run: (c) => rows(c, `SELECT url_key urlKey, og_tags og, json_ld jsonLd, microdata FROM pages WHERE status_code=200 AND indexable=1 AND og_tags IS NOT NULL AND og_tags != ''`).flatMap(r => {
      const og = parseOg(r.og);
      const signal = String(og['og:type'] ?? '').toLowerCase() === 'product' ? 'og:type=product'
        : og['product:price:amount'] ? 'product:price:amount' : og['og:price:amount'] ? 'og:price:amount' : null;
      if (!signal) return [];
      const types = new Set(collectTypedNodes(bothFormats(r)).flatMap(typesOf));
      if (types.has('product') || types.has('productgroup') || types.has('individualproduct') || types.has('productmodel')) return [];
      return [{ urlKey: r.urlKey, evidence: { signal, schemaTypesFound: [...types].slice(0, 10) } }];
    }),
  },
  {
    // Schema opportunity (roadmap #2), judgement: a page whose title or H1 calls it a review of one
    // thing, with no Review or rating markup anywhere in its JSON-LD. Review snippets (stars) need a
    // Review with reviewRating on the item reviewed. Roundups ("best", "top 10") and comparisons
    // ("vs") are left out: review snippets are for a single item. Validated on simracingcockpit.gg
    // (42 single-product reviews marked up as BlogPosting only) with another review site as the negative
    // control (its review pages already carry Product.review). FAQPage and HowTo are deliberately
    // not suggested: Google no longer shows either result (How-to since 2023, FAQ since 7 May 2026).
    id: 'review-markup-opportunity', category: 'schema', severity: 'low', labels: ['N'], certainty: 0.6, effortBase: 3, fixType: 'per-page',
    title: 'Review page without review markup', fix: 'If this page is your review of one product, add a Review (author, reviewRating with ratingValue and bestRating) on the Product it reviews, or as a Review with itemReviewed. That makes the page eligible for review snippets (star ratings). Only mark up a rating the page actually states, and skip pages that only collect other people\'s reviews.',
    run: (c) => rows(c, `SELECT url_key urlKey, title, h1, json_ld jsonLd, microdata FROM pages WHERE status_code=200 AND indexable=1`).flatMap(r => {
      const head = `${r.title ?? ''} ${r.h1 ?? ''}`;
      if (!/\breview\b/i.test(head)) return [];
      if (/^\s*(best|top\s*\d+|\d+\s+best)\b/i.test(r.title ?? '') || /\b(vs\.?|versus)\b/i.test(head)) return [];
      const nodes = collectTypedNodes(bothFormats(r));
      const types = new Set(nodes.flatMap(typesOf));
      if (types.has('review') || types.has('aggregaterating') || types.has('criticreview') || types.has('employerreview')) return [];
      if (nodes.some(n => n && typeof n === 'object' && ('review' in n || 'aggregateRating' in n))) return [];
      return [{ urlKey: r.urlKey, evidence: { title: r.title, schemaTypesFound: [...types].slice(0, 10), suggest: 'Review with reviewRating on the reviewed Product' } }];
    }),
  },
  // ── Security / war-stories (headers now captured) ───────────────────────
  {
    id: 'missing-hsts', category: 'security', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global',
    title: 'Missing HSTS header', fix: 'Add Strict-Transport-Security with a sensible max-age.',
    run: (c) => rows(c, `SELECT url_key urlKey FROM pages WHERE status_code=200 AND ${HTML_CT} AND (security_headers IS NULL OR security_headers NOT LIKE '%hsts%') LIMIT 1`).map(r => ({ urlKey: r.urlKey, evidence: { note: 'representative page; HSTS is site-wide' } })),
  },
  // ── Merged GSC × crawl (the differentiator) ─────────────────────────────
  {
    id: 'noindex-with-traffic', category: 'indexation', severity: 'crit', labels: ['D', 'G'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Noindex page still getting clicks', fix: 'Remove noindex if the page should rank - it earns clicks.',
    run: (c) => c.gscMaxDate ? rows(c, `SELECT p.url_key urlKey, SUM(sa.clicks) clicks FROM pages p JOIN ${PT(c, 28)} sa ON sa.page_key=p.url_key WHERE p.noindex=1 AND sa.${win(c.gscMaxDate)} GROUP BY p.url_key HAVING SUM(sa.clicks)>0`).map(r => ({ urlKey: r.urlKey, evidence: { clicks: r.clicks } })) : [],
  },
  {
    id: 'orphan-with-impressions', category: 'merged', severity: 'high', labels: ['D', 'G'], certainty: 1, effortBase: 5, fixType: 'per-page',
    title: 'Orphan page earning impressions', fix: 'Add internal links - Google ranks it but the site barely links to it. If it drives a large traffic share, protect it BEFORE any cleanup or migration (it is load-bearing).',
    collected: NEEDS_WHOLE_CRAWL,
    run: (c) => {
      if (!c.gscMaxDate || !completeCrawl(c)) return [];
      const total = (rows(c, `SELECT SUM(clicks) c FROM ${PT(c, 28)} WHERE ${win(c.gscMaxDate)}`)[0]?.c) || 1;
      return rows(c, `SELECT p.url_key urlKey, SUM(sa.impressions) impressions, SUM(sa.clicks) clicks FROM pages p JOIN ${PT(c, 28)} sa ON sa.page_key=p.url_key WHERE p.inlink_count=0 AND p.indexable=1 AND sa.${win(c.gscMaxDate)} GROUP BY p.url_key HAVING SUM(sa.impressions)>0 ORDER BY clicks DESC, impressions DESC`)
        .map(r => { const share = Math.round(r.clicks / total * 1000) / 10; return { urlKey: r.urlKey, evidence: { impressions: r.impressions, clicks: r.clicks, inlinks: 0, trafficShare: share + '%', ...(share >= 5 ? { note: `LOAD-BEARING orphan: drives ${share}% of site clicks with zero internal links - protect before any cleanup/migration` } : {}) } }; });
    },
    generateFix: internalLinksFix,
  },
  {
    id: 'canonical-ignored', category: 'indexation', severity: 'high', labels: ['D', 'G'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Google may be ignoring the declared canonical', fix: 'This page declares a canonical pointing elsewhere, yet Google still ranks IT (real impressions) - Google is overriding the canonical, usually because the target is weaker or internal links favour this URL. Decide which URL you actually want indexed, then align both the canonical and the internal links to it.',
    run: (c) => c.gscMaxDate ? rows(c, `SELECT p.url_key urlKey, p.canonical_url canonical, SUM(sa.impressions) impressions, SUM(sa.clicks) clicks FROM pages p JOIN ${PT(c, 28)} sa ON sa.page_key=p.url_key WHERE p.canonical_key IS NOT NULL AND p.canonical_key != p.url_key AND sa.${win(c.gscMaxDate)} GROUP BY p.url_key HAVING SUM(sa.impressions) >= 50 ORDER BY impressions DESC, p.url_key`).map(r => ({ urlKey: r.urlKey, evidence: { declaredCanonical: r.canonical, impressions: r.impressions, clicks: r.clicks, note: 'ranks despite pointing its canonical elsewhere' } })) : [],
  },
  {
    id: 'indexed-junk-url', category: 'indexation', severity: 'high', labels: ['D', 'G'], certainty: 1, effortBase: 3, fixType: 'global',
    title: 'Internal-search / faceted URL is indexed and ranking', fix: 'A URL whose signature is internal site-search, a sort order or a faceted filter is earning Google impressions - it has probably been indexed by accident. Add noindex, or point its canonical at the plain page, and leave it open to crawling: a page blocked in robots.txt can stay in Google, because Google can no longer read the noindex or the canonical. (The query footprint proves it even when the DOM looks fine.)',
    run: (c) => {
      if (!c.gscMaxDate) return [];
      // Not ?variant=: shops use it for one size or colour of a product, and shopping ads link to it.
      const junk = /[?&](q|s|search|keyword|orderby|sort_by|filter|pf_\w+|dppref|replytocom)=|\/search(-results)?\//i;
      return rows(c, `SELECT page_key urlKey, SUM(impressions) impressions, SUM(clicks) clicks FROM ${PT(c, 28)} WHERE page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY page_key HAVING SUM(impressions) >= 30 ORDER BY SUM(impressions) DESC`)
        .filter(r => junk.test(r.urlKey))
        .map(r => ({ urlKey: r.urlKey, evidence: { impressions: r.impressions, clicks: r.clicks, note: 'URL signature = internal search / facet / param - likely accidental indexation' } }));
    },
  },
  {
    id: 'coverage-not-indexed', category: 'indexation', severity: 'high', labels: ['G'], certainty: 1, effortBase: 5, fixType: 'per-page',
    title: 'Known to Google but not indexed', fix: 'Read the coverageState of each page. "Crawled - currently not indexed": Google read the page and left it out, so look at its quality and at pages much like it. "Discovered - currently not indexed": Google knows the address but has not read it yet, so link to it from pages Google visits often, and check that the server answers quickly. Its quality has not been judged.',
    collected: NEEDS_INSPECTION,
    run: (c) => rows(c, `SELECT url_key urlKey, coverage_state state FROM url_inspection WHERE coverage_state LIKE '%not indexed%'`).map(r => ({ urlKey: r.urlKey, evidence: { coverageState: r.state, ...(/^discovered/i.test(r.state) ? { note: 'Google has not read this page yet' } : /^crawled/i.test(r.state) ? { note: 'Google read this page and left it out' } : {}) } })),
  },
  {
    id: 'canonical-conflict', category: 'indexation', severity: 'high', labels: ['G'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Google chose a different canonical', fix: 'Align your declared canonical with the page Google actually indexes. Google\'s choice comes from URL Inspection and reflects its LAST crawl of the page (googleLastCrawled): after a fix it keeps showing until Google re-crawls, so where the evidence says liveState "fixed", request indexing in Search Console rather than changing the site again.',
    // Google's canonical is its last-crawled view (URL Inspection), so it lags a fix on the site
    // (user report). Each finding says when Google last crawled the page, and
    // when the latest crawl shows the page declaring the expected canonical while Google's choice
    // is only its www/apex or http/https twin, and the twin host no longer serves a duplicate (the
    // crawl's site probes), it is marked fixed-on-site, awaiting Google's re-crawl.
    collected: NEEDS_INSPECTION,
    run: (c) => {
      let twinProbe: { verdict: string } | undefined;
      try { twinProbe = rows(c, `SELECT verdict FROM probes WHERE source = ? AND variant_type = 'host-home-host' ORDER BY id DESC LIMIT 1`, SITE_PROBE_SOURCE)[0]; } catch { /* no probes table: not judged */ }
      const twinClean = !!twinProbe && !(HOST_FAIL as string[]).includes(twinProbe.verdict) && twinProbe.verdict !== 'unknown';
      const declared = c.db.prepare(`SELECT canonical_key FROM pages WHERE url_key = ?`);
      const twinOf = (a: string, b: string): boolean => {
        try {
          const x = new URL(a), y = new URL(b), h = (u: URL) => u.hostname.replace(/^www\./, '');
          return h(x) === h(y) && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '') && x.search === y.search && x.href !== y.href;
        } catch { return false; }
      };
      return rows(c, `SELECT url_key urlKey, google_canonical g, user_canonical u, last_crawl_time lc, inspected_at ia FROM url_inspection WHERE user_canonical IS NOT NULL AND google_canonical IS NOT NULL AND google_canonical != user_canonical`).map(r => {
        const live = (declared.get(r.urlKey) as { canonical_key: string | null } | undefined)?.canonical_key ?? null;
        let liveKey: string | null = null;
        try { liveKey = urlKey(r.u, { hostForm: hostFormOf(c) }); } catch { /* unparseable */ }
        const fixed = twinOf(r.g, r.u) && twinClean && !!live && live === liveKey;
        return { urlKey: r.urlKey, evidence: {
          googleCanonical: r.g, userCanonical: r.u, googleLastCrawled: r.lc ?? null, inspectedAt: r.ia ?? null,
          ...(fixed ? { liveState: 'fixed', liveNote: 'the latest crawl shows this page declaring the expected canonical and the twin host no longer serving a duplicate; Google\'s choice dates from its last crawl and should clear when it re-crawls (request indexing to speed that up)' } : {}),
        } };
      });
    },
  },
  {
    id: 'striking-distance', most: 50, category: 'merged', severity: 'high', labels: ['G'], certainty: 1, effortBase: 5, fixType: 'per-page', stakeModel: 'rank-gap',
    title: 'Striking-distance query (page 2)', fix: 'Small on-page + internal-link push could reach page 1.',
    // One finding per search, on the page Google shows most for it. Judged per page, a second page at #15
    // was called striking distance for a search the site already ranks #2 for.
    run: (c) => { if (!c.gscMaxDate) return []; const lead = leadingPage(c); return rows(c, `SELECT query, SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0) position, SUM(impressions) impressions, SUM(clicks) clicks FROM ${QT(c)} WHERE query IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY query HAVING SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0)>10 AND SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0)<=20 AND SUM(impressions)>=20 ORDER BY impressions DESC, query`).map(r => ({ urlKey: lead(r.query), evidence: { query: r.query, position: Math.round(r.position * 10) / 10, impressions: r.impressions, clicks: r.clicks } })); },
    generateFix: internalLinksFix,
  },
  // ── Additions from industry checklist review (buildable on current data) ──
  {
    id: 'title-too-long', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Title over ~60 chars', fix: 'Trim the title so the primary keyword sits within ~60 chars.',
    run: (c) => rows(c, `SELECT url_key urlKey, title_length len FROM pages WHERE status_code=200 AND indexable=1 AND title_length > ${TITLE_MAX_CHARS}`).map(r => ({ urlKey: r.urlKey, evidence: { titleLength: r.len } })),
  },
  {
    id: 'meta-description-length', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Meta description over ~160 chars', fix: 'Tighten to ~150–160 chars so it isn’t truncated.',
    run: (c) => rows(c, `SELECT url_key urlKey, meta_description_length len FROM pages WHERE status_code=200 AND indexable=1 AND meta_description_length > ${META_DESC_MAX_CHARS}`).map(r => ({ urlKey: r.urlKey, evidence: { length: r.len } })),
  },
  {
    id: 'non-https', category: 'security', severity: 'high', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'global',
    title: 'Page served over HTTP', fix: 'Serve over HTTPS and 301 the HTTP version.',
    run: (c) => rows(c, `SELECT url_key urlKey, url FROM pages WHERE status_code=200 AND url LIKE 'http://%'`).map(r => ({ urlKey: r.urlKey, evidence: { url: r.url } })),
  },
  {
    id: 'redirect-chain', category: 'crawlability', severity: 'med', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'automated',
    title: 'Redirect chain (2+ hops)', fix: 'Collapse to a single hop to the final URL.',
    // #55 group B: internal chains that resolve only; off-site/login bounces and loops are excluded
    // (loops: redirect-loop). Reads BOTH stores: pages.redirects (the chain the final page was first
    // reached through, keyed by that final page) and redirect_sources (every other redirecting URL,
    // keyed by the source). See redirectChainFindings.
    run: redirectChainFindings,
    generateFix: redirectChainFix,
  },
  {
    id: 'internal-links-to-redirects', category: 'crawlability', severity: 'med', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'automated',
    title: 'Internal links pointing through redirects', fix: 'Repoint internal links to the final URL (saves crawl + equity).',
    // Flag a link ONLY if the URL it points at is itself a redirect source. Two stores hold those:
    //  - redirect_sources: every crawled URL that redirected to a DIFFERENT url_key, keyed by the
    //    source. This is the main set. pages.redirects alone missed most of it: it holds only the
    //    chain the final page was FIRST reached through, so a link to /old (-> /new) went unreported
    //    whenever /new had already been crawled directly.
    //  - pages.redirects: the hops whose source shares its target's url_key (http->https, a trailing
    //    slash), matched on the exact raw href (fragment-stripped). Matching the href, not the key,
    //    matters here: on a www-canonical property every page reached through the seed's apex->www
    //    hop records it, yet the hrefs already use the final URL and never redirect.
    // Kept entirely in SQL so we never materialise the whole links table in JS (the largest table).
    run: (c) => {
      const hasRs = !!c.db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='redirect_sources'`).get();
      return rows(c, `
        WITH redir_src AS (
          -- Feed json_each a CASE that yields '[]' for any null/invalid value, so it never receives
          -- malformed JSON regardless of how SQLite orders the scan vs the WHERE (a plain WHERE
          -- json_valid() guard gets defeated by subquery flattening). Mirrors the old JS try/catch.
          SELECT DISTINCT json_extract(j.value, '$.from') src
          FROM pages, json_each(CASE WHEN json_valid(pages.redirects) THEN pages.redirects ELSE '[]' END) j
          WHERE pages.redirects IS NOT NULL AND pages.redirects <> '[]' AND j.type = 'object'
        )
        SELECT urlKey, COUNT(DISTINCT source_key) sources FROM (
          SELECT l.target_key urlKey, l.source_key
          FROM links l
          JOIN redir_src r ON r.src = (CASE WHEN instr(l.target_url, '#') > 0
                                            THEN substr(l.target_url, 1, instr(l.target_url, '#') - 1)
                                            ELSE l.target_url END)
          WHERE l.is_internal = 1
          ${hasRs ? `UNION
          SELECT l.target_key urlKey, l.source_key
          FROM links l JOIN redirect_sources rs ON rs.url_key = l.target_key
          WHERE l.is_internal = 1 AND rs.final_key IS NOT rs.url_key` : ''}
        )
        GROUP BY urlKey`).map(r => ({ urlKey: r.urlKey, evidence: { linkingPages: r.sources } }));
    },
    generateFix: linksToRedirectsFix,
  },
  {
    id: 'missing-structured-data', category: 'schema', severity: 'low', labels: ['D'], certainty: 1, effortBase: 5, fixType: 'per-page',
    title: 'No structured data', fix: 'Add relevant JSON-LD (Article, Product, Organization…).',
    // Only "no structured data" if there's no JSON-LD AND no Microdata/RDFa either — else a
    // page using valid Microdata (common on older themes) is falsely flagged.
    run: (c) => rows(c, `SELECT url_key urlKey FROM pages WHERE status_code=200 AND indexable=1 AND (json_ld IS NULL OR json_ld='') AND COALESCE(has_microdata,0)=0 AND COALESCE(has_rdfa,0)=0`).map(r => ({ urlKey: r.urlKey, evidence: {} })),
    generateFix: jsonLdFix,
  },
  // ── Schema validation (validate captured json_ld vs maintained Rich-Results map) ──
  {
    id: 'invalid-schema', category: 'schema', severity: 'high', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Invalid structured data', fix: 'Fix the JSON-LD so each block parses and carries @context (https://schema.org) + a valid @type.',
    run: (c) => schemaFindings(c, ['parse', 'context', 'type']),
    generateFix: schemaIssuesFix,
  },
  {
    id: 'missing-required-fields', category: 'schema', severity: 'med', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Structured data missing required fields', fix: 'Add the Google-required properties for the detected schema type (cited per finding).',
    run: (c) => schemaFindings(c, ['required']),
    generateFix: schemaIssuesFix,
  },
  {
    id: 'schema-value-errors', category: 'schema', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Structured-data value errors', fix: 'Use absolute, indexable image/URL values and ISO-8601 dates in JSON-LD.',
    run: (c) => schemaFindings(c, ['value']),
  },
  {
    id: 'forbidden-schema', category: 'schema', severity: 'low', labels: ['D', 'N'], certainty: 0.7, effortBase: 1, fixType: 'per-page',
    title: 'Markup for a Google result that no longer exists', fix: 'Nothing to gain here: Google stopped showing FAQ results on 7 May 2026 and How-to results in September 2023. Remove the markup when you next edit the template, and do not add more.',
    run: (c) => schemaFindings(c, ['forbidden']),
  },
  {
    id: 'missing-viewport', category: 'onpage', severity: 'med', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'global',
    title: 'Missing viewport meta (mobile)', fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.',
    run: (c) => rows(c, `SELECT url_key urlKey FROM pages WHERE status_code=200 AND ${HTML_CT} AND (viewport IS NULL OR viewport='')`).map(r => ({ urlKey: r.urlKey, evidence: {} })),
  },
  {
    id: 'keyword-cannibalisation', most: 40, category: 'merged', severity: 'high', labels: ['G'], certainty: 1, effortBase: 5, fixType: 'per-page',
    title: 'Keyword cannibalisation', fix: 'Consolidate or differentiate - multiple URLs compete for one query.',
    // A URL only "competes" if it ranks for the query (impression-weighted pos < 20) AND holds a
    // non-trivial share of the leader's impressions — ≥10% of the leader OR ≥500 impressions in its
    // own right, and ≥10 impressions minimum. Without that floor, incidental long-tail appearances
    // (a page picking up 1–7 impressions for the query) counted as competitors: e.g. "best vr headset"
    // reported 10 URLs when ONE page held 59,570 impressions at pos 1.1 and the other nine had 1–7
    // each — not cannibalisation, Google had decided. The absolute ≥500 backstop keeps a genuine
    // mid-volume rival under a dominant leader (e.g. 60k leader + a real 4k second page = 6.7%, below
    // the 10% bar) from being silently dropped. We also exclude "dominance" where the best pages both
    // sit at pos 1–2 (indented/double results are good). Branded queries are dropped via brandExcl.
    run: (c) => {
      if (!c.gscMaxDate) return [];
      const flagged = rows(c, `
        WITH per_page AS (
          SELECT query, page_key, SUM(clicks) clicks, SUM(impressions) impressions,
                 SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0) pos
          FROM gsc_rows
          WHERE query IS NOT NULL AND page_key IS NOT NULL AND ${win(c.gscMaxDate)} ${brandExcl(c)}
          GROUP BY query, page_key
          HAVING pos < 20 AND SUM(impressions) >= 10
        ),
        ranked AS (SELECT *, MAX(impressions) OVER (PARTITION BY query) topImpr FROM per_page),
        competing AS (SELECT * FROM ranked WHERE impressions >= topImpr * 0.1 OR impressions >= 500)
        SELECT query, COUNT(*) urls, SUM(clicks) clicks, SUM(impressions) impressions, MIN(pos) bestPos, MAX(pos) worstPos,
               GROUP_CONCAT(page_key, char(31)) pk, GROUP_CONCAT(CAST(ROUND(impressions) AS INT), char(31)) im, GROUP_CONCAT(ROUND(pos,1), char(31)) ps
        FROM competing GROUP BY query
        HAVING COUNT(*) >= 2 AND SUM(impressions) >= 50 AND NOT (MAX(pos) <= 2)
        ORDER BY impressions DESC, query`);
      const titleOf = c.db.prepare('SELECT title FROM pages WHERE url_key = ?');
      // The search's own figures are Google's: added up, one results page counted once for each page of ours on it.
      const overall = queryTotals(c.db, c.gscMaxDate, 28);
      return flagged.map(r => {
        const all = overall?.(r.query);
        const keys = String(r.pk || '').split('\x1f'), imps = String(r.im || '').split('\x1f'), poss = String(r.ps || '').split('\x1f');
        const items = keys.map((u, i) => ({ url: u, impressions: Number(imps[i]) || 0, position: Number(poss[i]) || 0, title: (titleOf.get(u) as { title?: string } | undefined)?.title ?? null }))
          .sort((a, b) => b.impressions - a.impressions);
        // Differentiation signal: do the top-2 competing pages share significant title terms beyond the
        // query itself? If not (and both are titled), they're likely intentionally distinct pages (e.g.
        // pairwise comparisons), not true duplicates competing for one intent — annotate, don't suppress.
        const q = new Set(terms(r.query));
        const sig = items.slice(0, 2).map(it => terms(it.title ?? '').filter((w: string) => !q.has(w)));
        const differentiated = sig.length === 2 && items[0].title != null && items[1].title != null
          && sig[0].filter((w: string) => sig[1].includes(w)).length < 2;
        const ev: Record<string, unknown> = {
          query: r.query, competingUrls: r.urls, clicks: all?.clicks ?? r.clicks, impressions: all?.impressions ?? r.impressions,
          positions: `${Math.round(r.bestPos * 10) / 10}–${Math.round(r.worstPos * 10) / 10}`,
          urls: items.slice(0, 4).map(it => ({ url: it.url, impressions: it.impressions, position: it.position, title: it.title })),
        };
        if (differentiated) ev.note = 'competing URLs have distinct titles - likely intentional differentiation (e.g. pairwise comparisons), not true cannibalisation; verify before consolidating';
        return { urlKey: null, evidence: ev };
      });
    },
  },
  {
    id: 'ctr-below-expected', category: 'merged', severity: 'high', labels: ['G'], certainty: 1, effortBase: 3, fixType: 'per-page', stakeModel: 'ctr-gap',
    title: 'CTR far below position-expected', fix: 'Rewrite title/meta - ranking well but under-clicked (snippet opportunity).',
    // High-confidence floor: ≥500 impressions/28d. A title/meta rewrite (HIGH, ~3h) is only
    // worth flagging where the snippet earns enough visibility for a CTR lift to pay back — a
    // 100-impression page at 1% vs 3% expected is a 2-clicks gap, not a HIGH issue.
    run: (c) => { let ai: ReturnType<typeof aiByPage> | undefined; return c.gscMaxDate ? rows(c, `SELECT page_key urlKey, SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0) position, SUM(clicks) clicks, SUM(impressions) impressions FROM ${PT(c, 28)} WHERE page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY page_key HAVING SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0) <= 10 AND SUM(impressions) >= 500`)
      .map(r => { const ctr = r.clicks / r.impressions; const rates = c.rates ?? PUBLISHED, exp = rates.at(r.position, rates.groupOf(r.urlKey)); return { urlKey: r.urlKey, ctr, exp, position: r.position, impressions: r.impressions, clicks: r.clicks }; })
      // Fewer than five clicks expected: a shortfall there is chance.
      .filter(x => x.ctr < x.exp * 0.5 && x.impressions * x.exp >= MIN_EXPECTED_CLICKS)
      .map((x, _i, all) => {
        if (ai === undefined) ai = all.length ? aiByPage(c.db, c.gscMaxDate!, 28) : null;
        const ev: Record<string, unknown> = { position: Math.round(x.position * 10) / 10, ctr: Math.round(x.ctr * 1000) / 10 + '%', expectedCtr: Math.round(x.exp * 1000) / 10 + '%', impressions: x.impressions, ...(c.rates?.source === 'own' ? { usualFrom: `your own results in this place, last 90 days${c.rates.groupOf(x.urlKey) == null ? '' : ", on pages Google's AI shows about as often"}` } : {}) };
        // Google's AI features show a page without sending many clicks. Say how much of this gap they are,
        // so a page that loses its clicks there isn't handed a title rewrite as the whole answer.
        const g = ai?.get(x.urlKey);
        if (g && g.webImpressions > 0) {
          const pct1 = (n: number, d: number): string => `${Math.round(n / d * 1000) / 10}%`;
          const share = g.impressions / g.webImpressions, rest = g.webImpressions - g.impressions;
          ev.shareShownInGoogleAi = `${Math.round(share * 100)}%`;
          if (g.impressions) ev.ctrInGoogleAi = pct1(g.clicks, g.impressions);
          if (rest > 0) ev.ctrOutsideGoogleAi = pct1(g.webClicks - g.clicks, rest);
          if (share >= 0.4) ev.note = "a large share of this page's impressions are in Google's AI features, which send few clicks: judge the title and description on the click-through rate outside them";
        }
        // Extreme case: near-zero CTR at a strong position isn't a title problem — a SERP feature
        // (image/video/AI overview) or navigational intent is taking the clicks. Different fix.
        if (!ev.note && x.position <= 5 && x.ctr < x.exp * 0.15) ev.note = 'near-zero CTR for the position - likely a SERP feature or navigational intent taking the clicks; check the live SERP before rewriting the title/meta';
        return { urlKey: x.urlKey, evidence: ev };
      }) : []; },
  },
  // ── Period-over-period (GSC history by date) — the trend questions SEOs live in ──
  {
    id: 'traffic-decay', most: 40, collected: PAGE_WINDOWS, category: 'merged', severity: 'high', labels: ['G'], certainty: 1, effortBase: 5, fixType: 'per-page', stakeModel: 'lost-clicks',
    title: 'Page losing clicks (period-over-period)', fix: 'Refresh and expand the content, and check for lost rankings - this page’s Search Console clicks fell sharply against the previous 28 days.',
    run: (c) => (!c.gscMaxDate || spanDays(c) < 56 || PAGE_WINDOWS(c)) ? [] : rows(c, `
      WITH cur AS (SELECT page_key, SUM(clicks) c, SUM(impressions) i, SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0) pos
                   FROM ${PT(c, 56)} WHERE page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY page_key),
           prev AS (SELECT page_key, SUM(clicks) c FROM ${PT(c, 56)} WHERE page_key IS NOT NULL AND ${winPrev(c.gscMaxDate)} GROUP BY page_key)
      SELECT prev.page_key url, prev.c prevC, COALESCE(cur.c,0) curC, COALESCE(cur.i,0) curI, cur.pos pos
      FROM prev LEFT JOIN cur ON cur.page_key=prev.page_key
      WHERE prev.c >= 30 AND COALESCE(cur.c,0) < prev.c * 0.6
      ORDER BY (prev.c - COALESCE(cur.c,0)) DESC, prev.page_key`)
      // page_key IS a url_key — carry it in the joinable column, not just evidence.
      .map(r => ({ urlKey: r.url, evidence: { url: r.url, previousClicks: r.prevC, currentClicks: r.curC, clicksLost: r.prevC - r.curC, dropPercent: Math.round((1 - r.curC / r.prevC) * 100) + '%', clicks: r.prevC - r.curC, impressions: r.curI, position: r.pos == null ? null : Math.round(r.pos * 10) / 10 } })),
  },
  {
    id: 'lost-queries', most: 40, collected: SEARCH_WINDOWS, category: 'merged', severity: 'med', labels: ['G'], certainty: 1, effortBase: 5, fixType: 'per-page',
    title: 'Query dropped out of rankings', fix: 'This query drove clicks in the previous 28 days, and Google now hardly shows you for it - find the page that ranked, check for de-indexing or lost rankings, and win it back.',
    run: (c) => (!c.gscMaxDate || spanDays(c) < 56 || SEARCH_WINDOWS(c)) ? [] : rows(c, `
      WITH cur AS (SELECT query, SUM(clicks) c, SUM(impressions) i FROM ${QT(c)} WHERE query IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY query),
           prev AS (SELECT query, SUM(clicks) c, SUM(impressions) i FROM ${QT(c)} WHERE query IS NOT NULL AND ${winPrev(c.gscMaxDate)} GROUP BY query)
      SELECT prev.query query, prev.c prevC, prev.i prevI, COALESCE(cur.i,0) curI FROM prev LEFT JOIN cur ON cur.query=prev.query
      WHERE prev.c >= 10 AND COALESCE(cur.c,0)=0 AND COALESCE(cur.i,0) <= prev.i * ${GONE_SHARE}
      ORDER BY prev.c DESC, prev.query`)
      .map(r => ({ urlKey: null, evidence: { query: r.query, previousClicks: r.prevC, currentClicks: 0, previousImpressions: r.prevI, currentImpressions: r.curI, clicks: r.prevC, impressions: r.prevI } })),
  },
  {
    id: 'position-slipping', most: 40, collected: SEARCH_WINDOWS, category: 'merged', severity: 'high', labels: ['G'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Page-1 ranking slipping', fix: 'The average position for this search worsened by 3 or more places against the previous 28 days, from page one. The page named is the one Google shows most for it - find out why it lost ground before the clicks follow.',
    // Measured on Google's totals per search: its best place on each results page, so a second page of ours
    // at #30 changes nothing. Without them it is measured per (query, page): added up per query, a second
    // page starting to show at #30 dragged the query's average from 3 to 13 while the ranking page
    // never moved; and one prior impression at #2 against 150 now at #6 read as a 4-place slip.
    // Either way with real impressions in BOTH windows.
    run: (c) => {
      if (!c.gscMaxDate || spanDays(c) < 56 || SEARCH_WINDOWS(c)) return [];
      const lead = leadingPage(c), src = queryRowsFor(c.db, c.gscMaxDate, QUERY_BASIS_DAYS);
      const slipped = src.source === 'query-totals' ? rows(c, `
      WITH cur AS (SELECT query, SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0) pos, SUM(impressions) i, SUM(clicks) c
                   FROM ${src.table} WHERE ${win(c.gscMaxDate)} GROUP BY query HAVING SUM(impressions) >= 100),
           prev AS (SELECT query, SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0) pos, SUM(impressions) i
                    FROM ${src.table} WHERE ${winPrev(c.gscMaxDate)} GROUP BY query HAVING SUM(impressions) >= 100)
      SELECT cur.query query, prev.pos prevPos, prev.i prevI, cur.pos curPos, cur.i i, cur.c c
      FROM cur JOIN prev ON prev.query = cur.query
      WHERE prev.pos <= 10 AND cur.pos - prev.pos >= 3
      ORDER BY (cur.pos - prev.pos) * cur.i DESC, cur.query`).map(r => ({ ...r, page: lead(r.query) })) : rows(c, `
      WITH cur AS (SELECT query, page_key, SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0) pos, SUM(impressions) i, SUM(clicks) c
                   FROM gsc_rows WHERE query IS NOT NULL AND page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY query, page_key HAVING SUM(impressions) >= 100),
           prev AS (SELECT query, page_key, SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0) pos, SUM(impressions) i
                    FROM gsc_rows WHERE query IS NOT NULL AND page_key IS NOT NULL AND ${winPrev(c.gscMaxDate)} GROUP BY query, page_key HAVING SUM(impressions) >= 100)
      SELECT cur.query query, cur.page_key page, prev.pos prevPos, prev.i prevI, cur.pos curPos, cur.i i, cur.c c
      FROM cur JOIN prev ON prev.query = cur.query AND prev.page_key = cur.page_key
      WHERE prev.pos <= 10 AND cur.pos - prev.pos >= 3
      ORDER BY (cur.pos - prev.pos) * cur.i DESC, cur.query, cur.page_key`);
      return slipped.map(r => ({ urlKey: null, evidence: { query: r.query, page: r.page, previousPosition: Math.round(r.prevPos * 10) / 10, currentPosition: Math.round(r.curPos * 10) / 10, slippedBy: Math.round((r.curPos - r.prevPos) * 10) / 10, previousImpressions: r.prevI, impressions: r.i, clicks: r.c, position: Math.round(r.curPos * 10) / 10 } }));
    },
  },
  {
    id: 'index-bloat', category: 'indexation', severity: 'med', labels: ['D', 'G'], certainty: 1, effortBase: 5, fixType: 'per-page',
    title: 'Indexable page with no impressions in 90 days (dormant)', fix: 'This page is indexable but has earned no Search Console impressions in the last 90 days. Dormant is not the same as bad: first check whether it is seasonal, brand-new, or was visible before the window. Then choose: refresh and re-target it (the first choice when it carries internal authority, the ipr figure), merge it into a stronger page with a 301, or noindex it only if it has no purpose for readers. Pruning a published article on this signal alone is not recommended.',
    run: (c) => (!c.gscMaxDate || spanDays(c) < 90) ? [] : rows(c, `SELECT url_key urlKey, ipr FROM pages WHERE status_code=200 AND indexable=1 AND ${HTML_CT} AND COALESCE(click_depth, 999) >= 1 AND url_key NOT IN (SELECT DISTINCT page_key FROM ${PT(c, 90)} WHERE page_key IS NOT NULL AND date <= '${c.gscMaxDate}' AND date > date('${c.gscMaxDate}','-90 days') AND impressions > 0) ORDER BY ipr DESC, url_key`).map(r => ({ urlKey: r.urlKey, evidence: { note: 'indexable but zero impressions in 90 days', ipr: Math.round(r.ipr), ...(r.ipr >= 40 ? { advice: 'high internal authority: refresh or merge rather than prune' } : {}) } })),
  },
  // ── On-page parity (crawl-only, deterministic) ──
  {
    id: 'duplicate-meta-description', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Duplicate meta description', fix: 'Give each indexable page a unique meta description.',
    run: (c) => rows(c, `SELECT url_key urlKey, meta_description md FROM pages WHERE status_code=200 AND indexable=1 AND ${notPagination()} AND meta_description IS NOT NULL AND TRIM(meta_description)!='' AND LOWER(TRIM(meta_description)) IN (SELECT LOWER(TRIM(meta_description)) FROM pages WHERE status_code=200 AND indexable=1 AND ${notPagination()} AND meta_description IS NOT NULL AND TRIM(meta_description)!='' GROUP BY LOWER(TRIM(meta_description)) HAVING COUNT(*)>1)`).map(r => ({ urlKey: r.urlKey, evidence: { metaDescription: r.md } })),
  },
  {
    id: 'title-h1-mismatch', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Title and H1 share no significant words', fix: 'Align the <title> and <h1> - they currently have no significant words in common, which blurs the page’s topic signal.',
    run: (c) => rows(c, `SELECT url_key urlKey, title, h1 FROM pages WHERE status_code=200 AND indexable=1 AND title IS NOT NULL AND TRIM(title)!='' AND h1 IS NOT NULL AND TRIM(h1)!=''`)
      .filter(r => { const tt = terms(r.title), th = terms(r.h1); if (tt.length < 2 || th.length < 2) return false; const set = new Set(th); return !tt.some(w => set.has(w)); })
      .map(r => ({ urlKey: r.urlKey, evidence: { title: r.title, h1: r.h1 } })),
  },
  {
    id: 'rising-pages', most: 25, collected: PAGE_WINDOWS, category: 'merged', severity: 'low', labels: ['G'], certainty: 1, effortBase: 2, fixType: 'per-page',
    title: 'Page gaining clicks fast (double down)', fix: 'Clicks jumped vs the previous 28 days - reinforce it with internal links and related content while the momentum is there.',
    run: (c) => (!c.gscMaxDate || spanDays(c) < 56 || PAGE_WINDOWS(c)) ? [] : rows(c, `
      WITH cur AS (SELECT page_key, SUM(clicks) c, SUM(impressions) i, SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0) pos FROM ${PT(c, 56)} WHERE page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY page_key),
           prev AS (SELECT page_key, SUM(clicks) c FROM ${PT(c, 56)} WHERE page_key IS NOT NULL AND ${winPrev(c.gscMaxDate)} GROUP BY page_key)
      SELECT cur.page_key url, COALESCE(prev.c,0) prevC, cur.c curC, cur.i curI, COALESCE(cur.pos,10) pos
      FROM cur LEFT JOIN prev ON prev.page_key=cur.page_key
      WHERE cur.c >= 30 AND cur.c >= COALESCE(prev.c,0) * 1.5
      ORDER BY (cur.c - COALESCE(prev.c,0)) DESC, cur.page_key`)
      .map(r => ({ urlKey: r.url, evidence: { url: r.url, previousClicks: r.prevC, currentClicks: r.curC, clicksGained: r.curC - r.prevC, clicks: r.curC, impressions: r.curI, position: Math.round(r.pos * 10) / 10 } })),
  },
  {
    id: 'traffic-to-dead-url', category: 'merged', severity: 'high', labels: ['D', 'G'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Search traffic to a dead (non-200) URL', fix: 'Google still sends clicks/impressions to this URL but the crawl returns a 4xx/5xx - recover the page or 301 it to the best live equivalent so the demand isn’t lost. (The "directive contradicts reality" join: you rank for a page that no longer works.)',
    run: (c) => c.gscMaxDate ? rows(c, `SELECT p.url_key urlKey, p.status_code st, SUM(sa.clicks) clicks, SUM(sa.impressions) impressions FROM pages p JOIN ${PT(c, 28)} sa ON sa.page_key=p.url_key WHERE p.status_code >= 400 AND sa.${win(c.gscMaxDate)} GROUP BY p.url_key HAVING SUM(sa.impressions) >= 10 ORDER BY clicks DESC, impressions DESC, p.url_key`)
      .map(r => ({ urlKey: r.urlKey, evidence: { status: r.st, clicks: r.clicks, impressions: r.impressions, note: `HTTP ${r.st} but still earning search traffic` } })) : [],
  },
  {
    id: 'impressions-rising-clicks-flat', most: 40, collected: PAGE_WINDOWS, category: 'merged', severity: 'high', labels: ['G'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Impressions rising but clicks flat (CTR erosion)', fix: 'Google is showing this page MORE than it used to, yet you’re not winning more clicks - a stale title/meta, or a SERP feature (AI overview, snippet, pack) is taking them. Rewrite the snippet or target the feature.',
    run: (c) => (!c.gscMaxDate || spanDays(c) < 56 || PAGE_WINDOWS(c)) ? [] : rows(c, `
      WITH cur AS (SELECT page_key, SUM(clicks) c, SUM(impressions) i, SUM(position*impressions)*1.0/NULLIF(SUM(impressions),0) pos FROM ${PT(c, 56)} WHERE page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY page_key),
           prev AS (SELECT page_key, SUM(clicks) c, SUM(impressions) i FROM ${PT(c, 56)} WHERE page_key IS NOT NULL AND ${winPrev(c.gscMaxDate)} GROUP BY page_key)
      SELECT cur.page_key url, prev.i prevImpr, cur.i curImpr, prev.c prevClicks, cur.c curClicks, cur.pos pos
      FROM cur JOIN prev ON prev.page_key=cur.page_key
      WHERE prev.i >= 200 AND cur.i >= prev.i * 1.3 AND cur.c <= prev.c
      ORDER BY (cur.i - prev.i) DESC, cur.page_key`)
      .map(r => ({ urlKey: r.url, evidence: { url: r.url, previousImpressions: r.prevImpr, currentImpressions: r.curImpr, impressionsChange: '+' + Math.round((r.curImpr / r.prevImpr - 1) * 100) + '%', previousClicks: r.prevClicks, currentClicks: r.curClicks, impressions: r.curImpr, clicks: r.curClicks, position: Math.round(r.pos * 10) / 10 } })),
  },
  {
    id: 'h1-missing-top-query', category: 'merged', severity: 'med', labels: ['D', 'G'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Top query missing from the H1', fix: 'Work the page’s top-performing query into the <h1> - it ranks for this term but the main heading doesn’t mention it.',
    run: (c) => {
      if (!c.gscMaxDate) return [];
      const r = rows(c, `SELECT s.page_key urlKey, s.query query, s.impr impressions, p.h1 h1 FROM
        (SELECT page_key, query, SUM(impressions) impr, ROW_NUMBER() OVER (PARTITION BY page_key ORDER BY SUM(impressions) DESC) rn
         FROM gsc_rows WHERE query IS NOT NULL AND page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY page_key, query) s
        JOIN pages p ON p.url_key = s.page_key
        WHERE s.rn = 1 AND p.indexable = 1 AND p.h1 IS NOT NULL AND p.h1 != '' AND s.impr >= 100`);
      return r.filter(x => { const q = terms(x.query); return q.length > 0 && !q.some(w => titleHasTerm(x.h1, w)); })
        .map(x => ({ urlKey: x.urlKey, evidence: { topQuery: x.query, impressions: x.impressions, h1: x.h1 } }));
    },
  },
  // ── Content cluster (AI-era / RAG layer): exploit the chunked body text captured at crawl ──
  {
    id: 'body-missing-top-query', category: 'merged', severity: 'med', labels: ['D', 'G'], certainty: 1, effortBase: 5, fixType: 'per-page',
    title: 'Top query missing from the page body', fix: 'The page ranks for this query yet its terms appear nowhere - not the title, H1, or body copy. Add a section that actually covers the topic; if it can’t, the page is too thin to hold the ranking and a stronger page should target it.',
    run: (c) => {
      if (!c.gscMaxDate) return [];
      const r = rows(c, `SELECT s.page_key urlKey, s.query query, s.impr impressions, p.title title, p.h1 h1, p.body_chunks bc FROM
        (SELECT page_key, query, SUM(impressions) impr, ROW_NUMBER() OVER (PARTITION BY page_key ORDER BY SUM(impressions) DESC) rn
         FROM gsc_rows WHERE query IS NOT NULL AND page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY page_key, query) s
        JOIN pages p ON p.url_key = s.page_key
        WHERE s.rn = 1 AND p.indexable = 1 AND p.body_chunks IS NOT NULL AND s.impr >= 100`);
      return r.filter(x => {
        const q = terms(x.query); if (!q.length) return false;
        let body = `${x.title || ''} ${x.h1 || ''}`;
        let chunks: any[] = [];
        try { chunks = JSON.parse(x.bc); } catch { /* skip */ }
        for (const ch of chunks) body += ` ${ch.heading || ''} ${ch.text || ''}`;
        if (textCut(chunks)) return false; // the terms may be in the part not stored
        return !q.some((w: string) => titleHasTerm(body, w)); // none of the query's terms appear on the page
      }).map(x => ({ urlKey: x.urlKey, evidence: { topQuery: x.query, impressions: x.impressions, note: 'query terms absent from title, H1 and body' } }));
    },
  },
  {
    id: 'poor-chunkability', category: 'content', severity: 'low', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Long text with no subheadings', fix: 'Add subheadings (h2/h3) where the subject changes, so readers can scan the page and find their answer. This is for readers: Google does not ask for content cut into small pieces for AI.',
    run: (c) => {
      const out: RawFinding[] = [];
      for (const x of iterRows(c, `SELECT url_key urlKey, word_count wc, body_chunks bc FROM pages WHERE status_code=200 AND indexable=1 AND ${HTML_CT} AND word_count >= 400 AND body_chunks IS NOT NULL`)) {
        let headed: number; try { headed = (JSON.parse(x.bc) as any[]).filter((k: any) => k.heading && k.level >= 2).length; } catch { continue; }
        if (headed <= 1) out.push({ urlKey: x.urlKey, evidence: { wordCount: x.wc, note: '400+ words with ≤1 subheading - one undifferentiated block' } });
      }
      return out;
    },
  },
  {
    id: 'rag-answer-gap', category: 'merged', severity: 'med', labels: ['G', 'N'], certainty: 0.6, effortBase: 5, fixType: 'per-page',
    title: 'No single passage answers the top query', fix: 'The page contains the query’s terms but scattered across sections - no one section holds them together, so a reader has to piece the answer together. Add a short passage that answers the query directly. Not a Google requirement. (Heuristic - confirm the query’s intent first.)',
    run: (c) => {
      if (!c.gscMaxDate) return [];
      const r = rows(c, `SELECT s.page_key urlKey, s.query query, s.impr impressions, p.title title, p.body_chunks bc FROM
        (SELECT page_key, query, SUM(impressions) impr, ROW_NUMBER() OVER (PARTITION BY page_key ORDER BY SUM(impressions) DESC) rn
         FROM gsc_rows WHERE query IS NOT NULL AND page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY page_key, query) s
        JOIN pages p ON p.url_key = s.page_key
        WHERE s.rn = 1 AND p.indexable = 1 AND p.body_chunks IS NOT NULL AND s.impr >= 200`);
      return r.filter(x => {
        const q = terms(x.query); if (q.length < 2) return false; // only multi-term queries can be "scattered"
        let chunks: any[]; try { chunks = JSON.parse(x.bc); } catch { return false; }
        const whole = `${x.title || ''} ${chunks.map(ch => `${ch.heading || ''} ${ch.text || ''}`).join(' ')}`;
        if (!q.every((w: string) => titleHasTerm(whole, w))) return false;             // page must contain all terms (else it's body-missing)
        if (textCut(chunks)) return false; // the passage may be in the part not stored
        return !chunks.some(ch => { const h = `${ch.heading || ''} ${ch.text || ''}`; return q.every((w: string) => titleHasTerm(h, w)); }); // but no single chunk does
      }).map(x => ({ urlKey: x.urlKey, evidence: { topQuery: x.query, impressions: x.impressions, note: 'terms present but never together in one passage' } }));
    },
  },
  {
    id: 'low-extractability', category: 'content', severity: 'low', labels: ['D', 'N'], certainty: 0.5, effortBase: 3, fixType: 'per-page',
    title: 'Sections that do not say what they are about', fix: 'Half or more of this page’s sections open with “it / this / they / there…” without naming the subject, which is hard to follow for a reader who lands mid-page. Name the subject in the first sentence of key sections. Not a Google requirement. (Heuristic.)',
    run: (c) => {
      const out: { urlKey: string | null; evidence: Record<string, unknown> }[] = [];
      const PRON = /^(it|this|that|these|those|they|he|she|there|here|such|one)\b/i;
      for (const x of iterRows(c, `SELECT url_key urlKey, body_chunks bc FROM pages WHERE status_code=200 AND indexable=1 AND word_count >= 400 AND body_chunks IS NOT NULL`)) {
        let chunks: any[]; try { chunks = JSON.parse(x.bc); } catch { continue; }
        const bodied = chunks.filter((k: any) => k.text && k.text.length > 60);
        if (bodied.length < 3) continue;
        const dep = bodied.filter((k: any) => PRON.test(String(k.text).trim())).length;
        if (dep / bodied.length >= 0.5) out.push({ urlKey: x.urlKey, evidence: { dependentSections: dep, totalSections: bodied.length, note: `${Math.round(dep / bodied.length * 100)}% of sections open context-dependent` } });
      }
      return out;
    },
  },
  {
    // Do the links agree with the ranking? Google leans on internal anchors to
    // understand a page's topic — if the IN-CONTENT inbound anchors never mention the query the page
    // actually ranks for, that's an incoherent internal signal. Guard against boilerplate FPs by using
    // ONLY placement='body' anchors (nav/footer/aside excluded) and requiring ≥3 of them.
    id: 'anchor-text-incoherent', category: 'merged', severity: 'med', labels: ['D', 'G'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Internal anchors don’t mention the page’s top query', fix: 'The in-content internal links pointing at this page never use its top-ranking query in their anchor text - and Google leans on internal anchors to understand what a page is about. Re-anchor the key internal links with descriptive, query-relevant text instead of generic “read more” / brand-only labels.',
    run: (c) => {
      if (!c.gscMaxDate) return [];
      const top = rows(c, `SELECT s.page_key urlKey, s.query query, s.impr impressions FROM
        (SELECT page_key, query, SUM(impressions) impr, ROW_NUMBER() OVER (PARTITION BY page_key ORDER BY SUM(impressions) DESC) rn
         FROM gsc_rows WHERE query IS NOT NULL AND page_key IS NOT NULL AND ${win(c.gscMaxDate)} ${brandExcl(c)} GROUP BY page_key, query) s
        JOIN pages p ON p.url_key = s.page_key
        WHERE s.rn = 1 AND p.indexable = 1 AND s.impr >= 100`);
      // Pool only GENUINE editorial anchors. "Chrome" (nav/footer/breadcrumb/CTA) is detected
      // STRUCTURALLY, not via an English word-list: an anchor text reused across a large share of
      // the site's pages is templated boilerplate — e.g. a shop homepage's thousands of inbound "Home"
      // breadcrumb links — and that holds in any language ("Startseite", "Accueil"…). We also drop
      // self-links and anchors with no letters ("(0)", page numbers, arrows). Editorial in-content
      // anchors recur on only a handful of pages, so they survive.
      const anchors = new Map<string, { pool: string; n: number }>();
      for (const a of rows(c, `
        WITH body_anchors AS (
          SELECT target_key, anchor_text, source_key, LOWER(TRIM(anchor_text)) atext
          FROM links
          WHERE is_internal = 1 AND placement = 'body' AND source_key <> target_key
            AND anchor_text IS NOT NULL AND TRIM(anchor_text) != '' AND LOWER(TRIM(anchor_text)) GLOB '*[a-z]*'
        ),
        templated AS (
          SELECT atext FROM body_anchors GROUP BY atext
          HAVING COUNT(DISTINCT source_key) > MAX(20, (SELECT COUNT(*) FROM pages WHERE status_code = 200 AND ${HTML_CT}) * 0.15)
        )
        SELECT target_key tk, GROUP_CONCAT(anchor_text, ' ') pool, COUNT(*) n
        FROM body_anchors
        WHERE atext NOT IN (SELECT atext FROM templated)
        GROUP BY target_key`)) anchors.set(a.tk, { pool: a.pool, n: a.n });
      return top.filter(x => {
        const a = anchors.get(x.urlKey); if (!a || a.n < 3) return false;     // need enough genuine in-content inbound links to judge
        const q = terms(x.query); return q.length > 0 && !q.some((w: string) => titleHasTerm(a.pool, w));
      }).map(x => { const a = anchors.get(x.urlKey)!; return { urlKey: x.urlKey, evidence: { topQuery: x.query, impressions: x.impressions, inboundInContentLinks: a.n } }; });
    },
  },
  {
    // The "RAG snippetability" test. A local cross-encoder (the kind AI search uses to re-rank) scored
    // every chunk against the page's top query; we persisted the single best-passage score. A low max
    // means no dense, extractable answer anywhere on the page — it will lose in AI/passage search even
    // if it keyword-matches. Model-derived (not deterministic truth) → N label, includeJudgement-gated.
    // Requires `score_passages` to have run (like CWV needs page_lighthouse).
    id: 'weak-passage-answer', category: 'merged', severity: 'high', labels: ['G', 'N'], certainty: 0.8, effortBase: 5, fixType: 'per-page',
    title: 'No passage clearly answers the top query', fix: 'A local neural reranker found no single passage on this page that confidently answers its top query - the page covers the topic but never answers it plainly. Add a heading that states the question and a short, direct answer. The score is our own model’s, not Google’s. Run `score_passages` to (re)populate.',
    collected: needsRows('pages', 'no passage scores. Run score_passages.', 'max_passage_score IS NOT NULL'),
    run: (c) => rows(c, `SELECT url_key urlKey, max_passage_score mps, max_passage_query q, max_passage_impr impr FROM pages
      WHERE indexable=1 AND max_passage_score IS NOT NULL AND max_passage_score < 3`)
      .map(x => ({ urlKey: x.urlKey, evidence: { topQuery: x.q, maxPassageScore: x.mps, impressions: x.impr ?? 0, note: 'best passage scores below the reranker confidence threshold' } })),
  },
  {
    // Search weights the opening heavily and AI answers front-load. If the ranking query's
    // terms are present LATER in the page but absent from the opening (~first 2 chunks / ~200 words),
    // the answer is buried. (body-missing-top-query handles total absence; this is the buried case.)
    // Informational intent only — front-loading matters less for navigational/transactional queries.
    id: 'answer-not-front-loaded', category: 'merged', severity: 'med', labels: ['G', 'N'], certainty: 0.6, effortBase: 3, fixType: 'per-page',
    title: 'Answer to the ranking query is buried, not front-loaded', fix: 'The page covers its top query but the terms don’t appear up top (the intro / first section). Readers look for the answer first, so put a short, direct one in the opening section. (Heuristic - informational queries.)',
    run: (c) => {
      if (!c.gscMaxDate) return [];
      const INFO = /\b(how|what|why|when|which|who|guide|tutorial|best|vs|versus|is|are|does|do|can|should|tips|ideas|examples|meaning|definition|setup|settings)\b/i;
      const r = rows(c, `SELECT s.page_key urlKey, s.query query, s.impr impressions, p.title title, p.body_chunks bc FROM
        (SELECT page_key, query, SUM(impressions) impr, ROW_NUMBER() OVER (PARTITION BY page_key ORDER BY SUM(impressions) DESC) rn
         FROM gsc_rows WHERE query IS NOT NULL AND page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY page_key, query) s
        JOIN pages p ON p.url_key = s.page_key
        WHERE s.rn = 1 AND p.indexable = 1 AND p.body_chunks IS NOT NULL AND p.word_count >= 800 AND s.impr >= 100`);
      return r.filter(x => {
        if (!INFO.test(x.query)) return false;
        const q = terms(x.query); if (!q.length) return false;
        let chunks: any[]; try { chunks = JSON.parse(x.bc); } catch { return false; }
        const front = `${x.title || ''} ${chunks.slice(0, 2).map((k: any) => `${k.heading || ''} ${k.text || ''}`).join(' ')}`.slice(0, 1200);
        const whole = `${x.title || ''} ${chunks.map((k: any) => `${k.heading || ''} ${k.text || ''}`).join(' ')}`;
        return q.some((w: string) => titleHasTerm(whole, w)) && !q.some((w: string) => titleHasTerm(front, w));
      }).map(x => ({ urlKey: x.urlKey, evidence: { topQuery: x.query, impressions: x.impressions, note: 'query terms appear later in the page but not in the opening' } }));
    },
  },
  {
    // Density beats length: AI grounds ~370 words/page, diminishing past ~1,500. A very long
    // page with an over-long unbroken section grounds poorly — split it into focused, headed passages.
    id: 'content-bloat', category: 'content', severity: 'low', labels: ['D', 'N'], certainty: 0.6, effortBase: 5, fixType: 'per-page',
    title: 'Very long sections', fix: 'Sections on this page average more than 500 words. Add subheadings where the subject changes, or tighten the text, so readers can find each answer.',
    run: (c) => {
      const out: { urlKey: string | null; evidence: Record<string, unknown> }[] = [];
      // Use the real (uncapped) word_count ÷ number of headed sections — chunk TEXT is capped at
      // extraction, so we infer over-long sections from words-per-heading, not from chunk length.
      for (const x of iterRows(c, `SELECT url_key urlKey, word_count wc, body_chunks bc FROM pages WHERE status_code=200 AND indexable=1 AND ${HTML_CT} AND word_count >= 2500 AND body_chunks IS NOT NULL`)) {
        let chunks: any[]; try { chunks = JSON.parse(x.bc); } catch { continue; }
        const headed = chunks.filter((k: any) => k.heading && k.level >= 2).length;
        const wordsPerSection = Math.round(x.wc / Math.max(1, headed));
        if (wordsPerSection > 500) out.push({ urlKey: x.urlKey, evidence: { wordCount: x.wc, headedSections: headed, wordsPerSection, note: 'long page with sparse headings - sections average >500 words' } });
      }
      return out;
    },
  },
  {
    // Freshness that matters: a real update, not a new date. Year-on-year windows (negate seasonality
    // + zero-click-SERP CTR loss). Flag when the page hasn't been meaningfully re-dated in >12 months
    // AND clicks are down >25% YoY AND impressions down >15% YoY (impressions confirm ranking decay,
    // not just CTR). Needs ~13 months of GSC — guarded by spanDays so it stays silent on shallow syncs.
    id: 'stale-content', most: 40, category: 'merged', severity: 'med', labels: ['D', 'G'], certainty: 1, effortBase: 5, fixType: 'per-page', stakeModel: 'lost-clicks',
    title: 'Stale page declining year-on-year', fix: 'This page hasn’t been meaningfully updated in over a year and its Search Console clicks are down sharply versus the same period last year - refresh and expand the content (and honestly re-date it) to rebuild the freshness signal Google rewards.',
    run: (c) => {
      if (!c.gscMaxDate || spanDays(c) < 455) return []; // YoY window reaches back 455 days — anything less truncates the prior-year period
      if (!windowsHeld(c, PT(c, 455), 90, 365)) return [];
      const d = c.gscMaxDate;
      const out: { urlKey: string | null; evidence: Record<string, unknown> }[] = [];
      const rs = rows(c, `
        WITH cur AS (SELECT page_key, SUM(clicks) c, SUM(impressions) i FROM ${PT(c, 455)} WHERE page_key IS NOT NULL AND date <= '${d}' AND date > date('${d}','-90 days') GROUP BY page_key),
             py AS (SELECT page_key, SUM(clicks) c, SUM(impressions) i FROM ${PT(c, 455)} WHERE page_key IS NOT NULL AND date <= date('${d}','-365 days') AND date > date('${d}','-455 days') GROUP BY page_key)
        SELECT cur.page_key url, cur.c curC, cur.i curI, py.c pyC, py.i pyI, p.json_ld jl
        FROM cur JOIN py ON py.page_key = cur.page_key JOIN pages p ON p.url_key = cur.page_key
        WHERE p.indexable = 1 AND py.c >= 50 AND cur.c < py.c * 0.75 AND cur.i < py.i * 0.85
        ORDER BY (py.c - cur.c) DESC, cur.page_key`);
      for (const x of rs) {
        const dm = newestSchemaDate(x.jl); if (!dm) continue;
        const ageDays = (Date.parse(d) - Date.parse(dm)) / 86400000;
        if (!(ageDays >= 365)) continue; // only genuinely stale pages (>12 months since last schema date)
        out.push({ urlKey: x.url, evidence: { url: x.url, dateModified: dm.slice(0, 10), clicksYoY: `${x.pyC}→${x.curC} (-${Math.round((1 - x.curC / x.pyC) * 100)}%)`, impressionsYoY: `${x.pyI}→${x.curI}`, /* a month's worth of the 90 days lost: priority counts in months */ clicks: Math.round(((x.pyC - x.curC) * 28) / 90), impressions: x.pyI } });
      }
      return out;
    },
  },
  {
    id: 'high-ipr-no-traffic', most: 50, category: 'merged', severity: 'med', labels: ['D', 'G'], certainty: 1, effortBase: 5, fixType: 'per-page',
    title: 'Internal authority wasted on a no-traffic page', fix: 'High internal link equity (iPR) and Google does rank it (it earns impressions), yet it gets zero clicks - rewrite the title/snippet or improve the page, or repoint that authority to pages that convert it. (Requires impressions, so functional pages with no search demand are excluded.)',
    run: (c) => (!c.gscMaxDate || spanDays(c) < 90) ? [] : rows(c, `SELECT p.url_key urlKey, p.ipr ipr, p.inlink_count inl, SUM(sa.impressions) impressions
      FROM pages p JOIN ${PT(c, 90)} sa ON sa.page_key=p.url_key
      WHERE p.indexable=1 AND p.ipr >= 50 AND COALESCE(p.click_depth, 999) >= 1 AND sa.date <= '${c.gscMaxDate}' AND sa.date > date('${c.gscMaxDate}','-90 days')
      GROUP BY p.url_key HAVING SUM(sa.clicks)=0 AND SUM(sa.impressions) >= 100
      ORDER BY p.ipr DESC, p.url_key`).map(r => ({ urlKey: r.urlKey, evidence: { ipr: Math.round(r.ipr), inlinks: r.inl, impressions: r.impressions, clicks: 0, note: 'high internal authority + impressions, zero clicks in 90 days' } })),
  },
  {
    id: 'homepage-missing-org-schema', category: 'schema', severity: 'med', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'global',
    title: 'Homepage missing Organization / WebSite schema', fix: 'Add Organization (or LocalBusiness) and WebSite JSON-LD to the homepage - it tells Google the site name, logo and who is behind the site.',
    run: (c) => {
      const hp = homepageRow(c);
      if (!hp) return [];
      // Owned typed nodes, nested included (WebPage > mainEntity > Corporation, WebPage > isPartOf > WebSite),
      // matched across the whole Organization subtree case-insensitively. Third-party entities under
      // offers/brand/manufacturer/review don't count (schemaTypes.IDENTITY_EDGES).
      const presence = orgOrWebSitePresence(bothFormats(hp));
      if (presence === 'present') return [];
      const found = [...new Set(collectTypedNodes(bothFormats(hp)).flatMap(typesOf))].join(', ') || 'none';
      return [{ urlKey: hp.urlKey, evidence: presence === 'unknown'
        ? { found, truncated: true, note: 'the JSON-LD is too large to scan fully; no Organization-family or WebSite node in the part that was scanned - verify by hand' }
        : { found, note: 'no Organization-family or WebSite node owned by the homepage (nested nodes and subtypes checked; entities under offers/brand/review are third-party and not counted)' } }];
    },
  },
  {
    id: 'org-entity-incomplete', category: 'schema', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global',
    title: 'Organization schema missing logo, sameAs or contact details',
    fix: 'Complete the homepage Organization: add `logo` (an image URL), `sameAs` (the official social and directory profiles) and a contact route (`contactPoint`, `telephone` or `email`). These are what tie the markup to the brand entity and its knowledge panel.',
    run: (c) => {
      const hp = homepageRow(c);
      if (!hp) return [];
      const { nodes } = ownOrganizationNodes(bothFormats(hp));
      if (!nodes.length) return []; // no Organization at all: homepage-missing-org-schema covers it
      // A field counts if ANY own Organization node carries it - Yoast-style graphs split one entity
      // across an @id reference and its full declaration.
      const has = (k: string): boolean => nodes.some(n => {
        const v = n[k];
        return Array.isArray(v) ? v.length > 0 : typeof v === 'string' ? v.trim().length > 0 : !!v && typeof v === 'object';
      });
      const missing: string[] = [];
      if (!has('logo')) missing.push('logo');
      if (!has('sameAs')) missing.push('sameAs');
      if (!has('contactPoint') && !has('telephone') && !has('email')) missing.push('contactPoint / telephone / email');
      if (!missing.length) return [];
      return [{ urlKey: hp.urlKey, evidence: { organizationTypes: [...new Set(nodes.flatMap(typesOf))].join(', '), missing } }];
    },
  },
  {
    id: 'breadcrumb-schema-inconsistent', category: 'schema', severity: 'low', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Breadcrumb schema missing on some pages', fix: 'Add BreadcrumbList JSON-LD - most of the site has it, so these pages are inconsistent and miss breadcrumb rich results.',
    run: (c) => {
      const pages = rows(c, `SELECT url_key urlKey, json_ld jsonLd, microdata, click_depth cd FROM pages WHERE status_code=200 AND indexable=1`);
      let withBc = 0; const without: string[] = [];
      for (const p of pages) {
        if (hasSchemaType(bothFormats(p), BREADCRUMB_TYPES)) withBc++;
        else if ((p.cd ?? 0) >= 2) without.push(p.urlKey);
      }
      if (pages.length === 0 || withBc / pages.length < 0.4) return []; // site doesn't use breadcrumbs → design choice, not a bug
      return without.map(u => ({ urlKey: u, evidence: { note: 'site uses BreadcrumbList elsewhere; missing here' } }));
    },
  },
  // ── Merged crawl × Search Console — the "expert questions" that need both datasets ──
  {
    id: 'ghost-pages', category: 'merged', severity: 'high', labels: ['D', 'G'], certainty: 1, effortBase: 5, fixType: 'per-page',
    // The crawl seeds every URL Search Console reports (Crawler: GSC seed), so a ranking URL is only
    // absent from a complete crawl when it redirected (redirect_sources: the redirect checks' subject),
    // failed to fetch (errors), or was never requested: a URL the crawl skips by rule (internal search,
    // cart, a file type) or one on another host of the property. Only the last group is a finding;
    // the old title, "the crawl can't reach it - add internal links", was wrong for all of them.
    title: 'Ranking URL the crawl did not fetch', fix: 'Google sends impressions/clicks to this URL, but the latest complete crawl holds no page for it, and it neither redirected nor failed to fetch. Usually it is a URL the crawl skips by rule (internal search, cart, a faceted or tracking variant, a file such as a PDF) or one on another host of the property. Decide whether it should be in Google at all: noindex or canonicalise it if not; if it should, make sure it is linked internally and in the sitemap.',
    run: (c) => {
      if (!c.gscMaxDate) return [];
      // Only meaningful on a COMPLETE crawl — if the crawl hit its maxPages cap, "absent
      // from crawl" is unreliable. Tie the guard to the crawl that produced the CURRENT
      // pages (not the latest crawl_metadata row, which may be a later failed crawl).
      const m = completeCrawl(c);
      if (!m) return [];
      const hasRs = !!c.db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='redirect_sources'`).get();
      // URLs this crawl requested and got no answer for (errors.url is raw: key it like pages.url_key).
      const failed = new Set<string>();
      try { for (const e of rows(c, `SELECT DISTINCT url FROM errors WHERE crawl_id = ?`, m.id)) failed.add(urlKey(e.url, { hostForm: hostFormOf(c) })); } catch { /* no errors table */ }
      return rows(c, `SELECT page_key urlKey, SUM(clicks) clicks, SUM(impressions) impressions FROM ${PT(c, 28)}
        WHERE page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY page_key
        HAVING SUM(impressions) >= 50 AND page_key NOT IN (SELECT url_key FROM pages)
          ${hasRs ? 'AND page_key NOT IN (SELECT url_key FROM redirect_sources)' : ''}
        ORDER BY impressions DESC`).filter(r => !failed.has(r.urlKey)).map(r => ({ urlKey: r.urlKey, evidence: { clicks: r.clicks, impressions: r.impressions, note: 'earns GSC traffic; not fetched by the latest complete crawl (no redirect, no fetch error recorded)' } }));
    },
  },
  {
    id: 'title-missing-top-query', category: 'merged', severity: 'high', labels: ['D', 'G'], certainty: 1, effortBase: 3, fixType: 'per-page', stakeModel: 'ctr-gap',
    title: 'Top query missing from the title', fix: 'Work the page’s top-performing query into the <title> - it already ranks for this term but the title doesn’t mention it.',
    run: (c) => {
      if (!c.gscMaxDate) return [];
      const r = rows(c, `SELECT s.page_key urlKey, s.query query, s.impr impressions, p.title title FROM
        (SELECT page_key, query, SUM(impressions) impr, ROW_NUMBER() OVER (PARTITION BY page_key ORDER BY SUM(impressions) DESC) rn
         FROM gsc_rows WHERE query IS NOT NULL AND page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY page_key, query) s
        JOIN pages p ON p.url_key = s.page_key
        WHERE s.rn = 1 AND p.indexable = 1 AND p.title IS NOT NULL AND p.title != '' AND s.impr >= 100`);
      return r
        .filter(x => { const q = terms(x.query); return q.length > 0 && !q.some(w => titleHasTerm(x.title, w)); })
        .map(x => ({ urlKey: x.urlKey, evidence: { topQuery: x.query, impressions: x.impressions, title: x.title } }));
    },
  },
  // ── Internal link graph (iPR + click-depth + anchor text, from the crawl `links` table) ──
  {
    id: 'deep-pages', category: 'crawlability', severity: 'med', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Page buried deep in the structure', fix: 'Add in-content (body) links from higher-level pages - this page is 4+ clicks from the homepage via body links.',
    run: (c) => rows(c, `SELECT url_key urlKey, click_depth d FROM pages WHERE status_code=200 AND indexable=1 AND click_depth >= 4 ORDER BY click_depth DESC`).map(r => ({ urlKey: r.urlKey, evidence: { clickDepth: r.d } })),
  },
  {
    id: 'underlinked-high-demand', category: 'merged', severity: 'high', labels: ['D', 'G'], certainty: 1, effortBase: 5, fixType: 'per-page',
    title: 'High search demand, low internal authority', fix: 'Add internal links from high-authority (high-iPR) pages - this earns impressions but the site gives it little internal link equity.',
    run: (c) => c.gscMaxDate ? rows(c, `SELECT p.url_key urlKey, p.ipr ipr, p.inlink_count inl, SUM(sa.impressions) impressions FROM pages p JOIN ${PT(c, 28)} sa ON sa.page_key=p.url_key WHERE p.indexable=1 AND p.ipr < 30 AND p.inlink_count BETWEEN 1 AND 3 AND sa.${win(c.gscMaxDate)} GROUP BY p.url_key HAVING SUM(sa.impressions) >= 300 ORDER BY impressions DESC`).map(r => ({ urlKey: r.urlKey, evidence: { impressions: r.impressions, ipr: Math.round(r.ipr), inlinks: r.inl } })) : [],
  },
  {
    // The tier BETWEEN "orphan" (0 inlinks) and "fine": pages reached almost only via nav/footer.
    // inlink_count counts ALL internal links, so a page sitting in the global nav looks well-linked
    // even with zero EDITORIAL links — yet Google leans on in-content links for topic + equity. We
    // count distinct in-content (placement='body') inbound sources; ≤2 + real demand = under-linked.
    id: 'underlinked-editorial', most: 40, category: 'merged', severity: 'high', labels: ['D', 'G'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'High demand, almost no in-content internal links', fix: 'This page earns real impressions but is reached mainly via nav/footer - add descriptive in-content links to it from related articles. Editorial body links pass more topical context and equity than templated nav links.',
    run: (c) => c.gscMaxDate ? rows(c, `
      SELECT p.url_key urlKey, SUM(sa.impressions) impressions,
             (SELECT COUNT(DISTINCT l.source_key) FROM links l WHERE l.target_key = p.url_key AND l.is_internal = 1 AND l.placement = 'body' AND l.source_key <> p.url_key) bodyLinks
      FROM pages p JOIN ${PT(c, 28)} sa ON sa.page_key = p.url_key
      WHERE p.indexable = 1 AND sa.${win(c.gscMaxDate)}
      GROUP BY p.url_key
      HAVING SUM(sa.impressions) >= 300 AND bodyLinks <= 2
      ORDER BY impressions DESC, p.url_key`).map(r => ({ urlKey: r.urlKey, evidence: { impressions: r.impressions, inContentLinks: r.bodyLinks, note: 'reached mainly via nav/footer - thin on editorial (in-content) links' } })) : [],
  },
  // NOTE: internal anchor-text checks (over-optimisation + generic/empty anchors) prototyped
  // and PULLED twice. Re-evaluated 2026-06-22, this time using the links.placement='body' filter
  // plus excluding anchors that match the target's own title/H1. On real data (a live site) the
  // dominant survivors are still false positives: sitewide template CTAs ("home" 864/865,
  // "contact us", "apply today") and category links whose anchor IS the page title. The
  // page-level "mostly generic-anchored" variant returned 0 signal; raw empty anchors are
  // image/thumbnail-link noise (3,764/23,435 body links). Reliable detection needs an
  // editorial-vs-template link classifier we don't store (placement='body' still includes
  // in-template CTAs and product grids). Keep pulled — a wrong finding is worse than none.

  // ── Backlinks (need page_backlinks populated via pull_backlinks; gate so we never assert
  //    "no external links" without data) ──
  {
    id: 'backlinks-to-404', category: 'crawlability', severity: 'crit', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'External backlinks pointing to a dead page', fix: '301-redirect this URL to the best live equivalent - external link equity is hitting a 4xx/5xx page and being wasted.',
    // Status comes from the LATEST CRAWL first (#32): the status stored with the backlink pull can be
    // weeks old, and a URL 301'd since then was reported as a crit 404. Order: the URL's own pages
    // row → a recorded redirect (judged by where it lands) → the stored pull status, labelled with
    // its age, only when the crawl never reached the URL.
    collected: NEEDS_BACKLINKS,
    run: (c) => {
      const out: RawFinding[] = [];
      for (const r of rows(c, `SELECT b.url_key urlKey, b.backlinks, b.referring_domains rd, b.status_code storedSt, b.fetched_at fetchedAt,
          p.status_code crawlSt, rs.status redirSt, rs.final_url finalUrl, fp.status_code finalSt
        FROM page_backlinks b
        LEFT JOIN pages p ON p.url_key = b.url_key
        LEFT JOIN redirect_sources rs ON rs.url_key = b.url_key
        LEFT JOIN pages fp ON fp.url_key = rs.final_key
        WHERE b.backlinks > 0 ORDER BY b.backlinks DESC`)) {
        const base = { backlinks: r.backlinks, referringDomains: r.rd };
        const dead = (st: number | null): boolean => st != null && st >= 400 && st !== 429 && st !== 503;
        if (r.redirSt != null) {
          // Redirected in the current crawl: equity passes unless the target is itself dead.
          if (dead(r.finalSt)) out.push({ urlKey: r.urlKey, evidence: { ...base, status: r.finalSt, redirectStatus: r.redirSt, redirectsTo: r.finalUrl, statusSource: 'crawl' } });
        } else if (r.crawlSt != null) {
          if (dead(r.crawlSt)) out.push({ urlKey: r.urlKey, evidence: { ...base, status: r.crawlSt, statusSource: 'crawl' } });
        } else if (dead(r.storedSt)) {
          out.push({ urlKey: r.urlKey, evidence: { ...base, status: r.storedSt, statusSource: 'backlink pull', statusCheckedAt: r.fetchedAt,
            note: 'Not reached by the latest crawl, so this is the status from the backlink pull. Re-crawl (backlinked URLs are seeded) to confirm before redirecting.' } });
        }
      }
      return out;
    },
  },
  {
    id: 'orphan-no-links', category: 'crawlability', severity: 'med', labels: ['D'], certainty: 1, effortBase: 5, fixType: 'per-page',
    title: 'Orphan page - no internal or external links', fix: 'Add internal links (and earn external ones) - this indexable page has zero inlinks and no backlinks, so it depends on the sitemap alone.',
    collected: NEEDS_BACKLINKS,
    run: (c) => {
      const has = (c.db.prepare('SELECT COUNT(*) n FROM page_backlinks').get() as { n: number }).n;
      if (!has || !completeCrawl(c)) return []; // backlinks not pulled — can't credibly assert "no external links"
      return rows(c, `SELECT p.url_key urlKey FROM pages p LEFT JOIN page_backlinks b ON b.url_key=p.url_key WHERE p.status_code=200 AND p.indexable=1 AND p.inlink_count=0 AND COALESCE(b.backlinks,0)=0`)
        .map(r => ({ urlKey: r.urlKey, evidence: { inlinks: 0, backlinks: 0 } }));
    },
  },

  // ── Phase 6a — expert questions where crawl (intent) and reality diverge ──
  {
    id: 'ipr-bleed-by-status', category: 'crawlability', severity: 'high', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'automated',
    title: 'Internal link equity flowing into dead URLs', fix: 'Repoint or 301 these internal links - they target non-200 URLs and waste the internal PageRank of the (often high-authority) pages linking to them.',
    // Sum the iPR of the SOURCE pages linking to each non-200 internal target. "Found a 404" is
    // junior; "this 404 drains the equity of N high-iPR pages" is the director-level find.
    run: (c) => rows(c, `SELECT l.target_key urlKey, COUNT(DISTINCT l.source_key) linkingPages,
        ROUND(SUM(src.ipr), 1) wastedIpr, t.status_code st
      FROM links l
      JOIN pages src ON src.url_key = l.source_key
      JOIN pages t   ON t.url_key   = l.target_key
      WHERE l.is_internal = 1 AND t.status_code >= 400 AND t.status_code NOT IN (429,503)
      GROUP BY l.target_key HAVING SUM(src.ipr) > 0
      ORDER BY wastedIpr DESC`).map(r => ({ urlKey: r.urlKey, evidence: { status: r.st, linkingPages: r.linkingPages, wastedIpr: r.wastedIpr } })),
    // Same Finding shape as broken-internal-links (a dead internal target), so the same generator.
    generateFix: deadTargetFix,
  },
  {
    id: 'broken-canonical-target', category: 'indexation', severity: 'high', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Canonical points to a broken or unhealthy URL', fix: 'Point the canonical at a live, indexable, self-canonical HTTPS URL - Google ignores a canonical whose target is a 4xx/5xx/redirect, noindex, itself canonicalised elsewhere (a chain/loop), or an HTTPS→HTTP downgrade.',
    // Join the declared canonical_key back to the crawl. Only flag when we crawled the target.
    // Skip self-canonicals. Covers: non-200 target, noindex target, canonical chain/loop (target
    // canonicalises onward), and HTTPS→HTTP downgrade (the indexability-hint family).
    // The downgrade is tested on the RAW urls and outside the self-canonical skip: url_key forces
    // https, so an https page canonicalising to its own http:// URL has canonical_key = url_key and
    // was skipped as a self-canonical (the commonest form of the downgrade).
    run: (c) => rows(c, `SELECT p.url_key urlKey, p.canonical_url canon, p.canonical_key ck, t.status_code st, t.noindex ni, t.canonical_key tck
      FROM pages p JOIN pages t ON t.url_key = p.canonical_key
      WHERE p.canonical_key IS NOT NULL AND p.status_code = 200
        AND ((p.canonical_key != p.url_key AND (t.status_code != 200 OR t.noindex = 1
            OR (t.canonical_key IS NOT NULL AND t.canonical_key != t.url_key)))
          OR (p.url LIKE 'https://%' AND p.canonical_url LIKE 'http://%'))
      UNION ALL SELECT p.url_key, p.canonical_url, p.canonical_key, r.status, 0, NULL FROM pages p JOIN redirect_sources r ON r.url_key = p.canonical_key
        WHERE p.status_code = 200 AND p.canonical_key != p.url_key AND p.canonical_key NOT IN (SELECT url_key FROM pages)`)
      .map(r => {
        const self = r.ck === r.urlKey; // only the https -> http downgrade reaches here self-canonical
        const reason = self ? 'HTTPS page canonicalises to an HTTP URL'
          : r.st !== 200 ? `target returns HTTP ${r.st}`
          : r.ni ? 'target is noindex'
          : (r.tck && r.tck !== r.ck) ? (r.tck === r.urlKey ? 'canonical loop (target points back here)' : 'canonical chain (target canonicalises onward)')
          : 'HTTPS page canonicalises to an HTTP URL';
        return { urlKey: r.urlKey, evidence: { canonical: r.canon, targetStatus: r.st, reason } };
      }),
  },
  {
    id: 'faceted-spider-trap', category: 'crawlability', severity: 'high', labels: ['D', 'G'], certainty: 1, effortBase: 5, fixType: 'global',
    title: 'Indexable faceted URLs burning crawl budget', fix: 'noindex (or robots-disallow / canonicalise) multi-parameter filter URLs - they are indexable but earn zero search traffic, so they only waste crawl budget and risk index bloat.',
    // Multi-parameter (>=2 params), indexable, zero GSC impressions in-window = classic facet trap.
    // Gate on GSC so "zero search value" is a real claim, not just "no data".
    run: (c) => {
      if (!c.gscMaxDate) return [];
      return rows(c, `SELECT url_key urlKey, url FROM pages
        WHERE status_code = 200 AND indexable = 1 AND url LIKE '%?%' AND url LIKE '%&%'
          AND url_key NOT IN (SELECT page_key FROM ${PT(c, 28)} WHERE page_key IS NOT NULL AND ${win(c.gscMaxDate)} AND impressions > 0)
        ORDER BY url`).map(r => ({ urlKey: r.urlKey, evidence: { url: r.url, params: (r.url.split('?')[1] ?? '').split('&').map((kv: string) => kv.split('=')[0]).join(', '), note: 'indexable, multi-parameter, zero GSC impressions' } }));
    },
  },
  {
    id: 'soft-404-shell', category: 'indexation', severity: 'med', labels: ['D', 'G'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Soft 404 - 200 OK but Google treats it as not-found', fix: 'Either populate the page with real content, or return a true 404/410 (or noindex) - it serves 200 but Google has flagged it as a soft 404.',
    // URL Inspection page-fetch-state = soft 404 while the crawler sees a 200. The crawler alone
    // would call this page fine; Google disagrees. Needs URL Inspection populated.
    collected: NEEDS_INSPECTION,
    run: (c) => rows(c, `SELECT i.url_key urlKey, p.word_count wc, p.bytes bytes
      FROM url_inspection i JOIN pages p ON p.url_key = i.url_key
      WHERE LOWER(i.page_fetch_state) LIKE '%soft%' AND p.status_code = 200`).map(r => ({ urlKey: r.urlKey, evidence: { pageFetchState: 'soft 404', wordCount: r.wc, bytes: r.bytes } })),
  },
  {
    id: 'rich-result-issues', category: 'schema', severity: 'med', labels: ['D', 'G'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Google-verified rich result issues (URL Inspection)', fix: 'Fix the structured-data issues Google itself reports for this page - these come from the URL Inspection API (Google’s own validation), not our local validator, so they are authoritative. Address the listed issue messages per rich-result type.',
    // Parses the stored richResultsResult JSON (url_inspection.rich_results) that inspect_urls
    // already captures: detectedItems[].items[].issues[] carries Google's severity + message.
    // Needs URL Inspection populated (run inspect_urls). Zero API cost — data is already in the DB.
    collected: NEEDS_INSPECTION,
    run: (c) => {
      const out: RawFinding[] = [];
      for (const r of iterRows(c, `SELECT url_key urlKey, rich_results rr FROM url_inspection WHERE rich_results IS NOT NULL AND rich_results != ''`)) {
        let parsed: any;
        try { parsed = JSON.parse(r.rr); } catch { continue; }
        // Dedup per (type, severity, message) with a count — a listicle repeats the same
        // "Missing field review" warning per product item; keep one sample item per group.
        const groups = new Map<string, { richResultType: string; severity: string | null; message: string; count: number; sampleItem: string | null }>();
        for (const det of parsed?.detectedItems ?? []) {
          for (const item of det?.items ?? []) {
            for (const iss of item?.issues ?? []) {
              if (!iss?.issueMessage) continue;
              const key = `${det.richResultType ?? 'unknown'}|${iss.severity ?? ''}|${iss.issueMessage}`;
              const g = groups.get(key);
              if (g) g.count++;
              else groups.set(key, { richResultType: det.richResultType ?? 'unknown', severity: iss.severity ?? null, message: iss.issueMessage, count: 1, sampleItem: item.name ?? null });
            }
          }
        }
        if (groups.size) out.push({ urlKey: r.urlKey, evidence: { verdict: parsed?.verdict ?? null, issues: [...groups.values()] } });
      }
      return out;
    },
  },
  // hreflang target health + reciprocation: existing ids, now in checks-hreflang.ts (extended, #55 group C).
  ...HREFLANG_EXISTING_CHECKS,

  // ── 6a finishers — consume persisted DataForSEO enrichments (gated; need the data pulled) ──
  {
    id: 'intent-vs-pagetype-mismatch', category: 'merged', severity: 'med', labels: ['G', 'N'], certainty: 0.7, effortBase: 8, fixType: 'per-page',
    title: 'Page type mismatches its query intent', fix: 'Reformat or retarget the page - its template doesn’t match the SERP intent for its top query (e.g. a product page ranking for an informational query, or an article for a transactional one). Run search_intent siteUrl:<property> to populate intents.',
    // Join each page's top GSC query → persisted keyword_intent → page schema flavour (from json_ld).
    // Judgement (N, 0.7): intent + schema-type inference is heuristic, so it only runs with includeJudgement.
    collected: needsRows('keyword_intent', 'no query intents stored. Run search_intent with siteUrl.'),
    run: (c) => {
      if (!c.gscMaxDate) return [];
      if (((c.db.prepare('SELECT COUNT(*) n FROM keyword_intent').get() as { n: number }).n) === 0) return []; // intents not pulled
      const r = rows(c, `SELECT s.page_key urlKey, s.query query, ki.intent intent, p.json_ld jsonLd FROM
        (SELECT page_key, query, ROW_NUMBER() OVER (PARTITION BY page_key ORDER BY SUM(impressions) DESC) rn
         FROM gsc_rows WHERE query IS NOT NULL AND page_key IS NOT NULL AND ${win(c.gscMaxDate)} GROUP BY page_key, query) s
        JOIN pages p ON p.url_key = s.page_key
        JOIN keyword_intent ki ON ki.keyword = LOWER(s.query)
        WHERE s.rn = 1 AND p.status_code = 200 AND p.json_ld IS NOT NULL AND p.json_ld != ''`);
      const out: RawFinding[] = [];
      for (const x of r) {
        // Owned typed nodes, nested and array @types included (WebPage > mainEntity > Product).
        const types = collectTypedNodes(x.jsonLd).flatMap(typesOf);
        const productish = types.some(t => t === 'product' || t === 'offer');
        const articleish = types.some(t => /article|blogposting|newsarticle/.test(t));
        const intent = (x.intent || '').toLowerCase();
        let mismatch: string | null = null;
        if (productish && intent === 'informational') mismatch = 'product/offer page ranking for an informational query';
        else if (articleish && intent === 'transactional') mismatch = 'article page ranking for a transactional query';
        if (mismatch) out.push({ urlKey: x.urlKey, evidence: { topQuery: x.query, queryIntent: intent, mismatch } });
      }
      return out;
    },
  },
  {
    id: 'high-yield-cwv-fail', category: 'performance', severity: 'med', labels: ['D', 'G'], certainty: 1, effortBase: 8, fixType: 'per-page',
    title: 'High-traffic page failing Core Web Vitals', fix: 'Prioritise CWV work here - this page earns real clicks but fails lab Core Web Vitals (LCP > 2.5s, CLS > 0.1, or performance < 50), so engineering effort has clear ROI. Run page_lighthouse siteUrl:<property> on key URLs to populate CWV.',
    collected: needsRows('page_cwv', 'no lab Core Web Vitals stored. Run page_lighthouse with siteUrl on key URLs.'),
    run: (c) => {
      if (!c.gscMaxDate) return [];
      if (((c.db.prepare('SELECT COUNT(*) n FROM page_cwv').get() as { n: number }).n) === 0) return []; // CWV not pulled
      return rows(c, `SELECT cw.url_key urlKey, cw.lcp_ms lcp, cw.cls cls, cw.performance perf,
          (SELECT COALESCE(SUM(clicks),0) FROM ${PT(c, 28)} sa WHERE sa.page_key = cw.url_key AND ${win(c.gscMaxDate)}) clicks
        FROM page_cwv cw
        WHERE (cw.lcp_ms > 2500 OR cw.cls > 0.1 OR cw.performance < 0.5)`)
        .filter(r => r.clicks > 0)
        .map(r => ({ urlKey: r.urlKey, evidence: { clicks: r.clicks, lcpMs: r.lcp != null ? Math.round(r.lcp) : null, cls: r.cls != null ? Math.round(r.cls * 1000) / 1000 : null, performance: r.perf != null ? Math.round(r.perf * 100) : null } }));
    },
  },

  // ── 6b — per-template systemic issues (template-typed, deterministic) ──
  {
    id: 'pagination-canonical-to-page-1', category: 'crawlability', severity: 'high', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'global',
    title: 'Paginated pages canonicalising away from themselves', fix: 'Make each paginated page (page 2, 3, …) self-canonical. Canonicalising page 2+ back to page 1 tells Google the deeper pages are duplicates, so products/articles linked only from page 2+ drop out of the crawl.',
    run: (c) => rows(c, `SELECT url_key urlKey, url, canonical_url canon FROM pages
        WHERE status_code=200 AND canonical_count>0 AND canonical_key IS NOT NULL AND canonical_key != url_key
          AND (rel_prev=1 OR url GLOB '*/page/[0-9]*' OR url GLOB '*[?&]page=[0-9]*' OR url GLOB '*[?&]paged=[0-9]*')`)
      // ?p=<n> is NOT pagination (a WordPress post id, canonical to its permalink by design), and
      // /page/ only with a number after it (/page/about is a section, not page 2).
      .filter(r => !/[?&]page=1(\b|&|$)/.test(r.url) && !/\/page\/1(\/?$|\?)/.test(r.url)) // page 1 self-canonicalising to base is fine
      .map(r => ({ urlKey: r.urlKey, evidence: { url: r.url, canonical: r.canon } })),
  },
  {
    id: 'article-date-illogical', category: 'schema', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Article dateModified earlier than datePublished', fix: 'Fix the Article schema dates - dateModified must be on or after datePublished. An impossible date undermines trust in the markup and can suppress the freshness signal.',
    run: (c) => {
      const out: RawFinding[] = [];
      // ARTICLE_LIKE, not LIKE '%Article%': a BlogPosting-only page never reached the type test.
      const DAY = /^\d{4}-\d{2}-\d{2}$/;
      for (const r of rows(c, `SELECT url_key urlKey, json_ld jsonLd FROM pages WHERE status_code=200 AND ${ARTICLE_LIKE} AND json_ld LIKE '%date%'`)) {
        for (const n of parseJsonLdNodes(r.jsonLd)) {
          if (!typesOf(n).some(t => /article|posting/.test(t))) continue; // every @type of the node (array-aware), the families the old first-type test covered
          const pub = Date.parse(n.datePublished), mod = Date.parse(n.dateModified);
          if (Number.isNaN(pub) || Number.isNaN(mod)) continue;
          // A date-only value has no time: compare the two as days, or "2025-06-10" (midnight) reads
          // as earlier than a 09:00 publication on the same day.
          const dayOnly = DAY.test(String(n.datePublished).trim()) || DAY.test(String(n.dateModified).trim());
          const earlier = dayOnly ? Math.floor(mod / 86400000) < Math.floor(pub / 86400000) : mod < pub;
          if (earlier) { out.push({ urlKey: r.urlKey, evidence: { datePublished: n.datePublished, dateModified: n.dateModified } }); break; }
        }
      }
      return out;
    },
  },

  // ── 6d — Wikidata entity layer (heuristic H1→QID; N/judgement, gated on resolve_entities) ──
  {
    id: 'entity-internal-link-gap', category: 'crawlability', severity: 'low', labels: ['N'], certainty: 0.5, effortBase: 3, fixType: 'per-page',
    title: 'Topically related pages not internally linked', fix: 'Add an internal link from the broader page to the more specific one - Wikidata says their entities are related (subclass-of / part-of) but no internal link connects them, leaving a gap in the topical mesh. Run resolve_entities first; verify the entity match before acting (heuristic).',
    collected: needsRows('page_entity', 'no page entities resolved. Run resolve_entities.'),
    run: (c) => {
      if (((c.db.prepare('SELECT COUNT(*) n FROM page_entity').get() as { n: number }).n) === 0) return []; // not resolved
      return rows(c, `SELECT parent.url_key urlKey, child.url_key target, parent.label pl, child.label cl, ee.relation rel
        FROM entity_edge ee
        JOIN page_entity child  ON child.qid = ee.qid
        JOIN page_entity parent ON parent.qid = ee.related_qid
        WHERE parent.url_key != child.url_key
          AND NOT EXISTS (SELECT 1 FROM links l WHERE l.source_key = parent.url_key AND l.target_key = child.url_key AND l.is_internal = 1)`)
        .map(r => ({ urlKey: r.urlKey, evidence: { suggestLinkTo: r.target, parentEntity: r.pl, childEntity: r.cl, relation: r.rel } }));
    },
  },

  // ── Sitemap ↔ crawl reconciliation (gated on a sitemap having been fetched) ──
  {
    id: 'sitemap-non-indexable', category: 'indexation', severity: 'high', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'global',
    title: 'Sitemap lists non-indexable URLs', fix: 'Remove URLs from the XML sitemap that are 4xx/5xx, redirected, noindex, canonicalised or robots-blocked - the sitemap should list only canonical, indexable pages, or Google loses trust in it.',
    run: (c) => {
      if (!sitemapHasRows(c)) return [];
      return rows(c, `SELECT s.url_key urlKey, p.indexable_reason reason, p.status_code st FROM sitemap_urls s JOIN pages p ON p.url_key = s.url_key WHERE p.indexable = 0 AND COALESCE(p.indexable_reason,'') != 'non-html'
        UNION ALL SELECT s.url_key, 'redirected', r.status FROM sitemap_urls s JOIN redirect_sources r ON r.url_key = s.url_key WHERE s.url_key NOT IN (SELECT url_key FROM pages)`) // a PDF or feed in the sitemap is a legitimate entry
        .map(r => ({ urlKey: r.urlKey, evidence: { reason: r.reason ?? 'not-indexable', status: r.st } }));
    },
  },
  {
    id: 'indexable-not-in-sitemap', category: 'indexation', severity: 'med', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'global', collected: sitemapUnread,
    title: 'Indexable pages missing from the sitemap', fix: 'Add these indexable pages to the XML sitemap so Google discovers and prioritises them.',
    run: (c) => {
      if (!sitemapHasRows(c) || sitemapUnread(c)) return [];
      return rows(c, `SELECT p.url_key urlKey FROM pages p LEFT JOIN sitemap_urls s ON s.url_key = p.url_key WHERE p.status_code = 200 AND p.indexable = 1 AND ${notPagination('p.url_key')} AND s.url_key IS NULL`)
        .map(r => ({ urlKey: r.urlKey, evidence: {} }));
    },
  },
  {
    id: 'sitemap-orphan', category: 'crawlability', severity: 'low', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Sitemap page with no internal links', fix: 'Add internal links - this page is in the sitemap but nothing links to it, so it relies on the sitemap alone for discovery and earns little internal authority.',
    collected: NEEDS_WHOLE_CRAWL,
    run: (c) => {
      if (!sitemapHasRows(c) || !completeCrawl(c)) return [];
      return rows(c, `SELECT p.url_key urlKey FROM pages p JOIN sitemap_urls s ON s.url_key = p.url_key WHERE p.status_code = 200 AND p.indexable = 1 AND p.inlink_count = 0`)
        .map(r => ({ urlKey: r.urlKey, evidence: { inlinks: 0, note: 'in sitemap, no internal links' } }));
    },
  },

  // ── Cheap performance proxies (from data captured at crawl time — no extra fetch) ──
  {
    id: 'slow-response', category: 'performance', severity: 'med', labels: ['D'], certainty: 1, effortBase: 5, fixType: 'global',
    title: 'Slow server response (TTFB proxy)', fix: 'Investigate slow server/TTFB - caching, CDN, or backend. Response time over ~1.5s hurts Core Web Vitals and crawl rate.',
    run: (c) => rows(c, `SELECT url_key urlKey, response_time_ms ms FROM pages WHERE status_code=200 AND ${HTML_CT} AND response_time_ms > 1500 ORDER BY response_time_ms DESC`)
      .map(r => ({ urlKey: r.urlKey, evidence: { responseMs: r.ms } })),
  },
  {
    id: 'large-html', category: 'performance', severity: 'low', labels: ['D'], certainty: 1, effortBase: 5, fixType: 'per-page',
    title: 'Large HTML document (transferred)', fix: 'Trim the HTML payload - bloated markup slows render and First Contentful Paint (often huge inline SVG/CSS/JSON or unminified output). Judged on TRANSFERRED bytes, not raw: behind a compressing CDN (brotli/gzip) raw size matters far less.',
    // Severity is on what the browser actually downloads, not raw bytes: a 200KB page served brotli
    // is ~45KB over the wire and is NOT a real perf problem. We estimate transfer size (raw × ~0.22
    // for br/gzip, else raw) and only flag pages whose ESTIMATED transferred HTML exceeds ~60KB.
    // Prefilter at the 60KB threshold itself, not higher — an UNCOMPRESSED 60–150KB page
    // (est = raw) is exactly the case that matters most and must reach the est filter.
    run: (c) => rows(c, `SELECT url_key urlKey, bytes, content_encoding enc FROM pages WHERE status_code=200 AND ${HTML_CT} AND bytes > 60000 ORDER BY bytes DESC`)
      .map(r => { const compressed = /br|gzip|deflate|zstd/i.test(r.enc || ''); const est = compressed ? Math.round(r.bytes * 0.22) : r.bytes; return { urlKey: r.urlKey, est, compressed, raw: r.bytes }; })
      .filter(x => x.est > 60000)
      .map(x => ({ urlKey: x.urlKey, evidence: { rawBytes: x.raw, estTransferBytes: x.est, compressed: x.compressed, note: x.compressed ? 'raw HTML; estimated transferred size after CDN compression' : 'served UNCOMPRESSED - enable brotli/gzip' } })),
  },
  {
    id: 'html-past-google-limit', category: 'crawlability', severity: 'high', labels: ['D'], certainty: 1, effortBase: 5, fixType: 'per-page',
    title: 'Page is longer than Google reads', fix: 'Google reads the first 2 MB of a page\'s HTML and ignores the rest (https://developers.google.com/search/docs/crawling-indexing/googlebot). Move inline images, styles, scripts and data out of the HTML into files, and put the main content and links near the top.',
    // Uncompressed bytes. The crawl itself stops at 5 MB (cappedBody.ts), so a larger page reads as 5 MB.
    run: (c) => rows(c, `SELECT url_key urlKey, bytes FROM pages WHERE status_code=200 AND ${HTML_CT} AND bytes > ${GOOGLE_HTML_BYTES} ORDER BY bytes DESC`)
      .map(r => ({ urlKey: r.urlKey, evidence: { rawBytes: r.bytes, googleReads: GOOGLE_HTML_BYTES, notRead: `${Math.round((1 - GOOGLE_HTML_BYTES / r.bytes) * 100)}%` } })),
  },
  {
    id: 'uncompressed-html', category: 'performance', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global',
    title: 'HTML served without compression', fix: 'Enable gzip or brotli for HTML responses - uncompressed HTML wastes bandwidth and slows load. Usually a one-line server/CDN setting.',
    run: (c) => rows(c, `SELECT url_key urlKey FROM pages WHERE status_code=200 AND ${HTML_CT} AND (content_encoding IS NULL OR content_encoding='')`)
      .map(r => ({ urlKey: r.urlKey, evidence: {} })),
  },
  // ── Checklist-coverage additions (2026-07-20 — see plan/checklist-coverage.md) ──
  {
    id: 'robots-blocked-with-traffic', category: 'crawlability', severity: 'high', labels: ['D', 'G'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Robots-blocked page still earning search traffic', fix: 'This URL is disallowed in robots.txt yet Google still shows it (usually as a bare "no information" result) and users still land on it. Either unblock it so it can be crawled and ranked properly, or - if it genuinely shouldn\'t be found - unblock it AND add noindex (a robots-blocked page can never see the noindex).',
    run: (c) => !c.gscMaxDate ? [] : rows(c, `SELECT p.url_key urlKey, SUM(sa.clicks) clicks, SUM(sa.impressions) impressions
      FROM pages p JOIN ${PT(c, 28)} sa ON sa.page_key = p.url_key
      WHERE p.indexable_reason='robots-disallowed' AND ${win(c.gscMaxDate)}
      GROUP BY p.url_key HAVING SUM(sa.impressions) >= 10
      ORDER BY SUM(sa.impressions) DESC, p.url_key`)
      .map(r => ({ urlKey: r.urlKey, evidence: { clicks: r.clicks, impressions: r.impressions, note: 'disallowed in robots.txt yet earning impressions' } })),
  },
  {
    id: 'missing-lang', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global',
    title: 'Pages missing an html lang attribute', fix: 'Declare the page language on the <html> element (e.g. lang="en-GB") - it helps search engines, screen readers and translation systems know what language they\'re reading. Usually one template edit.',
    run: (c) => {
      const n = (c.db.prepare(`SELECT COUNT(*) n FROM pages WHERE status_code=200 AND indexable=1 AND ${HTML_CT} AND (lang IS NULL OR TRIM(lang)='')`).get() as { n: number }).n;
      return n > 0 ? [{ urlKey: null, evidence: { pages: n, note: 'indexable pages with no lang attribute' } }] : [];
    },
  },
  {
    id: 'image-preview-restricted', category: 'indexation', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'max-image-preview restricted below large', fix: 'The robots meta tag caps image previews at none/standard. Google Discover strongly favours large image previews - set max-image-preview:large (or remove the restriction) unless there\'s a licensing reason not to.',
    run: (c) => rows(c, `SELECT url_key urlKey, robots, x_robots_tag xrt FROM pages WHERE status_code=200 AND indexable=1
        AND (LOWER(REPLACE(COALESCE(robots,'') || ',' || COALESCE(x_robots_tag,''),' ','')) LIKE '%max-image-preview:none%' OR LOWER(REPLACE(COALESCE(robots,'') || ',' || COALESCE(x_robots_tag,''),' ','')) LIKE '%max-image-preview:standard%') ORDER BY url_key`)
      .map(r => ({ urlKey: r.urlKey, evidence: { robots: r.robots, ...(r.xrt ? { xRobotsTag: r.xrt } : {}) } })),
  },
  {
    id: 'excessive-links', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page',
    title: 'Excessive number of links on the page', fix: 'Hundreds of links on one page dilute the equity each one passes and drown the ones that matter. Trim boilerplate link blocks (mega-menus, tag clouds, footer sprawl) so the important links stand out.',
    run: (c) => rows(c, `SELECT url_key urlKey, internal_links il, external_links el FROM pages
        WHERE status_code=200 AND indexable=1 AND (internal_links + external_links) > 300
        ORDER BY (internal_links + external_links) DESC, url_key`)
      .map(r => ({ urlKey: r.urlKey, evidence: { internalLinks: r.il, externalLinks: r.el, total: r.il + r.el } })),
  },
  {
    id: 'favicon-missing', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global',
    title: 'No favicon declared', fix: 'Add a favicon (<link rel="icon" …>) - Google shows it next to your result on mobile, and a missing one costs a little trust/recognition on every SERP appearance. One line in the template.',
    // Gated on the column being populated (has_favicon is NULL on crawls from before this
    // was captured) — never flag from a pre-feature crawl.
    run: (c) => {
      const hp = c.db.prepare(`SELECT url_key, has_favicon hf FROM pages WHERE status_code=200 AND has_favicon IS NOT NULL ORDER BY (click_depth=0) DESC, inlink_count DESC LIMIT 1`).get() as { url_key: string; hf: number } | undefined;
      return hp && hp.hf === 0 ? [{ urlKey: hp.url_key, evidence: { note: 'no <link rel="icon"> on the homepage' } }] : [];
    },
  },
  {
    id: 'sitemap-lastmod-untrustworthy', category: 'indexation', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global',
    title: 'Sitemap lastmod dates are not trustworthy', fix: 'Google uses <lastmod> to prioritise recrawling - but only while it stays honest; a sitemap that stamps everything with the generation date (or future dates) teaches Google to ignore yours. Make lastmod reflect the last genuine content change, or drop it entirely.',
    run: (c) => {
      const all = c.db.prepare(`SELECT url_key, lastmod FROM sitemap_urls WHERE lastmod IS NOT NULL AND lastmod <> ''`).all() as { url_key: string; lastmod: string }[];
      if (all.length < 20) return []; // too few dated URLs to judge the pattern
      const ev: Record<string, unknown> = { urlsWithLastmod: all.length };
      let tripped = false;
      // Tell 1: a generator stamping every URL with "now" — >90% share one date, and that date is recent.
      const byDay = new Map<string, number>();
      for (const r of all) byDay.set(r.lastmod.slice(0, 10), (byDay.get(r.lastmod.slice(0, 10)) ?? 0) + 1);
      const [topDay, topN] = [...byDay.entries()].sort((a, b) => b[1] - a[1])[0];
      const ageDays = (Date.now() - Date.parse(topDay)) / 86400000;
      if (topN / all.length > 0.9 && Number.isFinite(ageDays) && ageDays < 35) {
        tripped = true;
        ev.sharedStamp = `${Math.round(topN / all.length * 100)}% of URLs claim ${topDay} - a generation timestamp, not a change date`;
      }
      // Tell 2: dates in the future.
      const future = all.filter(r => Date.parse(r.lastmod) > Date.now() + 86400000).length;
      if (future > 0) { tripped = true; ev.futureDates = future; }
      // Tell 3: lastmod claims a change between our two most recent crawls, yet none of the
      // tracked page fields (status, title, meta, H1, word count, schema types) changed.
      const crawls = latestTwoCrawls(c.db);
      if (crawls.length === 2) {
        // Compare DATE prefixes on both sides — lastmod is stored verbatim and often a full
        // timestamp; compared raw against a 10-char date, same-day stamps sort "after" the
        // boundary and are silently excluded (exactly the stamp-everything-today pattern).
        const phantom = c.db.prepare(
          `SELECT s.url_key FROM sitemap_urls s
           JOIN page_snapshots n ON n.url_key = s.url_key AND n.crawl_id = ?
           JOIN page_snapshots o ON o.url_key = s.url_key AND o.crawl_id = ?
           WHERE substr(s.lastmod,1,10) > substr(?,1,10) AND substr(s.lastmod,1,10) <= substr(?,1,10)
             AND n.status_code IS o.status_code AND n.title IS o.title AND n.meta_description IS o.meta_description
             AND n.h1 IS o.h1 AND n.word_count IS o.word_count AND n.schema_types IS o.schema_types
           LIMIT 200`,
        ).all(crawls[0].crawl_id, crawls[1].crawl_id, crawls[1].at, crawls[0].at) as { url_key: string }[];
        if (phantom.length >= 5) {
          tripped = true;
          ev.phantomChanges = phantom.length;
          ev.phantomExamples = phantom.slice(0, 5).map(p => p.url_key);
        }
      }
      return tripped ? [{ urlKey: null, evidence: ev }] : [];
    },
  },
  {
    id: 'no-304-revalidation', category: 'performance', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global',
    title: 'Server ignores conditional requests (no 304)', fix: 'Pages advertise Last-Modified/ETag but the server re-serves a full 200 when asked "has this changed?" (If-Modified-Since / If-None-Match). A properly configured server answers 304 Not Modified - it saves bandwidth on every revalidating crawler and cache, and signals stability to Googlebot. Usually a server/CDN setting.',
    // Populated by the crawler's post-crawl probe (pages.conditional_304); NULL-gated so
    // pre-feature crawls never flag. Fires only when NO probed page honoured the request.
    run: (c) => {
      const r = c.db.prepare(`SELECT COUNT(*) probed, COALESCE(SUM(conditional_304),0) ok FROM pages WHERE conditional_304 IS NOT NULL`).get() as { probed: number; ok: number };
      if (r.probed < 5 || r.ok > 0) return [];
      const noValidators = (c.db.prepare(`SELECT COUNT(*) n FROM pages WHERE status_code=200 AND ${HTML_CT} AND last_modified IS NULL AND etag IS NULL`).get() as { n: number }).n;
      return [{ urlKey: null, evidence: { probed: r.probed, honoured304: 0, pagesWithoutValidators: noValidators, note: 'every conditional re-request returned a full 200' } }];
    },
  },
  {
    id: 'analytics-missing', category: 'onpage', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global',
    title: 'No client-side analytics detected', fix: 'No analytics or tag-manager snippet was found on any crawled page (GA4, GTM, Plausible, Matomo, Fathom, Clarity…). If you measure server-side, ignore this; otherwise you\'re flying blind - install an analytics package before making SEO decisions.',
    // Fires only when EVERY populated page lacks a snippet — one page with analytics = installed.
    run: (c) => {
      const r = c.db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(has_analytics),0) withA FROM pages WHERE status_code=200 AND ${HTML_CT} AND has_analytics IS NOT NULL`).get() as { total: number; withA: number };
      return r.total >= 3 && r.withA === 0 ? [{ urlKey: null, evidence: { pagesChecked: r.total, note: 'no known analytics snippet on any crawled page (server-side measurement is invisible to a crawl)' } }] : [];
    },
  },

  // ── Google "AI features / succeeding in AI search" guide (developers.google.com/search/docs/
  // fundamentals/ai-optimization-guide, read 2026-08-02) — principle → check mapping:
  //   • Unique/compelling/non-commodity, people-first content .... thin-content, content-bloat,
  //     ai-slop-signals (NEW below — mechanical/templated prose is the anti-signal of "unique take")
  //   • Unique point of view / first-hand experience .............. article-no-author (NEW below —
  //     unattributed articles are the deterministically checkable slice), stale-content
  //   • Clear organisation (paragraphs/sections/headings) ......... poor-chunkability, content-bloat,
  //     heading-hierarchy; answer coverage: body-missing-top-query, rag-answer-gap,
  //     answer-not-front-loaded, weak-passage-answer, low-extractability
  //   • Indexed + snippet-eligible / technical requirements ....... indexation family (noindex,
  //     canonical, robots-blocked-with-traffic), soft-404-shell, sitemap reconciliation
  //   • Crawlable public content .................................. crawlability family, broken links,
  //     redirect chains; freshness-honesty (sitemap-lastmod-untrustworthy, no-304-revalidation)
  //   • Semantic HTML / parseable ................................. heading-hierarchy, missing-h1,
  //     multiple-h1, missing-lang
  //   • Reduce duplicate content .................................. duplicate-title/meta, canonical
  //     family, faceted-spider-trap, keyword-cannibalisation
  //   • Images/video supporting text .............................. image-alt, images-missing-dimensions
  //   • Page experience / latency ................................. performance proxies, high-yield-cwv-fail
  //   • Structured data honesty (not required, but keep it valid) . schema-validate family,
  //     article-date-illogical
  //   • Don't chunk artificially / rewrite for AI ................. covered by NOT having such checks;
  //     our chunk checks reward structure for humans, not tiny AI fragments
  //   • "Don't create llms.txt" ................................... tension with agent-readiness probes,
  //     which score llms.txt for *agent* (not Google AI-search) consumption — left as-is, different audience
  //   • Merchant Center / Business Profile / GenAI report ......... out of scope (not crawl/GSC data)
  {
    // Anti-signal of the guide's "unique, non-commodity, people-first content": prose that reads
    // machine-generated. Three heuristics over body_chunks — slop-lexicon density, sentence-length
    // uniformity (low variance = mechanical), repeated chunk openers (page-internal boilerplate).
    // Precision over recall: absolute floors on every signal, ≥2 signals required, AND the composite
    // score must sit in the top decile of pages showing any signal. Judgement-gated — a human wrote
    // "delve" long before LLMs did.
    id: 'ai-slop-signals', most: 30, category: 'content', severity: 'low', labels: ['N'], certainty: 0.5, effortBase: 5, fixType: 'per-page',
    title: 'Prose shows machine-generated (slop) signals', fix: 'This page’s copy trips several statistical tells of generic AI-generated text: stock filler phrases, unusually uniform sentence lengths, and/or sections that all open the same way. Google’s AI-search guidance rewards unique, people-first content with a first-hand point of view - rewrite the flagged sections with specifics only you can supply (real experience, real numbers, real opinions) and cut the filler. (Heuristic - verify by reading the page; competent human writing can trip these tells.)',
    run: (c) => {
      const PHRASES = [
        'in today’s fast-paced world', "in today's fast-paced world", 'in today’s digital age', "in today's digital age",
        'it’s important to note', "it's important to note", 'it is important to note', 'in conclusion',
        'harness the power', 'unlock the potential', 'look no further', 'in the realm of', 'navigate the complexities',
        'a testament to', 'plays a crucial role', 'a wide range of', 'when it comes to', 'at the end of the day',
        'whether you’re a', "whether you're a", 'let’s dive', "let's dive", 'dive into the world of',
        'elevate your', 'take your * to the next level', 'game-changer', 'game changer', 'cutting-edge', 'ever-evolving',
        'treasure trove', 'rich tapestry', 'delve', 'delving', 'seamlessly', 'revolutionize', 'revolutionise', 'unleash',
      ].filter(p => !p.includes('*'));
      type M = { urlKey: string; score: number; signals: number; hits: Map<string, number>; density: number; cv: number | null; opener: { text: string; n: number } | null; sentences: number };
      const metrics: M[] = [];
      for (const x of iterRows(c, `SELECT url_key urlKey, word_count wc, body_chunks bc FROM pages WHERE status_code=200 AND indexable=1 AND ${HTML_CT} AND word_count >= 300 AND body_chunks IS NOT NULL`)) {
        let chunks: any[]; try { chunks = JSON.parse(x.bc); } catch { continue; }
        const texts = chunks.map((k: any) => String(k.text || '')).filter(t => t.length > 0);
        if (!texts.length) continue;
        const body = texts.join(' ').toLowerCase();
        const bodyWords = body.split(/\s+/).filter(Boolean).length;
        if (bodyWords < 250) continue;
        // (i) slop-lexicon density (hits per 1000 words, ≥3 distinct terms required)
        const hits = new Map<string, number>();
        for (const p of PHRASES) {
          let n = 0, i = -1;
          while ((i = body.indexOf(p, i + 1)) !== -1) n++;
          if (n) hits.set(p, n);
        }
        const totalHits = [...hits.values()].reduce((a, b) => a + b, 0);
        const density = totalHits / bodyWords * 1000;
        const lexSignal = hits.size >= 3 && density >= 2.5;
        // (ii) sentence-length uniformity — coefficient of variation over sentence word-counts
        const sentences = body.split(/[.!?]+\s/).map(s => s.split(/\s+/).filter(Boolean).length).filter(n => n >= 5 && n <= 60);
        let cv: number | null = null;
        if (sentences.length >= 12) {
          const mean = sentences.reduce((a, b) => a + b, 0) / sentences.length;
          cv = Math.sqrt(sentences.reduce((a, b) => a + (b - mean) ** 2, 0) / sentences.length) / mean;
        }
        const uniformSignal = cv !== null && cv < 0.28;
        // (iii) repeated openers across the page's own chunks (first 3 words, ≥3 chunks sharing one)
        const openers = new Map<string, number>();
        if (texts.length >= 5) for (const t of texts) {
          // Letters only — numeric/UI-chrome openers ("Show 10 20…") are widget text, not prose.
          const o = t.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2).slice(0, 3).join(' ');
          if (o.split(' ').length === 3) openers.set(o, (openers.get(o) ?? 0) + 1);
        }
        const topOpener = [...openers.entries()].sort((a, b) => b[1] - a[1])[0];
        const boilerSignal = !!topOpener && topOpener[1] >= 3;
        const signals = (lexSignal ? 1 : 0) + (uniformSignal ? 1 : 0) + (boilerSignal ? 1 : 0);
        if (signals === 0) continue;
        const score = density + (uniformSignal ? 3 : 0) + (boilerSignal ? 2 : 0);
        metrics.push({ urlKey: x.urlKey, score, signals, hits, density, cv, opener: boilerSignal ? { text: topOpener![0], n: topOpener![1] } : null, sentences: sentences.length });
      }
      if (!metrics.length) return [];
      // Outliers only: the LEXICON signal is mandatory (uniform sentences + repeated openers
      // without a single slop phrase is template chrome, not slop — live-verified on a real content site),
      // plus ≥1 corroborating signal, AND composite score in the top decile of pages that showed
      // any signal at all.
      const sorted = metrics.map(m => m.score).sort((a, b) => a - b);
      const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
      return metrics
        .filter(m => m.signals >= 2 && m.hits.size >= 3 && m.density >= 2.5 && m.score >= p90)
        .sort((a, b) => b.score - a.score)
        .map(m => ({ urlKey: m.urlKey, evidence: {
          slopPhrases: [...m.hits.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([p, n]) => `${p} ×${n}`),
          lexDensityPer1000: Math.round(m.density * 10) / 10,
          sentenceLengthCV: m.cv !== null ? Math.round(m.cv * 100) / 100 : null,
          repeatedOpener: m.opener ? `"${m.opener.text}…" opens ${m.opener.n} sections` : null,
          sentencesMeasured: m.sentences,
          note: 'multiple statistical slop signals - verify by reading before rewriting',
        } }));
    },
  },
  {
    // Fires only when NO Article-family node on the page names an author (#28): a page carrying
    // Yoast's graph Article (with author) plus a second content-embedded Article (author: null)
    // has attribution — the real problem there is the duplicate entity, which the next check
    // reports. An author given only as an @id reference resolves against the page's graph.
    id: 'article-no-author', category: 'schema', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page',
    title: 'Article schema with no author attribution', fix: 'This page marks itself up as an Article/BlogPosting but no Article node declares an author. Google’s AI-search guidance rewards content with a demonstrable first-hand point of view - add `author` (a Person with a real name, ideally linking to an author page) to the Article schema and a visible byline to match.',
    run: (c) => {
      const out: RawFinding[] = [];
      for (const r of rows(c, `SELECT url_key urlKey, json_ld jsonLd FROM pages WHERE status_code=200 AND indexable=1 AND ${ARTICLE_LIKE}`)) {
        const nodes = parseJsonLdNodes(r.jsonLd);
        const articles = nodes.filter(isArticleNode);
        if (!articles.length) continue;
        const named = authorNamer(nodes);
        if (articles.some(n => named((n as any).author))) continue;
        out.push({ urlKey: r.urlKey, evidence: {
          schemaType: nodeType(articles[0]), articleNodes: articles.length, author: (articles[0] as any).author ?? null,
          note: articles.length > 1 ? `none of the ${articles.length} Article nodes names an author` : 'Article markup present, author absent or unnamed',
        } });
      }
      return out;
    },
  },
  {
    // #28: more than one Article-family ENTITY on one URL (nodes sharing an @id are the same
    // entity, so a graph that references itself isn't flagged). Typically an SEO plugin's graph
    // Article plus a theme- or block-embedded Article, often with conflicting author/date/headline,
    // which leaves Google to guess which one describes the page. Top-level and @graph nodes only,
    // so a blog index listing BlogPostings inside an ItemList isn't counted.
    id: 'duplicate-article-entities', category: 'schema', severity: 'low', labels: ['D'], certainty: 0.9, effortBase: 2, fixType: 'per-page',
    title: 'Duplicate Article entities on one page', fix: 'Emit ONE Article/BlogPosting per page. Remove the second source (usually a theme, page-builder block or second plugin) or merge it into the main graph by giving it the same @id, so author, dates and headline are declared once and agree.',
    run: (c) => {
      const out: RawFinding[] = [];
      for (const r of rows(c, `SELECT url_key urlKey, json_ld jsonLd FROM pages WHERE status_code=200 AND indexable=1 AND ${ARTICLE_LIKE}`)) {
        const nodes = parseJsonLdNodes(r.jsonLd);
        const named = authorNamer(nodes);
        const entities = new Map<string, any>();
        nodes.filter(isArticleNode).forEach((n: any, i) => {
          const id = typeof n['@id'] === 'string' && n['@id'] ? n['@id'] : `#anon-${i}`;
          if (!entities.has(id)) entities.set(id, n);
        });
        if (entities.size < 2) continue;
        out.push({ urlKey: r.urlKey, evidence: {
          entities: [...entities].map(([id, n]) => ({ id: id.startsWith('#anon-') ? null : id, types: typesOf(n), hasAuthor: named(n.author), headline: typeof n.headline === 'string' ? n.headline.slice(0, 80) : null })),
        } });
      }
      return out;
    },
  },
  // ── Google Discover readiness (article-template surface) ────────────────
  // Discover ranks article/news pages on technical hygiene + visual/structured signals + entity-rich
  // headlines. All of these read data we ALREADY crawl (robots/x_robots_tag, json_ld, og_tags,
  // response_time_ms, body_chunks) and are gated to Discover-eligible templates via isDiscoverEligible
  // so Product/collection pages are never flagged. Honesty guard: pixel-level image-ratio checks are
  // deliberately NOT here — we're HEAD-only, so we verify only what the schema DECLARES, never a
  // "16:9 confirmed" from an image we didn't fetch. See plan/google-discover.md.
  {
    id: 'discover-max-image-preview', category: 'onpage', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global', yieldCoef: 0.15,
    title: 'Article missing max-image-preview:large (no large Discover card)',
    fix: 'Add `<meta name="robots" content="max-image-preview:large">` (or the same directive in an X-Robots-Tag header). Without it Google cannot feature the article with the large, high-CTR image card in Google Discover and image search - you get a thumbnail or nothing. This is usually one site-wide change to the page template or head settings. (Some platforms emit it by default, WordPress core among them; if yours does, a plugin or theme has overridden it.)',
    run: (c) => rows(c, `SELECT url_key urlKey, json_ld jsonLd, og_tags ogTags, robots, x_robots_tag xrt FROM pages WHERE ${DISCOVER_PREFILTER}`)
      .filter(r => isDiscoverEligible(r.jsonLd, r.ogTags) && !hasMaxImagePreviewLarge(r.robots, r.xrt) && !hasPreviewRestriction(r.robots, r.xrt))
      .map(r => ({ urlKey: r.urlKey, evidence: { robots: r.robots ?? null, xRobotsTag: r.xrt ?? null, note: 'article-type page without max-image-preview:large' } })),
  },
  {
    id: 'discover-missing-og', category: 'onpage', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page', yieldCoef: 0.12,
    title: 'Article missing og:title or og:image (Discover cards use these)',
    fix: 'Add both `og:title` and `og:image` - Google frequently builds the Discover headline and card image straight from Open Graph. Make og:image ≥1200px wide at 16:9, and write og:title for click-through, not just for social.',
    run: (c) => rows(c, `SELECT url_key urlKey, json_ld jsonLd, og_tags ogTags FROM pages WHERE ${DISCOVER_PREFILTER}`)
      .filter(r => isDiscoverEligible(r.jsonLd, r.ogTags))
      .map(r => ({ urlKey: r.urlKey, missing: ['og:title', 'og:image'].filter(k => { const v = parseOg(r.ogTags)[k]; return !(v && String(v).trim()); }) }))
      .filter(x => x.missing.length)
      .map(x => ({ urlKey: x.urlKey, evidence: { missing: x.missing } })),
  },
  {
    id: 'discover-slow-response', category: 'performance', severity: 'med', labels: ['D', 'N'], certainty: 0.5, effortBase: 5, fixType: 'global', yieldCoef: 0.1,
    title: 'Article response looks slow for Discover (>600ms wall-time)',
    fix: 'Aim for server response (TTFB) under 600ms - under 200ms is optimal - since Discover favours freshly-crawlable content. NOTE: the figure here is whole-fetch WALL TIME (it includes the HTML download and any retry/back-off), not a clean server TTFB, so confirm against a real TTFB or field measurement before prioritising. Caching, a CDN, or backend work are the usual levers.',
    // Wall time only — response_time_ms is Date.now() across the whole fetch. We exclude pages that
    // resolved through a redirect chain (extra hops inflate the number) and label this JUDGEMENT (N),
    // because it is a proxy, not a measured TTFB. Do not present it as deterministic.
    run: (c) => rows(c, `SELECT url_key urlKey, json_ld jsonLd, og_tags ogTags, response_time_ms ms FROM pages WHERE ${DISCOVER_PREFILTER} AND response_time_ms > 600 AND (redirects IS NULL OR redirects='') ORDER BY response_time_ms DESC`)
      .filter(r => isDiscoverEligible(r.jsonLd, r.ogTags))
      .map(r => ({ urlKey: r.urlKey, evidence: { wallTimeMs: r.ms, target: '<600ms (ideal <200ms)', note: 'whole-fetch wall time incl. HTML download / retries - a proxy, not a measured TTFB' } })),
  },
  {
    id: 'discover-crawl-waste', category: 'crawlability', severity: 'med', labels: ['D'], certainty: 1, effortBase: 5, fixType: 'global', yieldCoef: 0.1,
    title: 'High crawl waste (budget spent on redirects / non-indexable URLs)',
    fix: 'Google allocates a finite crawl budget per host; spending it on redirects, error pages and non-indexable URLs slows discovery of your real content (and Discover leans on fast discovery). Aim for almost everything Google crawls to be an indexable 200 - repoint internal links off redirects/404s, prune faceted/parameter URLs, and keep the sitemap to canonical indexable pages.',
    run: (c) => {
      const clause = `status_code IS NOT NULL AND status_code NOT IN (429,503)`; // 429/503 are transient throttling, not genuine waste
      const tot = (rows(c, `SELECT COUNT(*) n FROM pages WHERE ${clause}`)[0]?.n) || 0;
      if (tot < 50) return []; // too few crawled URLs to judge budget
      // Non-indexable HTML by reason — EXCLUDING non-html assets (images/PDFs the crawler followed are
      // not article crawl-waste). Internal redirects are stored as the final page + hops in
      // pages.redirects (not as 3xx rows), so count redirect-chain resolutions separately.
      const byReason = rows(c, `SELECT COALESCE(indexable_reason,'(other)') reason, COUNT(*) n FROM pages WHERE ${clause} AND indexable=0 AND COALESCE(indexable_reason,'') != 'non-html' GROUP BY 1 ORDER BY 2 DESC`);
      const REDIRECTED = `(redirects IS NOT NULL AND redirects != '')`;
      const redirected = (rows(c, `SELECT COUNT(*) n FROM pages WHERE ${clause} AND ${REDIRECTED}`)[0]?.n) || 0;
      // One count: a redirect to another site is stored as redirected AND not indexable.
      const waste = (rows(c, `SELECT COUNT(*) n FROM pages WHERE ${clause} AND (${REDIRECTED} OR (indexable=0 AND COALESCE(indexable_reason,'') != 'non-html'))`)[0]?.n) || 0;
      const ratio = waste / tot;
      if (ratio < 0.3) return [];
      return [{ urlKey: null, evidence: { crawledUrls: tot, wasted: waste, wasteRatio: Math.round(ratio * 1000) / 10 + '%', redirected, nonIndexableByReason: Object.fromEntries(byReason.map(r => [r.reason, r.n])), note: 'crawled URLs that redirect or cannot be indexed (429/503 throttling and non-HTML assets excluded)' } }];
    },
  },
  {
    id: 'discover-generic-article-type', category: 'schema', severity: 'low', labels: ['D', 'N'], certainty: 0.5, effortBase: 1, fixType: 'global',
    title: 'Generic Article type where a more specific one fits',
    fix: 'The page’s Article markup uses only the generic `Article` type. Google recommends the most specific applicable type - `NewsArticle` for news, `LiveBlogPosting` for live coverage, `ProfilePage` for a person/creator profile - which unlocks richer Discover/News treatment. Usually one template/plugin setting. Only change it if the more specific type genuinely fits (judgement).',
    // Reads the FULL @type set of each article-family node (typesOf — array-@type aware). Fires
    // only when the article family present is exactly {article}, i.e. no more-specific subtype is
    // declared anywhere. A page typed ["Article","BlogPosting"] is NOT flagged (BlogPosting IS specific).
    run: (c) => rows(c, `SELECT url_key urlKey, json_ld jsonLd FROM pages WHERE status_code=200 AND indexable=1 AND ${HTML_CT} AND ${ARTICLE_LIKE}`)
      .map(r => { const present = new Set<string>(); for (const n of discoverArticleNodes(r.jsonLd)) for (const t of typesOf(n)) if (DISCOVER_TYPES.includes(t)) present.add(t); return { urlKey: r.urlKey, present }; })
      .filter(x => x.present.has('article') && x.present.size === 1)
      .map(x => ({ urlKey: x.urlKey, evidence: { articleTypesDeclared: ['Article'], note: 'the Article schema declares only the generic Article type - no more specific subtype' } })),
  },
  {
    id: 'discover-image-schema', category: 'schema', severity: 'med', labels: ['D'], certainty: 1, effortBase: 3, fixType: 'per-page', yieldCoef: 0.12,
    title: 'Article schema declares no image (Discover needs a large image)',
    fix: 'Add an `image` to the Article structured data - Discover cards need a big image and cannot build one from the page alone. Google wants a high-res image (≥1200px wide), ideally in three crops: 16:9 (1200×675), 4:3 (1200×900) and 1:1 (1200×1200). The main visible image at the top of the article should match the 16:9 schema image.',
    // MUST have ≥1 article node whose `image` is absent — this check is about that node. Without the
    // length guard, `![].some(...)` is true and pages with NO article schema at all get flagged for a
    // schema that doesn't exist (the .some-on-empty bug that produced 100% false positives).
    run: (c) => rows(c, `SELECT url_key urlKey, json_ld jsonLd, og_tags ogTags FROM pages WHERE ${DISCOVER_PREFILTER}`)
      .map(r => ({ urlKey: r.urlKey, nodes: discoverArticleNodes(r.jsonLd) }))
      .filter(x => x.nodes.length > 0 && !x.nodes.some(hasSchemaImage))
      .map(x => ({ urlKey: x.urlKey, evidence: { note: 'no `image` on the Article schema - Discover cannot build a large image card from schema alone' } })),
  },
  // NOTE: the Discover "front-loaded intro" angle is covered by the existing `answer-not-front-loaded`
  // check (title + first two body chunks, capped) — a dedicated discover-intro check duplicated it,
  // tested chunks[0] (which is the byline/author block on most themes) and triple-flagged one symptom.
  // Deliberately not added here; see plan/google-discover.md.
  // #55 group A: site-wide indexing alarm, AI-search controls, CrUX field data, non-brand decline.
  ...SIGNAL_CHECKS,
  // #55 group B: redirect hygiene (item 3).
  ...REDIRECT_CHECKS,
  // #55 group B: ecommerce (item 10).
  ...ECOMMERCE_CHECKS,
  // #55 group C: cross-host canonicals + hreflang validation (item 6).
  ...HREFLANG_CHECKS,
  // #55 group C: asset checks (item 7).
  ...ASSET_CHECKS,
  // #55 group D: soft-404 handling + host variants, from the crawl's site probes (item 8).
  ...PROBE_CHECKS,
  // #55 group E: JS-render divergence from render_audit (item 9).
  ...RENDER_CHECKS,
  // #79 quick wins: internal nofollow, robots.txt reachability and lint, sitemap validity and size.
  ...HYGIENE_CHECKS,
  // Page detail recorded from 1.2.0: duplicate and misplaced head tags, identical pages, forms.
  ...HTML_CHECKS,
  // Shops, job sites, travel and local, publishers: each fires only where its markup or wording is present.
  ...INDUSTRY_CHECKS,
  ...LINK_CHECKS,
];

// ── Google Discover helpers (article-eligibility + directive/schema parsing) ──
// The article-family @types Discover surfaces. isDiscoverEligible gates every discover-* check.
const DISCOVER_TYPES = ['article', 'newsarticle', 'blogposting', 'liveblogposting', 'profilepage', 'reportagenewsarticle', 'opinionnewsarticle', 'reviewnewsarticle', 'techarticle', 'scholarlyarticle'];
// Coarse SQL prefilter — narrows rows before the precise isDiscoverEligible() JSON parse (a slightly
// wide net on the raw JSON, always confirmed in JS). Keeps every discover-* check off a full scan.
const DISCOVER_PREFILTER = `status_code=200 AND indexable=1 AND ${HTML_CT} AND (json_ld LIKE '%Article%' OR json_ld LIKE '%BlogPosting%' OR json_ld LIKE '%ProfilePage%' OR og_tags LIKE '%article%')`;
// Every @type a node declares (string or array, e.g. ["Article","BlogPosting"]) comes from schemaTypes.typesOf;
// templates.nodeType() returns only the first entry, which misreads array types.
// SQL prefilter for the article family. 'BlogPosting' / 'SocialMediaPosting' don't contain the word
// 'Article', so a LIKE '%Article%' prefilter silently skipped BlogPosting-only pages.
// Outbound links joined to their checked status (#36), grouped by linking page.
function externalByPage(c: CheckContext, where: string): { urlKey: string; outbound: number; items: { target: string; status: number | null; error: string | null; finalUrl: string | null; anchor: string | null; toHomepage: boolean }[] }[] {
  const pathOf = (u: string | null): string => { try { return new URL(u ?? '').pathname; } catch { return ''; } };
  const byPage = new Map<string, { urlKey: string; outbound: number; items: any[] }>();
  for (const r of rows(c, `SELECT l.source_key src, l.target_url target, l.anchor_text anchor, s.status, s.error, s.final_url finalUrl,
      (SELECT external_links FROM pages p WHERE p.url_key = l.source_key) outbound
    FROM links l JOIN external_link_status s ON s.url_key = l.target_key
    WHERE l.is_internal = 0 AND ${where} ORDER BY l.source_key`)) {
    const page = byPage.get(r.src) ?? byPage.set(r.src, { urlKey: r.src, outbound: r.outbound ?? 0, items: [] }).get(r.src)!;
    if (page.items.some((i: any) => i.target === r.target)) continue;
    page.items.push({ target: r.target, status: r.status, error: r.error, finalUrl: r.finalUrl, anchor: r.anchor || null,
      toHomepage: pathOf(r.target).replace(/\/+$/, '') !== '' && pathOf(r.finalUrl).replace(/\/+$/, '') === '' });
  }
  return [...byPage.values()];
}
/** A target on a public hostname: a single-label host (http://umbrel/, http://localhost/) is a LAN or example address, never a dead public link. */
const isPublicTarget = (u: string): boolean => { try { const h = new URL(u).hostname; return h.includes('.') && !h.endsWith('.local') && !h.endsWith('.localhost'); } catch { return false; } };
const ARTICLE_LIKE = `(json_ld LIKE '%Article%' OR json_ld LIKE '%Posting%')`;
const ARTICLE_TYPES = /^(article|blogposting|newsarticle|techarticle|scholarlyarticle|reportagenewsarticle|analysisnewsarticle|opinionnewsarticle|reviewnewsarticle|backgroundnewsarticle|socialmediaposting|liveblogposting)$/;
// Array-@type aware: Yoast emits @type ["Article","BlogPosting"].
function isArticleNode(n: unknown): boolean { return typesOf(n).some(t => ARTICLE_TYPES.test(t)); }
// True when an author value carries a real name, directly or via an @id reference to a node in the
// same page graph (Yoast: "author": {"@id": "…#/schema/person/…"} with the Person declared once).
function authorNamer(nodes: unknown[]): (v: unknown) => boolean {
  const byId = new Map<string, any>();
  for (const n of nodes as any[]) if (n && typeof n['@id'] === 'string') byId.set(n['@id'], n);
  const hasName = (o: any): boolean => !!o && typeof o.name === 'string' && o.name.trim().length > 0;
  const named = (v: any, depth = 0): boolean => {
    if (!v || depth > 3) return false;
    if (typeof v === 'string') return v.trim().length > 0;
    if (Array.isArray(v)) return v.some(x => named(x, depth + 1));
    if (typeof v !== 'object') return false;
    if (hasName(v)) return true;
    return typeof v['@id'] === 'string' && hasName(byId.get(v['@id']));
  };
  return (v: unknown) => named(v);
}
// JSON-LD nodes whose @type set intersects the article family (array-@type aware).
function discoverArticleNodes(jsonLd: string | null): unknown[] {
  return parseJsonLdNodes(jsonLd).filter(n => typesOf(n).some(t => DISCOVER_TYPES.includes(t)));
}
const OG_REQUIRED = ['og:title', 'og:description', 'og:image'] as const;
function parseOg(ogTags: string | null): Record<string, string> {
  if (!ogTags) return {};
  try { const o = JSON.parse(ogTags); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; }
}
// A page is Discover-eligible if its JSON-LD declares an article-family node. If it has typed JSON-LD
// but NO article node, JSON-LD is AUTHORITATIVE → not eligible, even when og:type=article — Yoast/WP
// stamps og:type=article on every non-front page (so /blog, /about, /contact would otherwise qualify).
// og:type is the fallback ONLY when there is no typed JSON-LD to judge from.
function isDiscoverEligible(jsonLd: string | null, ogTags: string | null): boolean {
  if (discoverArticleNodes(jsonLd).length) return true;
  if (parseJsonLdNodes(jsonLd).some(n => typesOf(n).length)) return false;
  return (parseOg(ogTags)['og:type'] ?? '').toLowerCase() === 'article';
}
// max-image-preview:large can be set via the robots meta OR the X-Robots-Tag header; either counts.
function hasMaxImagePreviewLarge(robots: string | null, xrt: string | null): boolean {
  return `${robots ?? ''} ${xrt ?? ''}`.toLowerCase().replace(/\s+/g, '').includes('max-image-preview:large');
}
// A DELIBERATE preview restriction (none / standard / nosnippet) — the site chose to limit previews, so
// "missing max-image-preview:large" is not an issue to raise (image-preview-restricted covers these).
function hasPreviewRestriction(robots: string | null, xrt: string | null): boolean {
  const s = `${robots ?? ''} ${xrt ?? ''}`.toLowerCase().replace(/\s+/g, '');
  return s.includes('max-image-preview:none') || s.includes('max-image-preview:standard') || s.includes('nosnippet');
}
// Does a schema node declare a usable image? (string URL, {url|contentUrl|@id} object, or array of either.)
function hasSchemaImage(node: unknown): boolean {
  const img = (node as { image?: unknown } | null)?.image;
  const one = (v: unknown): boolean => typeof v === 'string' ? v.trim().length > 0
    : !!v && typeof v === 'object' && !Array.isArray(v) && !!((v as any).url || (v as any).contentUrl || (v as any)['@id']);
  return Array.isArray(img) ? img.some(one) : one(img);
}

/** A page can only be called missing from the sitemaps once every one of them was read to its end. */
function sitemapUnread(c: CheckContext): string | null {
  const bad = rows(c, `SELECT url, walk_capped w FROM sitemap_files WHERE walk_capped = 1 OR (source IN ('robots', 'index') AND outcome <> 'ok') ORDER BY url`);
  if (!bad.length) return null;
  return bad.some(b => b.w) ? 'The site has more sitemaps than a crawl reads, so pages missing from them can\'t be told apart.'
    : `${bad.length === 1 ? `The sitemap ${bad[0].url}` : `${bad.length} sitemaps`} could not be read, so pages missing from the sitemaps can't be told apart. Fix that first, then crawl again.`;
}
const sitemapHasRows = (c: CheckContext): boolean =>
  ((c.db.prepare('SELECT COUNT(*) n FROM sitemap_urls').get() as { n: number }).n) > 0;
