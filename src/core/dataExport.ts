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
import { siteRowsFor } from './gscSiteTotals.js';
import { queryRowsFor } from './gscQueryTotals.js';
import { lazy, queryTab, today, writeTabs, type ExportFormat, type QueryTab, type Tab } from './exportTabs.js';
import { siteTabs } from './research/workbooks.js';
import { getSiteProfile } from './siteProfile.js';
import { LOCATION_LABEL } from './PortfolioStore.js';
import type { Cell, SheetColumn } from './workbook.js';
import { CHECKS } from '../audit/checks.js';
import { LATEST_COMPLETED_RUN_WHERE } from '../audit/history.js';
import { WORKSTREAMS, workstreamOf } from '../audit/workstreams.js';

export type { ExportFormat };
export interface DataExport { domain: string; file: string; counts: Record<string, number> }

const GSC = 'Search Console', MEASURED = 'Measured', CRAWL = 'Your crawl', AUDIT = 'Your crawl, checked by the audit', DFS_LINKS = 'DataForSEO backlinks', FOUND = 'Sampled: links its crawler has found';
const rate = (c: string, i: string): string => `ROUND(100.0 * ${c} / NULLIF(${i}, 0), 2)`;

/** The Search Console tables: the chosen period beside the same number of days before it. */
function gscTables(db: Database.Database, days: number): QueryTab[] {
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
  const by = (name: string, about: string, table: string, key: string, group: string, needs?: string): QueryTab => {
    const c = compared(table);
    return { name, about, dates: c.dates, needs, source: GSC, basis: MEASURED, args: [{ from: c.from, to: c.to, pTo: c.pTo, lo: c.lo }],
      sql: `SELECT ${key}, ${c.cols} FROM ${table} WHERE date BETWEEN @lo AND @to GROUP BY ${group} ORDER BY "Clicks|n" DESC, "Impressions|n" DESC` };
  };
  const pages = pageRowsFor(db, to, days).table;
  const hidden = 'Google hides rare searches, so these add up to less than the page totals.';
  const site = siteRowsFor(db, to, days), span = first(site);
  return [
    { name: 'Google by date', about: `Every day held, all pages. ${site !== pages || pages === PAGE_ROWS ? 'Complete totals.' : hidden}`, source: GSC, basis: MEASURED, dates: `${span} to ${to}`, args: [{ to }],
      sql: `SELECT date "Date|d", SUM(clicks) "Clicks|n", SUM(impressions) "Impressions|n", ${rate('SUM(clicks)', 'SUM(impressions)')} "CTR %|n", ROUND(SUM(position * impressions) / NULLIF(SUM(impressions), 0), 1) "Average position|n" FROM ${site} WHERE date <= @to GROUP BY date ORDER BY date DESC` },
    by('Google queries', `What people searched. ${hidden}`, queryRowsFor(db, to, days * 2).table, 'query "Query"', 'query'),
    by('Google pages', 'Clicks and impressions per page, hidden searches included.', pages, 'MIN(page) "Page|u"', 'page_key'),
    by('Google queries by page', `Which page showed for which search. ${hidden}`, GSC_ROWS, 'query "Query", MIN(page) "Page|u"', 'query, page_key'),
    by('Google countries', `By country (three-letter code). ${hidden}`, GSC_COUNTRY_ROWS, 'UPPER(country) "Country"', 'country', GSC_COUNTRY_ROWS),
    by('Google devices', `By device. ${hidden}`, GSC_DEVICE_ROWS, 'device "Device"', 'device', GSC_DEVICE_ROWS),
    { name: 'Google AI, Lens, Discover', about: 'Pages shown in Google\'s AI features, Lens and Discover. These are separate from the web figures: do not add them together.', source: GSC, basis: MEASURED, dates, needs: 'gsc_surface_totals', args: [{ from, to }],
      sql: `SELECT CASE surface WHEN 'ai_web' THEN 'AI Overviews and AI Mode' WHEN 'ai_visual' THEN 'AI results in Lens' WHEN 'ai_discover' THEN 'AI results in Discover' WHEN 'visual' THEN 'Lens' WHEN 'discover' THEN 'Discover' ELSE surface END "Where", MIN(page) "Page|u", SUM(clicks) "Clicks|n", SUM(impressions) "Impressions|n" FROM gsc_surface_totals WHERE date BETWEEN @from AND @to GROUP BY surface, page_key ORDER BY surface, 4 DESC` },
  ];
}

/** Everything else that is one stored table each. */
const STORED: QueryTab[] = [
  { name: 'Google index status', about: 'What Google says about each inspected page.', needs: 'url_inspection', on: 'inspected_at', source: 'Search Console URL Inspection', basis: 'Measured',
    sql: `SELECT url "Page|u", coverage_state "Status", last_crawl_time "Last crawled by Google|d", google_canonical "Google's canonical|u", user_canonical "Your canonical|u", crawled_as "Crawled as", page_fetch_state "Fetch", robots_txt_state "robots.txt", inspected_at "Inspected|d" FROM url_inspection ORDER BY url` },
  { name: 'Field speed', about: 'What real Chrome visitors experienced (p75: three in four visits were at least this good).', needs: 'crux_metrics', on: 'fetched_at', source: 'Chrome UX Report', basis: 'Measured',
    sql: `SELECT target "Site or page|u", form_factor "Device", metric "Metric", period_last "28 days ending|d", p75 "p75|n", ROUND(good * 100, 1) "Good %|n", ROUND(ni * 100, 1) "Needs improvement %|n", ROUND(poor * 100, 1) "Poor %|n" FROM crux_metrics ORDER BY target, form_factor, metric, period_last DESC` },
  { name: 'External links', about: 'Links from this site to other sites, and whether they still work.', needs: 'external_link_status', on: 'checked_at', source: 'The linked pages', basis: 'Read from the pages',
    sql: `WITH l AS MATERIALIZED (SELECT target_url, COUNT(*) n, MIN(source_key) example FROM links WHERE is_internal = 0 GROUP BY target_url)
      SELECT e.url "Link|u", e.status "Status|n", e.final_url "Ends at|u", e.verdict "Verdict", l.n "Links to it|n", l.example "Example page|u", e.checked_at "Checked|d" FROM external_link_status e LEFT JOIN l ON l.target_url = e.url ORDER BY COALESCE(e.status, 999) DESC, e.url` },
  { name: 'Referring domains', about: 'Sites linking here, from the latest backlink pull. Rank is DataForSEO\'s 0-1000 domain rank.', needs: 'referring_domains', on: 'snapshot_at', source: DFS_LINKS, basis: FOUND,
    sql: `SELECT domain "Domain", rank "Rank|n", backlinks "Links|n", referring_pages "Pages linking|n", nofollow_pages "Pages with nofollow|n", spam_score "Spam score|n", first_seen "First seen|d", lost_date "Lost|d" FROM referring_domains WHERE snapshot_at = (SELECT MAX(snapshot_at) FROM referring_domains) ORDER BY rank DESC` },
  { name: 'Backlinks by page', about: 'Which pages here other sites link to.', needs: 'page_backlinks', on: 'fetched_at', source: DFS_LINKS, basis: FOUND,
    sql: `SELECT url "Page|u", backlinks "Links|n", referring_domains "Domains|n", dofollow "Followed links|n", status_code "Page status|n", trust_flow "Trust Flow|n", fetched_at "Pulled|d" FROM page_backlinks ORDER BY referring_domains DESC, backlinks DESC` },
  { name: 'Backlink anchors', about: 'The words other sites link with, from the latest pull.', needs: 'backlink_anchors', on: 'snapshot_at', source: DFS_LINKS, basis: FOUND,
    sql: `SELECT anchor "Anchor text", kind "Kind", backlinks "Links|n", referring_domains "Domains|n", first_seen "First seen|d", lost_date "Lost|d" FROM backlink_anchors WHERE snapshot_at = (SELECT MAX(snapshot_at) FROM backlink_anchors) ORDER BY referring_domains DESC` },
  { name: 'Backlinks by month', about: 'Referring domains gained and lost each month.', needs: 'backlink_history', on: 'fetched_at', source: DFS_LINKS, basis: FOUND,
    sql: `SELECT date "Month|d", backlinks "Links|n", referring_domains "Domains|n", new_referring_domains "Domains gained|n", lost_referring_domains "Domains lost|n" FROM backlink_history ORDER BY date DESC` },
  { name: 'Link prospects', about: 'Sites that link to competitors but not here.', needs: 'link_prospects', on: 'fetched_at', source: DFS_LINKS, basis: FOUND,
    sql: `SELECT domain "Domain", intersections "Competitors it links to|n", (SELECT group_concat(value, ', ') FROM json_each(linked_targets)) "Which", domain_trust "Rank|n", trust_flow "Trust Flow|n", spam_score "Spam score|n", CASE dofollow WHEN 1 THEN 'yes' ELSE 'no' END "Followed" FROM link_prospects ORDER BY dofollow DESC, COALESCE(trust_flow, 0) DESC, domain_trust DESC` },
  { name: 'Rankings by month', about: 'DataForSEO\'s estimate of how many keywords rank where.', needs: 'rank_history', on: 'fetched_at', source: 'DataForSEO', basis: 'Estimated',
    sql: `SELECT period "Month|d", pos_1_3 "Positions 1-3|n", pos_4_10 "Positions 4-10|n", pos_11_20 "Positions 11-20|n", pos_21_100 "Positions 21-100|n", keyword_count "Keywords|n", ROUND(etv) "Estimated monthly visits|n" FROM rank_history ORDER BY period DESC` },
  { name: 'Content to-dos', about: 'Saved content recommendations, their status and what each rests on.', needs: 'recon_todo', on: 'created_at', source: 'Your crawl; Search Console; Google results', basis: 'Suggestions, with their evidence',
    sql: `SELECT url_key "Page|u", query "Query", action "Action", rationale "Why", evidence "Evidence", status "Status", outcome "Outcome", notes "Notes", ROUND(priority) "Priority|n", created_at "Added|d", updated_at "Changed|d" FROM recon_todo ORDER BY priority DESC` },
  { name: 'Content studied', about: 'What Google showed for each page and search studied for those recommendations.', needs: 'recon_page', on: 'researched_at', source: 'Google results; Search Console', basis: 'Sampled: one look at the results',
    sql: `SELECT url_key "Page|u", query "Query", verdict "Finding", verdict_note "Why", organic_rank "Position in Google|n", ROUND(gsc_position, 1) "Average position, Search Console|n", gsc_impressions "Impressions|n", CASE aio_present WHEN 1 THEN 'Yes' WHEN 0 THEN 'No' END "AI Overview shown", CASE aio_cites_us WHEN 1 THEN 'Yes' WHEN 0 THEN 'No' END "It cites you", CASE video_present WHEN 1 THEN 'Yes' WHEN 0 THEN 'No' END "Videos shown", competitors "Who ranks above", researched_at "Studied|d" FROM recon_page ORDER BY gsc_impressions DESC` },
  { name: 'Special results in Google', about: 'Clicks and impressions from each special look in Google, by day.', needs: 'gsc_appearance_totals', source: GSC, basis: MEASURED,
    sql: `SELECT appearance "Look", date "Date|d", clicks "Clicks|n", impressions "Impressions|n", CASE WHEN impressions > 0 THEN ROUND(position, 1) END "Average position|n" FROM gsc_appearance_totals WHERE impressions > 0 ORDER BY date DESC, impressions DESC` },
  { name: 'Changes at Google', about: 'What was different the next time a page was inspected.', needs: 'inspection_change', on: 'at', source: 'Search Console URL Inspection', basis: MEASURED,
    sql: `SELECT url "Page|u", kind "What changed", was "Was", now "Now", at "Seen on|d" FROM inspection_change ORDER BY at DESC, id DESC` },
  { name: 'Search intent', about: 'Why people make each search.', needs: 'keyword_intent', on: 'fetched_at', source: 'DataForSEO', basis: 'Estimated', sql: `SELECT keyword "Keyword", intent "Reason for searching", ROUND(probability * 100) "Confidence %|n", fetched_at "Read on|d" FROM keyword_intent ORDER BY keyword` },
  { name: 'Search features', about: 'Special results on the pages this site ranks for, and how often it is on page one there.', needs: 'serp_footprint', on: 'fetched_at', source: 'DataForSEO', basis: 'Volume estimated; features sampled',
    sql: `SELECT s.target "Site", s.location "Country", s.fetched_at "Read on|d", s.sample_keywords "Keywords read|n", json_extract(j.value, '$.label') "Feature", json_extract(j.value, '$.keywords') "Keywords with it|n", json_extract(j.value, '$.volume') "Searches a month|n", json_extract(j.value, '$.volumeSharePct') "Share of searches %|n", json_extract(j.value, '$.page1Keywords') "Page-one keywords|n", json_extract(j.value, '$.page1SharePct') "Page-one share %|n" FROM serp_footprint s, json_each(s.features) j ORDER BY s.fetched_at DESC, s.target, 7 DESC` },
  { name: 'Market size', about: 'Topics in this market, with the demand for each and the share of visits each site takes.', needs: 'market_sizing', on: 'fetched_at', source: 'DataForSEO', basis: 'Estimated',
    sql: `SELECT m.fetched_at "Read on|d", json_extract(m.payload, '$.location') "Country", json_extract(c.value, '$.head') "Topic", json_extract(c.value, '$.keywords') "Keywords|n", json_extract(c.value, '$.volume') "Searches a month|n", s.key "Site", s.value "Share of visits %|n" FROM market_sizing m, json_each(m.payload, '$.clusters') c, json_each(c.value, '$.sov') s ORDER BY m.fetched_at DESC, 5 DESC` },
  { name: 'Similar pages', about: 'Pairs of pages that say nearly the same thing. 100 means the same meaning.', needs: 'near_duplicates', on: 'computed_at', source: CRAWL, basis: 'A model\'s reading, on this machine',
    sql: `SELECT url_key_a "Page|u", url_key_b "Similar page|u", ROUND(similarity * 100, 1) "How alike %|n", computed_at "Compared|d" FROM near_duplicates ORDER BY similarity DESC` },
  { name: 'Pages after scripts run', about: 'What a page holds before and after its JavaScript runs.', needs: 'render_audit', on: 'rendered_at', source: 'Your pages, opened in a browser', basis: MEASURED,
    sql: `SELECT url_key "Page|u", raw_word_count "Words before|n", rendered_word_count "Words after|n", raw_internal_links "Internal links before|n", rendered_internal_links "Internal links after|n", raw_title "Title before", rendered_title "Title after", raw_canonical "Canonical before|u", rendered_canonical "Canonical after|u", raw_robots "Robots tag before", rendered_robots "Robots tag after", rendered_at "Opened|d" FROM render_audit ORDER BY url_key` },
  { name: 'Page speed tests', about: 'One test of each page in a lab.', needs: 'page_cwv', on: 'fetched_at', source: 'Lighthouse, run by Google or DataForSEO', basis: 'Sampled: one test',
    sql: `SELECT url "Page|u", CASE for_mobile WHEN 1 THEN 'Phone' ELSE 'Desktop' END "Device", ROUND(performance * 100) "Score (0-100)|n", ROUND(lcp_ms) "Largest content shown (ms)|n", ROUND(cls, 3) "Layout shift|n", ROUND(tbt_ms) "Blocking time (ms)|n", fetched_at "Tested|d" FROM page_cwv ORDER BY performance` },
  { name: 'Field speed details', about: 'How visits split by device, page type and how people arrived.', needs: 'crux_fractions', source: 'Chrome UX Report', basis: MEASURED,
    sql: `SELECT target "Site or page|u", form_factor "Device", metric "Metric", bucket "Part", ROUND(fraction * 100, 1) "Share %|n", period_last "28 days ending|d" FROM crux_fractions ORDER BY target, metric, period_last DESC, fraction DESC` },
  { name: 'Pages by topic', about: 'The Wikidata topic each page was matched to. Check before relying on one.', needs: 'page_entity', on: 'fetched_at', source: 'Wikidata', basis: 'Matched by name', sql: `SELECT url_key "Page|u", label "Topic", description "What it is", qid "Wikidata", source "Matched on" FROM page_entity ORDER BY label` },
  { name: 'Topic links', about: 'How those topics relate to each other.', needs: 'entity_edge', source: 'Wikidata', basis: 'As published', sql: `SELECT qid "Wikidata", relation "Relation", related_qid "Related to" FROM entity_edge ORDER BY qid` },
  { name: 'Ready for AI agents', about: 'What the site offers to AI agents, and how to add the rest.', needs: 'agent_readiness', on: 'checked_at', source: 'Your site', basis: MEASURED,
    sql: `SELECT json_extract(j.value, '$.category') "Part", json_extract(j.value, '$.label') "Check", CASE json_extract(j.value, '$.present') WHEN 1 THEN 'Yes' ELSE 'No' END "Found", json_extract(j.value, '$.detail') "Detail", json_extract(j.value, '$.fix') "How to add it", a.score "Score, whole site (0-100)|n", a.checked_at "Checked|d" FROM agent_readiness a, json_each(a.checks) j` },
  { name: 'AI crawlers in robots.txt', about: 'What robots.txt tells each AI crawler.', needs: 'agent_readiness', on: 'checked_at', source: 'Your robots.txt', basis: 'As published',
    sql: `SELECT json_extract(j.value, '$.bot') "Crawler", json_extract(j.value, '$.operator') "Company", json_extract(j.value, '$.group') "Used for", REPLACE(json_extract(j.value, '$.verdict'), '-', ' ') "What it says", json_extract(j.value, '$.inherits') "From the rule for all", a.checked_at "Checked|d" FROM agent_readiness a, json_each(a.bots) j` },
  { name: 'Sitemap files', about: 'Each sitemap file, and whether it could be read.', needs: 'sitemap_files', on: 'fetched_at', source: 'Your site', basis: MEASURED, sql: `SELECT url "Sitemap|u", outcome "Result", http_status "Reply|n", kind "Kind", entries "Addresses|n", bytes "Bytes|n", invalid_locs "Bad addresses|n", fetched_at "Read on|d" FROM sitemap_files ORDER BY url` },
  { name: 'Security certificates', about: 'The certificate each host shows, and when it ends.', needs: 'tls_certs', on: 'fetched_at', source: 'Your site', basis: MEASURED, sql: `SELECT host "Host", CASE reached WHEN 1 THEN 'Yes' ELSE 'No' END "Reached", valid_from "Valid from|d", valid_to "Valid to|d", issuer "Issued by", alt_names "Hosts it covers", auth_error "Problem", COALESCE(error, '') "Could not connect", fetched_at "Checked|d" FROM tls_certs ORDER BY host` },
  { name: 'Test requests', about: 'Extra addresses requested to see how the site answers, such as a page that does not exist.', needs: 'probes', on: 'probed_at', source: 'Your site', basis: MEASURED,
    sql: `SELECT url "Address|u", variant_type "Why", status "First reply|n", final_url "Ends at|u", final_status "Last reply|n", canonical "Canonical|u", title "Title", verdict "Finding", error "Problem", probed_at "Tested|d" FROM probes ORDER BY probed_at DESC, id` },
  { name: 'Scripts and styles', about: 'Every script and stylesheet the pages load.', needs: 'page_resources', source: CRAWL, basis: MEASURED, sql: `SELECT resource_url "File|u", MIN(type) "Kind", MIN(party) "Whose", COUNT(DISTINCT page_key) "Pages|n", MAX(is_async) "Async|n", MAX(is_defer) "Deferred|n" FROM page_resources GROUP BY resource_url ORDER BY 4 DESC` },
  { name: 'Files checked', about: 'Scripts and stylesheets requested for their size and caching.', needs: 'resource_assets', on: 'checked_at', source: 'Your site', basis: MEASURED, sql: `SELECT url "File|u", type "Kind", status "Reply|n", content_length "Bytes|n", content_type "Type", cache_control "Caching", used_on "Pages|n", checked_at "Checked|d" FROM resource_assets ORDER BY content_length DESC` },
  { name: 'Crawl problems', about: 'Addresses the crawls could not read.', needs: 'errors', on: 'created_at', source: CRAWL, basis: MEASURED, sql: `SELECT url "Address|u", error_type "Kind", error_message "What happened", created_at "When|d" FROM errors ORDER BY created_at DESC` },
  { name: 'Crawl history', about: 'Every crawl held.', needs: 'crawl_metadata', on: 'started_at', source: CRAWL, basis: MEASURED, sql: `SELECT started_at "Started|d", base_url "From|u", status "Result", urls_crawled "Pages read|n", urls_failed "Failed|n", urls_skipped "Skipped|n", ROUND(duration_ms / 1000.0) "Seconds|n" FROM crawl_metadata ORDER BY started_at DESC` },
  { name: 'Audit commentary', about: 'What Claude wrote about each audit, part by part.', needs: 'audit_commentary', on: 'written_at', source: 'Written by Claude from that audit', basis: 'A model\'s reading, with its own judgements',
    sql: `SELECT c.written_at "Written|d", json_extract(j.value, '$.heading') "Heading", json_extract(j.value, '$.text') "Text", c.run_id "Audit" FROM audit_commentary c, json_each(c.body) j ORDER BY c.written_at DESC, j.key` },
  { name: 'Usual click rates', about: 'The share of people who click a result in each place on this site, and the published figure beside it. One set for each day it was worked out.', needs: 'click_rate', on: 'computed_at', source: GSC, basis: 'Measured where it says so; the rest filled in from it',
    sql: `SELECT gsc_end "Last day measured|d", CASE ai_group WHEN -1 THEN 'All pages' WHEN 0 THEN 'Under 5%' WHEN 1 THEN '5% to 20%' WHEN 2 THEN '20% to 50%' ELSE 'Half or more' END "Share shown in Google''s AI answers", CASE position WHEN 11 THEN '11 to 20' ELSE position END "Place", ROUND(rate * 100, 2) "Usual click rate %|n", ROUND(published * 100, 1) "Published figure %|n", CASE measured WHEN 1 THEN 'Yes' ELSE 'No' END "Measured here", searches "Searches|n", impressions "Impressions|n", clicks "Clicks|n" FROM click_rate ORDER BY gsc_end DESC, ai_group, position` },
  { name: 'Wikipedia clicks', about: 'Visits to the Wikipedia articles on your subjects, and what their readers opened next.', needs: 'wiki_interest', on: 'checked_at', source: 'Wikipedia reader clicks', basis: MEASURED,
    sql: `SELECT w.topic "Subject", w.article "Article", w.lang "Language", w.month "Month", w.search_visits "Visits from search engines|n", w.all_visits "All visits|n", json_extract(j.value, '$.name') "Opened next", json_extract(j.value, '$.clicks') "Times opened|n", json_extract(j.value, '$.search') "Its own visits from search engines|n" FROM wiki_interest w LEFT JOIN json_each(w.next) j ORDER BY w.month DESC, w.search_visits DESC` },
  { name: 'Earlier results', about: 'Every reading of the results whose own tab shows only the newest: AI readiness, speed tests, links to a page, link prospects, similar pages, content studied, news lookups and live checks.', needs: 'result_history', on: 'at', source: 'As in the tab of the same subject', basis: 'As in the tab of the same subject',
    sql: `SELECT h.kind "What was measured", h.key "Of what", h.at "When|d", REPLACE(j.key, '_', ' ') "Figure", CAST(j.value AS TEXT) "Value" FROM result_history h, json_each(h.data) j WHERE j.type NOT IN ('array', 'object', 'null') ORDER BY h.kind, h.key, h.at DESC` },
  { name: 'Page history', about: 'Each page as every past crawl found it: the way to see when a title, status or canonical changed.', needs: 'page_snapshots', on: 'captured_at', source: CRAWL, basis: MEASURED,
    sql: `SELECT url_key "Page|u", captured_at "Crawled|d", status_code "Status|n", CASE indexable WHEN 1 THEN 'Yes' WHEN 0 THEN 'No' END "Can be indexed", indexable_reason "Why not", title "Title", meta_description "Description", h1 "Main heading", canonical_key "Canonical|u", robots "Robots tag", word_count "Words|n", schema_types "Markup", ROUND(ipr, 1) "Internal link strength (0-100)|n", click_depth "Clicks from home|n", inlink_count "Internal links in|n" FROM page_snapshots ORDER BY url_key, captured_at DESC` },
  { name: 'Audit history', about: 'Every audit held, with its health score.', needs: 'audit_runs', on: 'started_at', source: AUDIT, basis: MEASURED, sql: `SELECT started_at "Started|d", status "Result", finding_count "Findings|n", ROUND(health_score) "Health (0-100)|n", health_error_pages "Pages with a serious problem|n", health_total_pages "Pages|n" FROM audit_runs ORDER BY started_at DESC` },
];

/** What the user told the console about the site, and its robots.txt. A suggestion that was never confirmed is not theirs, so it is left out. */
function siteFileTabs(adb: AuditDatabase, siteUrl: string): Tab[] {
  const p = getSiteProfile(adb, siteUrl), rows: Cell[][] = [];
  if (p.siteType) rows.push(['Kind of site', p.siteType]);
  for (const [label, list] of [['Brand name', p.brandNames], ['Competitor', p.competitors], ['Country', p.markets.map(m => LOCATION_LABEL[Number(m)] ?? String(m))], ['Topic', p.topics]] as const) for (const x of list) rows.push([label, x]);
  const robots = adb.db.prepare('SELECT origin, status, body, fetched_at at FROM robots_txt ORDER BY origin').all() as { origin: string; status: number; body: string | null; at: string }[];
  const sections = adb.db.prepare(`SELECT name, (SELECT group_concat(value, ', ') FROM json_each(patterns)) FROM site_section ORDER BY rowid`).raw().all() as Cell[][];
  return [
    ...(rows.length ? [{ about: 'What you told the console about this site.', source: 'You', sheet: { name: 'Site profile', columns: [{ label: 'What', width: 24 }, { label: 'Value', width: 60 }], rows } }] : []),
    ...(sections.length ? [{ about: 'The sections you split the site into, and the addresses in each.', source: 'You', sheet: { name: 'Site sections', columns: [{ label: 'Section', width: 30 }, { label: 'Addresses', width: 80 }], rows: sections } }] : []),
    ...(robots.length ? [{ about: 'The file as it was at the last crawl, a line a row.', source: 'Your site', basis: 'As published', sheet: { name: 'Robots.txt', columns: [{ label: 'Site', kind: 'url' as const, width: 30 }, { label: 'Reply', kind: 'num' as const }, { label: 'Line', kind: 'num' as const }, { label: 'Text', width: 80 }, { label: 'Read on', kind: 'date' as const }],
      rows: robots.flatMap(r => (r.body == null ? [[r.origin, r.status, null, null, r.at]] : r.body.split(/\r?\n/).map((l, i): Cell[] => [r.origin, r.status, i + 1, l, r.at]))) } }] : []),
  ];
}

const SEVERITY: Record<string, string> = { crit: 'Critical', high: 'High', med: 'Medium', low: 'Low' };
const TONE = { issue: 'Fix', warn: 'Check', info: 'For information' };

function crawlTables(db: Database.Database): Tab[] {
  const o = explorerOverview(db);
  if (!o.pages) return [];
  const dates = `Crawled ${(o.crawledAt ?? '').slice(0, 10)}${o.clicksTo ? `. Clicks are the 28 days to ${o.clicksTo}` : ''}`;
  const table = (name: string, id: string, about: string, cols?: string[]): Tab | null => {
    if (!o.groups.find(g => g.id === id.split('.')[0])?.views.find(v => v.id === id)?.count) return null;
    return { about, source: CRAWL, basis: MEASURED, dates, sheet: { name, ...explorerStream(db, id, cols) } };
  };
  const summary: Tab = { about: 'What the crawl found, as counts. The same numbers as the dashboard\'s Crawl tab.', source: CRAWL, basis: MEASURED, dates, sheet: {
    name: 'Crawl summary', columns: [{ label: 'Group' }, { label: 'What', width: 44 }, { label: 'Kind' }, { label: 'URLs', kind: 'num' }],
    rows: o.groups.flatMap(g => g.views.filter(v => v.count != null).map(v => [g.label, v.label, TONE[v.tone], v.count])),
  } };
  return [summary,
    table('Crawled pages', 'pages.all', 'Every URL the crawl reached with every field recorded.', ALL_PAGE_COLUMNS),
    table('Images', 'images.all', EXPLORER_GROUPS.find(g => g.id === 'images')!.about),
    table('Redirects', 'redirects.all', 'Every address that redirects, and where it ends.'),
    table('Internal links', 'links.all', 'Every link from one page of this site to another. A page\'s links to itself are left out.'),
    table('Sitemap URLs', 'sitemaps.all', 'Every address in the XML sitemap.'),
  ].filter((t): t is Tab => t != null);
}

/** Evidence as readable text: "titleLength: 71; titlePx: 640". */
const evidenceText = (json: string): string => {
  try { return Object.entries(JSON.parse(json) as Record<string, unknown>).map(([k, v]) => `${k}: ${v != null && typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join('; '); } catch { return json; }
};

const fixText = (json: string): string => { try { return (JSON.parse(json) as { text?: string }).text ?? json; } catch { return json; } };

function issueTables(db: Database.Database): Tab[] {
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
    { about: 'One row per issue, most valuable first. Start here.', source: AUDIT, basis: MEASURED, dates, sheet: { name: 'Issues', columns: [{ label: 'Issue', width: 48 }, { label: 'Part of' }, { label: 'Severity', width: 12 }, n('Findings'), n('URLs'), { label: 'How to fix it', width: 100 }],
      rows: groups.map(g => [checks.get(g.id)?.title ?? g.id, job(g.id, g.category), SEVERITY[g.severity] ?? g.severity, g.n, g.urls, fixText(g.fix)]) } },
    { about: 'Every finding with its evidence, most valuable first.', source: AUDIT, basis: MEASURED, dates, sheet: { name: 'Findings', columns: [{ label: 'Issue', width: 48 }, { label: 'Severity', width: 12 }, { label: 'URL', kind: 'url' }, { label: 'Evidence', width: 80 }, { label: 'Part of' }],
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
    const query = (t: QueryTab): Tab | null => queryTab(db.db, t);
    const own = [...issueTables(db.db), ...gscTables(db.db, days).map(query), ...crawlTables(db.db), ...STORED.map(query)].filter((t): t is Tab => t != null);
    const more = siteTabs(dataDir, siteUrl);
    if (!own.length && !more.tabs.length) return null;
    const domain = targetForProperty(siteUrl);
    const { file, counts } = writeTabs(outDir, format, [...own, ...siteFileTabs(db, siteUrl), ...more.tabs], [
      `All data held for ${domain} (${siteUrl}), downloaded on ${today()}. Only this one site's data is here. A tab with nothing in it yet is left out.`, ...more.notes,
      ...(own.some(t => t.sheet.name === 'Backlinks by page') ? ['Trust Flow comes from Majestic, whose terms allow it for work on your own or your clients\' sites, and not for resale.'] : []),
      'Contact details, keys and webhooks are never in this file.',
    ]);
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
