/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * The crawl, sliced the way a desktop crawler slices it: groups (Response codes, Titles, Images...)
 * holding views (Missing, Duplicate, Over 60 characters...). ONE definition per view gives its count,
 * its rows on the dashboard and its rows in the export, so the three can't disagree. Free reads over
 * the latest crawl. Pages carry their Search Console clicks and sort by them, so the first row of any
 * list is the one that matters most.
 */
import { existsSync } from 'node:fs';
import type Database from 'better-sqlite3';
import { AuditDatabase } from './AuditDatabase.js';
import { dbPathFor } from './paths.js';
import { siteSections, useSection } from './siteSections.js';
import { HTML_CT, notPagination } from './sql.js';
import { TITLE_MAX_CHARS, TITLE_MIN_CHARS, META_DESC_MAX_CHARS, META_DESC_MIN_CHARS, HEAVY_IMAGE_BYTES } from './onPageLimits.js';
import { gscFreshness } from './gscFreshness.js';
import { pageRowsFor } from './gscPageTotals.js';

/** issue = fix it, warn = check it, info = a fact about the site. */
export type ViewTone = 'issue' | 'warn' | 'info';
type Source = 'pages' | 'images' | 'links' | 'redirects' | 'files' | 'sitemap';
interface ViewDef { id: string; label: string; tone: ViewTone; where: string; from?: Source; cols?: string[]; note?: string; /** SQL that finds a row when the crawl did not collect enough to say: the count is then unknown, not a number. */ unless?: string }
interface GroupDef { id: string; label: string; about: string; cols: string[]; views: ViewDef[]; from?: Source }

export interface ExplorerColumn { key: string; label: string; kind: 'url' | 'text' | 'num' }
export interface ExplorerOverview {
  crawledAt: string | null;
  pages: number;
  /** The names the list can be narrowed to. */
  sections: string[];
  /** Clicks window end, or null without Search Console data. */
  clicksTo: string | null;
  groups: { id: string; label: string; about: string; views: { id: string; label: string; tone: ViewTone; count: number | null; note?: string }[] }[];
}
export interface ExplorerRows { view: string; label: string; group: string; total: number; offset: number; columns: ExplorerColumn[]; rows: (string | number | null)[][] }

const IDX = `p.status_code = 200 AND p.indexable = 1 AND ${HTML_CT}`;
const HTML200 = `p.status_code = 200 AND ${HTML_CT}`;
const blank = (c: string): string => `(p.${c} IS NULL OR TRIM(p.${c}) = '')`;
const PAGE_ONE = notPagination('p.url_key');
const dup = (c: string): string => `${IDX} AND ${PAGE_ONE} AND NOT ${blank(c)} AND LOWER(TRIM(p.${c})) IN (SELECT LOWER(TRIM(p.${c})) FROM pages p WHERE ${IDX} AND ${PAGE_ONE} AND NOT ${blank(c)} GROUP BY 1 HAVING COUNT(*) > 1)`;
/** Path and query without the scheme and host, for the URL-format views. */
const PATH = `SUBSTR(p.url, INSTR(SUBSTR(p.url, 9), '/') + 8)`;
const header = (k: string): string => `${HTML200} AND COALESCE(json_extract(p.security_headers, '$.${k}'), '') = ''`;
const og = (k: string): string => `COALESCE(json_extract(p.og_tags, '$."${k}"'), '') = ''`;
const rel = (t: string): string => `(' ' || LOWER(COALESCE(l.rel, '')) || ' ') LIKE '% ${t} %'`;
/** Anchor text that says nothing about the target. */
const VAGUE = `LOWER(TRIM(l.anchor_text)) IN ('click here','here','read more','learn more','more','find out more','see more','view more','this','link','this page','this article','go','details','continue reading','full article')`;
/** No text, and no alt text on an image inside it either. */
const NO_ANCHOR = `TRIM(COALESCE(l.anchor_text, '')) = '' AND COALESCE(l.img_alt, '') = ''`;

/** Every column a view can show: SQL over the source's alias (p pages, i images, l links, r redirects, f files, s sitemap). */
const COLS: Record<string, { label: string; sql: string; kind: ExplorerColumn['kind'] }> = {
  url: { label: 'URL', sql: 'p.url_key', kind: 'url' },
  clicks: { label: 'Clicks (28 days)', sql: 't.clicks', kind: 'num' },
  impressions: { label: 'Impressions (28 days)', sql: 't.impressions', kind: 'num' },
  status: { label: 'Status', sql: 'p.status_code', kind: 'num' },
  type: { label: 'Content type', sql: 'p.content_type', kind: 'text' },
  indexable: { label: 'Indexable', sql: `CASE WHEN p.indexable = 1 THEN 'yes' ELSE 'no' END`, kind: 'text' },
  reason: { label: 'Why not indexable', sql: 'p.indexable_reason', kind: 'text' },
  title: { label: 'Title', sql: 'p.title', kind: 'text' },
  titleLen: { label: 'Title length', sql: 'p.title_length', kind: 'num' },
  titles: { label: 'Titles on page', sql: 'p.title_count', kind: 'num' },
  desc: { label: 'Meta description', sql: 'p.meta_description', kind: 'text' },
  descLen: { label: 'Description length', sql: 'p.meta_description_length', kind: 'num' },
  descs: { label: 'Descriptions on page', sql: 'p.meta_description_count', kind: 'num' },
  keywords: { label: 'Meta keywords', sql: 'p.meta_keywords', kind: 'text' },
  h1: { label: 'H1', sql: 'p.h1', kind: 'text' },
  h1Len: { label: 'H1 length', sql: 'LENGTH(p.h1)', kind: 'num' },
  h1s: { label: 'H1s on page', sql: 'p.h1_count', kind: 'num' },
  h1Second: { label: 'Second H1', sql: 'p.h1_second', kind: 'text' },
  h2: { label: 'First H2', sql: 'p.h2_first', kind: 'text' },
  h2s: { label: 'H2s on page', sql: 'p.h2_count', kind: 'num' },
  skips: { label: 'Skipped levels', sql: 'p.heading_skips', kind: 'num' },
  misplaced: { label: 'Tags found in the body', sql: 'p.head_tags_in_body', kind: 'text' },
  words: { label: 'Words', sql: 'p.word_count', kind: 'num' },
  textRatio: { label: 'Text share of HTML %', sql: 'p.text_ratio', kind: 'num' },
  sentences: { label: 'Sentences', sql: 'p.sentence_count', kind: 'num' },
  reading: { label: 'Reading ease (0-100)', sql: 'p.reading_ease', kind: 'num' },
  hash: { label: 'Content fingerprint', sql: 'p.content_hash', kind: 'text' },
  lang: { label: 'Language', sql: 'p.lang', kind: 'text' },
  robots: { label: 'Meta robots', sql: 'p.robots', kind: 'text' },
  xrobots: { label: 'X-Robots-Tag', sql: 'p.x_robots_tag', kind: 'text' },
  refresh: { label: 'Meta refresh', sql: 'p.meta_refresh', kind: 'text' },
  canonical: { label: 'Canonical', sql: 'p.canonical_url', kind: 'text' },
  canonicalHttp: { label: 'Canonical in HTTP header', sql: 'p.canonical_http', kind: 'text' },
  canonicals: { label: 'Canonicals on page', sql: 'p.canonical_count', kind: 'num' },
  next: { label: 'rel=next', sql: 'p.rel_next_url', kind: 'text' },
  prev: { label: 'rel=prev', sql: 'p.rel_prev_url', kind: 'text' },
  hreflang: { label: 'Hreflang entries', sql: `CASE WHEN p.hreflang IS NULL THEN 0 ELSE json_array_length(p.hreflang) END`, kind: 'num' },
  schema: { label: 'JSON-LD blocks', sql: `CASE WHEN p.json_ld IS NULL THEN 0 ELSE json_array_length(p.json_ld) END`, kind: 'num' },
  ogTitle: { label: 'og:title', sql: `json_extract(p.og_tags, '$."og:title"')`, kind: 'text' },
  ogImage: { label: 'og:image', sql: `json_extract(p.og_tags, '$."og:image"')`, kind: 'text' },
  card: { label: 'Twitter card', sql: `json_extract(p.twitter_tags, '$."twitter:card"')`, kind: 'text' },
  inlinks: { label: 'Internal links in', sql: 'p.inlink_count', kind: 'num' },
  outlinks: { label: 'Internal links out', sql: 'p.internal_links', kind: 'num' },
  external: { label: 'External links out', sql: 'p.external_links', kind: 'num' },
  depth: { label: 'Clicks from homepage', sql: 'p.click_depth', kind: 'num' },
  authority: { label: 'Internal authority (0-100)', sql: 'ROUND(p.ipr, 1)', kind: 'num' },
  ms: { label: 'Response time (ms)', sql: 'p.response_time_ms', kind: 'num' },
  kb: { label: 'HTML size (KB)', sql: 'ROUND(p.bytes / 1024.0, 1)', kind: 'num' },
  images: { label: 'Images', sql: 'p.image_count', kind: 'num' },
  noAlt: { label: 'Images without alt', sql: 'p.images_without_alt', kind: 'num' },
  mixed: { label: 'Insecure files', sql: 'p.mixed_content_count', kind: 'num' },
  forms: { label: 'Insecure forms', sql: 'p.insecure_forms', kind: 'num' },
  urlLen: { label: 'URL length', sql: 'LENGTH(p.url)', kind: 'num' },
  lastModified: { label: 'Last modified', sql: 'p.last_modified', kind: 'text' },

  image: { label: 'Image', sql: 'i.url', kind: 'url' },
  alt: { label: 'Alt text', sql: `CASE WHEN SUM(i.alt IS NULL) > 0 THEN '(no alt attribute)' WHEN MAX(i.alt) = '' THEN '(empty)' ELSE MAX(i.alt) END`, kind: 'text' },
  altLen: { label: 'Alt length', sql: `MAX(LENGTH(i.alt))`, kind: 'num' },
  imgKb: { label: 'File size (KB)', sql: 'MAX(ROUND(a.bytes / 1024.0, 1))', kind: 'num' },
  imgType: { label: 'File type', sql: 'MAX(a.content_type)', kind: 'text' },
  imgStatus: { label: 'Status', sql: 'MAX(a.status)', kind: 'num' },
  imgDims: { label: 'Width x height', sql: `MAX(CASE WHEN i.width IS NOT NULL OR i.height IS NOT NULL THEN COALESCE(i.width, '?') || ' x ' || COALESCE(i.height, '?') END)`, kind: 'text' },
  imgLoading: { label: 'Loading', sql: 'MAX(i.loading)', kind: 'text' },
  imgPages: { label: 'Pages using it', sql: 'COUNT(DISTINCT i.page_key)', kind: 'num' },
  imgPage: { label: 'Example page', sql: 'MIN(i.page_key)', kind: 'url' },

  linkFrom: { label: 'Linking page', sql: 'l.source_key', kind: 'url' },
  linkTo: { label: 'Links to', sql: 'l.target_url', kind: 'url' },
  anchor: { label: 'Link text', sql: 'l.anchor_text', kind: 'text' },
  linkAlt: { label: 'Image alt or label', sql: 'l.img_alt', kind: 'text' },
  placement: { label: 'Where on the page', sql: 'l.placement', kind: 'text' },
  linkRel: { label: 'rel', sql: 'l.rel', kind: 'text' },
  targetStatus: { label: 'Target status', sql: 'p.status_code', kind: 'num' },

  redirectFrom: { label: 'Redirecting URL', sql: 'r.url', kind: 'url' },
  redirectTo: { label: 'Ends at', sql: 'r.final_url', kind: 'url' },
  redirectStatus: { label: 'Status', sql: 'r.status', kind: 'num' },
  hops: { label: 'Hops', sql: 'r.hops', kind: 'num' },
  redirectLinks: { label: 'Internal links to it', sql: '(SELECT COUNT(*) FROM links l WHERE l.target_key = r.url_key)', kind: 'num' },

  file: { label: 'File', sql: 'f.resource_url', kind: 'url' },
  fileType: { label: 'Type', sql: 'f.type', kind: 'text' },
  party: { label: 'Served by', sql: `CASE f.party WHEN 'first' THEN 'this site' ELSE 'third party' END`, kind: 'text' },
  filePages: { label: 'Pages loading it', sql: 'COUNT(DISTINCT f.page_key)', kind: 'num' },
  fileHead: { label: 'In head on', sql: `COUNT(DISTINCT CASE WHEN f.position = 'head' THEN f.page_key END)`, kind: 'num' },

  sitemapUrl: { label: 'Sitemap URL', sql: 's.url', kind: 'url' },
  lastmod: { label: 'lastmod', sql: 's.lastmod', kind: 'text' },
};

/** FROM clause, default order and GROUP BY of each source. t = 28-day clicks per page. */
/** `page`: whose section a row belongs to. For a link, the page it is on. */
const SOURCES: Record<Source, { from: string; order: string; group?: string; page: string }> = {
  pages: { page: 'p.url_key', from: 'pages p LEFT JOIN t ON t.page_key = p.url_key', order: 'COALESCE(t.clicks, 0) DESC, COALESCE(p.inlink_count, 0) DESC, p.url_key' },
  images: { page: 'i.page_key', from: 'page_images i LEFT JOIN image_assets a ON a.url = i.url LEFT JOIN t ON t.page_key = i.page_key', order: 'COUNT(DISTINCT i.page_key) DESC, i.url', group: 'i.url' },
  links: { page: 'l.source_key', from: 'links l LEFT JOIN pages p ON p.url_key = l.target_key LEFT JOIN t ON t.page_key = l.source_key', order: 'COALESCE(t.clicks, 0) DESC, l.id' },
  redirects: { page: 'r.url_key', from: 'redirect_sources r LEFT JOIN t ON t.page_key = r.url_key', order: '(SELECT COUNT(*) FROM links l WHERE l.target_key = r.url_key) DESC, COALESCE(t.clicks, 0) DESC, r.url' },
  files: { page: 'f.page_key', from: 'page_resources f', order: 'COUNT(DISTINCT f.page_key) DESC, f.resource_url', group: 'f.resource_url, f.type' },
  sitemap: { page: 's.url_key', from: 'sitemap_urls s LEFT JOIN pages p ON p.url_key = s.url_key LEFT JOIN redirect_sources r ON r.url_key = s.url_key LEFT JOIN t ON t.page_key = s.url_key', order: 'COALESCE(t.clicks, 0) DESC, s.url' },
};

const INTERNAL = 'l.is_internal = 1 AND l.source_key <> l.target_key';
const LINK_COLS = ['linkFrom', 'linkTo', 'anchor', 'linkAlt', 'placement', 'linkRel', 'targetStatus', 'clicks'];
const v = (id: string, label: string, tone: ViewTone, where: string, extra: Partial<ViewDef> = {}): ViewDef => ({ id, label, tone, where, ...extra });

export const EXPLORER_GROUPS: GroupDef[] = [
  { id: 'pages', label: 'All URLs', about: 'Everything the crawl reached, with how Google Search treats it.',
    cols: ['url', 'clicks', 'impressions', 'status', 'type', 'indexable', 'reason', 'title', 'titleLen', 'desc', 'descLen', 'h1', 'h2', 'words', 'depth', 'inlinks', 'outlinks', 'external', 'authority', 'ms', 'kb', 'lastModified'], views: [
      v('all', 'All URLs', 'info', '1 = 1'),
      v('indexable', 'Indexable pages', 'info', IDX),
      v('not-indexable', 'Pages that load but are not indexable', 'warn', `${HTML200} AND COALESCE(p.indexable, 0) = 0`),
      v('other-files', 'Not HTML (PDFs, feeds, images)', 'info', `p.status_code = 200 AND NOT ${HTML_CT}`),
    ] },
  { id: 'status', label: 'Response codes', about: 'What the server answered.', cols: ['url', 'clicks', 'status', 'inlinks', 'reason', 'depth'], views: [
    v('ok', 'Working (200)', 'info', 'p.status_code = 200'),
    v('4xx', 'Not found or refused (4xx)', 'warn', 'p.status_code BETWEEN 400 AND 499'),
    v('4xx-linked', 'Broken pages this site still links to', 'issue', `p.status_code BETWEEN 400 AND 499 AND EXISTS (SELECT 1 FROM links l WHERE l.target_key = p.url_key AND l.source_key <> l.target_key)`),
    v('5xx', 'Server errors (5xx)', 'issue', 'p.status_code BETWEEN 500 AND 599'),
    v('robots', 'Blocked by robots.txt', 'warn', `p.indexable_reason = 'robots-disallowed'`),
    v('unfetched', 'Not fetched (site rate limited the crawl)', 'info', `p.indexable_reason = 'rate-limited'`),
  ] },
  { id: 'redirects', label: 'Redirects', about: 'Addresses that send visitors elsewhere. Old ones Google still remembers are normal; the ones your own pages link to are yours to fix.', from: 'redirects',
    cols: ['redirectFrom', 'redirectTo', 'redirectStatus', 'hops', 'redirectLinks', 'clicks'], views: [
      v('all', 'All redirecting URLs', 'info', '1 = 1'),
      v('linked', 'Linked from this site', 'issue', 'EXISTS (SELECT 1 FROM links l WHERE l.target_key = r.url_key)'),
      v('chains', 'More than one hop', 'warn', 'r.hops > 1'),
      v('temporary', 'Temporary (302, 303, 307)', 'warn', 'r.status IN (302, 303, 307)'),
    ] },
  { id: 'directives', label: 'Indexing directives', about: 'Instructions to search engines in the page or its headers.', cols: ['url', 'clicks', 'robots', 'xrobots', 'refresh', 'reason', 'inlinks'], views: [
    v('noindex', 'noindex', 'warn', `p.indexable_reason IN ('noindex-meta', 'noindex-header') OR p.noindex = 1`),
    v('nofollow', 'nofollow for the whole page', 'warn', `LOWER(COALESCE(p.robots, '') || ' ' || COALESCE(p.x_robots_tag, '')) LIKE '%nofollow%'`),
    v('nosnippet', 'Snippets restricted', 'warn', `LOWER(COALESCE(p.robots, '') || ' ' || COALESCE(p.x_robots_tag, '')) LIKE '%nosnippet%' OR REPLACE(LOWER(COALESCE(p.robots, '')), ' ', '') LIKE '%max-snippet:0%'`),
    v('header', 'Sent in the X-Robots-Tag header', 'info', `COALESCE(p.x_robots_tag, '') <> ''`),
    v('refresh', 'Meta refresh', 'warn', 'p.meta_refresh IS NOT NULL'),
  ] },
  { id: 'titles', label: 'Page titles', about: 'Indexable pages only.', cols: ['url', 'clicks', 'impressions', 'title', 'titleLen', 'titles', 'h1'], views: [
    v('missing', 'Missing', 'issue', `${IDX} AND ${blank('title')}`),
    v('duplicate', 'Duplicate', 'issue', dup('title')),
    v('long', `Over ${TITLE_MAX_CHARS} characters`, 'warn', `${IDX} AND p.title_length > ${TITLE_MAX_CHARS}`),
    v('short', `Under ${TITLE_MIN_CHARS} characters`, 'warn', `${IDX} AND p.title_length BETWEEN 1 AND ${TITLE_MIN_CHARS - 1}`),
    v('same-h1', 'Same as the H1', 'info', `${IDX} AND NOT ${blank('title')} AND LOWER(TRIM(p.title)) = LOWER(TRIM(COALESCE(p.h1, '')))`),
    v('multiple', 'More than one title tag', 'issue', `${HTML200} AND p.title_count > 1`),
    v('in-body', 'Title tag outside the head', 'issue', `${HTML200} AND (',' || REPLACE(p.head_tags_in_body, ', ', ',') || ',') LIKE '%,title,%'`),
  ] },
  { id: 'descriptions', label: 'Meta descriptions', about: 'Indexable pages only.', cols: ['url', 'clicks', 'impressions', 'desc', 'descLen', 'descs', 'title'], views: [
    v('missing', 'Missing', 'warn', `${IDX} AND ${PAGE_ONE} AND ${blank('meta_description')}`),
    v('duplicate', 'Duplicate', 'warn', dup('meta_description')),
    v('long', `Over ${META_DESC_MAX_CHARS} characters`, 'warn', `${IDX} AND p.meta_description_length > ${META_DESC_MAX_CHARS}`),
    v('short', `Under ${META_DESC_MIN_CHARS} characters`, 'warn', `${IDX} AND p.meta_description_length BETWEEN 1 AND ${META_DESC_MIN_CHARS - 1}`),
    v('multiple', 'More than one', 'issue', `${HTML200} AND p.meta_description_count > 1`),
  ] },
  { id: 'headings', label: 'Headings', about: 'Indexable pages only.', cols: ['url', 'clicks', 'h1', 'h1Len', 'h1s', 'h1Second', 'h2', 'h2s', 'skips'], views: [
    v('h1-missing', 'H1 missing', 'issue', `${IDX} AND ${blank('h1')}`),
    v('h1-duplicate', 'H1 used on more than one page', 'warn', dup('h1')),
    v('h1-multiple', 'More than one H1', 'warn', `${IDX} AND p.h1_count > 1`),
    v('h1-long', 'H1 over 70 characters', 'info', `${IDX} AND LENGTH(p.h1) > 70`),
    v('h2-missing', 'No H2', 'warn', `${IDX} AND COALESCE(p.h2_count, 0) = 0`),
    v('skips', 'Heading levels skipped', 'warn', `${IDX} AND p.heading_skips > 0`),
  ] },
  { id: 'content', label: 'Content', about: 'Indexable pages only. Reading ease is the Flesch score: 60 and over reads easily, under 30 needs a degree. English pages only.', cols: ['url', 'clicks', 'words', 'sentences', 'reading', 'textRatio', 'kb', 'hash', 'lang', 'title'], views: [
    v('thin', 'Under 200 words', 'warn', `${IDX} AND p.word_count < 200`),
    v('duplicate', 'Identical main text on another page', 'issue', `${IDX} AND p.content_hash IN (SELECT p.content_hash FROM pages p WHERE ${IDX} AND p.content_hash IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1)`),
    v('hard', 'Very hard to read (under 30)', 'info', `${IDX} AND p.reading_ease < 30`),
    v('placeholder', 'Placeholder text left in', 'issue', `${HTML200} AND p.placeholder_text = 1`),
    v('low-text', 'Text is under 5% of the HTML', 'info', `${IDX} AND p.text_ratio < 5`),
  ] },
  { id: 'images', label: 'Images', about: 'Every image on every page, one row per file. File sizes cover the site\'s own images (up to 5,000) and the 500 most-used from elsewhere.', from: 'images',
    cols: ['image', 'imgPages', 'alt', 'altLen', 'imgKb', 'imgType', 'imgStatus', 'imgDims', 'imgLoading', 'imgPage'], views: [
      v('all', 'All images', 'info', '1 = 1'),
      v('no-alt', 'No alt attribute', 'issue', `i.kind = 'img' AND i.alt IS NULL`),
      v('empty-alt', 'Empty alt on an image in the content', 'warn', `i.kind = 'img' AND i.alt = '' AND i.in_content = 1`),
      v('long-alt', 'Alt text over 100 characters', 'info', 'LENGTH(i.alt) > 100'),
      v('heavy', 'Over 100 KB', 'warn', `a.bytes > ${HEAVY_IMAGE_BYTES}`),
      v('no-size', 'No width or height (layout shift)', 'warn', `i.kind = 'img' AND i.width IS NULL AND i.height IS NULL`),
      v('broken', 'Broken', 'issue', 'a.status BETWEEN 400 AND 599'),
      v('old-format', 'JPEG, PNG or GIF', 'info', `LOWER(a.content_type) IN ('image/jpeg', 'image/jpg', 'image/png', 'image/gif')`),
      v('background', 'Set as an inline background', 'info', `i.kind = 'background'`),
    ] },
  { id: 'speed', label: 'Speed', about: 'How fast the server answered the crawl, and how much HTML it sent. Real visitors\' timings are in Core Web Vitals below.', cols: ['url', 'clicks', 'ms', 'kb', 'images', 'inlinks'], views: [
    v('fast', 'Answered in under half a second', 'info', `${HTML200} AND p.response_time_ms < 500`),
    v('slow', 'Took 1 to 3 seconds', 'warn', `${HTML200} AND p.response_time_ms BETWEEN 1000 AND 3000`),
    v('very-slow', 'Took over 3 seconds', 'issue', `${HTML200} AND p.response_time_ms > 3000`),
    v('heavy-html', 'HTML over 500 KB', 'warn', `${HTML200} AND p.bytes > 512000`),
  ] },
  { id: 'canonicals', label: 'Canonicals', about: 'Which address each page says is the original.', cols: ['url', 'clicks', 'canonical', 'canonicalHttp', 'canonicals', 'reason', 'inlinks'], views: [
    v('self', 'Points to itself', 'info', `${HTML200} AND p.canonical_key = p.url_key`),
    v('elsewhere', 'Points to another page', 'warn', `${HTML200} AND p.canonical_key IS NOT NULL AND p.canonical_key <> p.url_key`),
    v('missing', 'Missing', 'warn', `${IDX} AND ${blank('canonical_url')} AND p.canonical_http IS NULL`),
    v('multiple', 'More than one', 'issue', `${HTML200} AND p.canonical_count > 1`),
    v('relative', 'Relative address', 'warn', `${HTML200} AND p.canonical_relative = 1`),
    v('dead', 'Points to a page that does not load', 'issue', `${HTML200} AND p.canonical_key <> p.url_key AND EXISTS (SELECT 1 FROM pages q WHERE q.url_key = p.canonical_key AND q.status_code >= 400)`),
    v('header', 'Set in the HTTP header', 'info', 'p.canonical_http IS NOT NULL'),
    v('in-body', 'Outside the head (Google ignores it)', 'issue', `${HTML200} AND p.head_tags_in_body LIKE '%canonical%'`),
  ] },
  { id: 'links', label: 'Internal links', about: 'How pages are joined up. The first four list pages, the rest list the links themselves.', cols: ['url', 'clicks', 'inlinks', 'outlinks', 'external', 'depth', 'authority', 'status'], views: [
    v('none-in', 'No internal links pointing to it', 'issue', `${IDX} AND COALESCE(p.inlink_count, 0) = 0`),
    v('deep', '4 or more clicks from the homepage', 'warn', `${IDX} AND p.click_depth >= 4`),
    v('no-out', 'Links to no other page here', 'warn', `${IDX} AND COALESCE(p.internal_links, 0) = 0`),
    v('many-out', 'Over 300 internal links', 'info', `${IDX} AND p.internal_links > 300`),
    v('to-broken', 'Links to a broken page', 'issue', `${INTERNAL} AND p.status_code >= 400`, { from: 'links', cols: LINK_COLS }),
    v('nofollow', 'Marked nofollow', 'warn', `${INTERNAL} AND ${rel('nofollow')}`, { from: 'links', cols: LINK_COLS }),
    v('no-text', 'In the content, with no text, image alt or label', 'warn', `${INTERNAL} AND l.placement = 'body' AND ${NO_ANCHOR}`, { from: 'links', cols: LINK_COLS }),
    v('vague-text', 'Vague text ("read more", "here")', 'warn', `${INTERNAL} AND l.placement = 'body' AND ${VAGUE}`, { from: 'links', cols: LINK_COLS }),
    v('all', 'All internal links', 'info', INTERNAL, { from: 'links', cols: LINK_COLS }),
  ] },
  { id: 'schema', label: 'Structured data', about: 'Schema markup on indexable pages. Errors in the markup are in Issues.', cols: ['url', 'clicks', 'schema', 'title', 'words'], views: [
    v('with', 'Has JSON-LD', 'info', `${IDX} AND p.json_ld IS NOT NULL`),
    v('without', 'No structured data at all', 'warn', `${IDX} AND p.json_ld IS NULL AND COALESCE(p.has_microdata, 0) = 0 AND COALESCE(p.has_rdfa, 0) = 0`),
    v('microdata', 'Microdata or RDFa', 'info', `${IDX} AND (p.has_microdata = 1 OR p.has_rdfa = 1)`),
  ] },
  { id: 'social', label: 'Social sharing', about: 'How a link looks when shared. Indexable pages only.', cols: ['url', 'clicks', 'ogTitle', 'ogImage', 'card', 'title'], views: [
    v('no-image', 'No og:image', 'warn', `${IDX} AND ${og('og:image')}`),
    v('no-title', 'No og:title', 'warn', `${IDX} AND ${og('og:title')}`),
    v('no-card', 'No Twitter card', 'info', `${IDX} AND COALESCE(json_extract(p.twitter_tags, '$."twitter:card"'), '') = ''`),
  ] },
  { id: 'international', label: 'Languages', about: 'Page language and hreflang.', cols: ['url', 'clicks', 'lang', 'hreflang', 'canonical'], views: [
    v('hreflang', 'Has hreflang', 'info', `${HTML200} AND p.hreflang IS NOT NULL`),
    v('no-lang', 'No language declared', 'warn', `${IDX} AND ${blank('lang')}`),
    v('in-body', 'Hreflang outside the head (ignored)', 'issue', `${HTML200} AND p.head_tags_in_body LIKE '%hreflang%'`),
  ] },
  { id: 'pagination', label: 'Pagination', about: 'Pages in a series, by their rel=next and rel=prev links.', cols: ['url', 'clicks', 'prev', 'next', 'canonical', 'robots'], views: [
    v('all', 'Has rel=next or rel=prev', 'info', `${HTML200} AND (p.rel_next = 1 OR p.rel_prev = 1)`),
    v('later', 'Page 2 and beyond', 'info', `${HTML200} AND p.rel_prev = 1`),
    v('later-noindex', 'Page 2 and beyond, not indexable', 'warn', `${HTML200} AND p.rel_prev = 1 AND p.indexable = 0`),
  ] },
  { id: 'sitemaps', label: 'Sitemaps', about: 'The XML sitemap against what the crawl found.', from: 'sitemap', cols: ['sitemapUrl', 'clicks', 'status', 'reason', 'redirectTo', 'lastmod', 'inlinks'], views: [
    v('all', 'In the sitemap', 'info', '1 = 1'),
    v('not-indexable', 'In the sitemap but not indexable', 'issue', 'p.url_key IS NOT NULL AND COALESCE(p.indexable, 0) = 0'),
    v('redirecting', 'In the sitemap but redirects', 'issue', 'p.url_key IS NULL AND r.url_key IS NOT NULL'),
    v('not-crawled', 'In the sitemap, not reached by the crawl', 'warn', 'p.url_key IS NULL AND r.url_key IS NULL'),
    v('missing', 'Indexable but not in the sitemap', 'warn', `${IDX} AND EXISTS (SELECT 1 FROM sitemap_urls) AND NOT EXISTS (SELECT 1 FROM sitemap_urls s WHERE s.url_key = p.url_key)`, { from: 'pages', cols: ['url', 'clicks', 'status', 'inlinks', 'title'],
      // One sitemap file that would not load made every page it lists look missing.
      unless: `SELECT 1 FROM sitemap_files WHERE walk_capped = 1 OR (source <> 'conventional' AND outcome <> 'ok')`,
      note: 'Unknown when a sitemap file could not be read' }),
  ] },
  { id: 'security', label: 'Security', about: 'HTTPS problems first, then missing response headers. The headers are good practice, not a ranking factor.', cols: ['url', 'clicks', 'mixed', 'forms', 'status'], views: [
    v('http', 'Page served over http', 'issue', `p.status_code = 200 AND p.url LIKE 'http://%'`),
    v('mixed', 'Loads insecure files on a secure page', 'issue', `${HTML200} AND p.mixed_content_count > 0`),
    v('forms', 'Form sends data over http', 'issue', `${HTML200} AND p.insecure_forms > 0`),
    v('hsts', 'No Strict-Transport-Security header', 'warn', header('hsts')),
    v('csp', 'No Content-Security-Policy header', 'info', header('csp')),
    v('nosniff', 'No X-Content-Type-Options header', 'info', header('xContentType')),
    v('frame', 'No X-Frame-Options header', 'info', header('xFrame')),
    v('referrer', 'No Referrer-Policy header', 'info', header('referrerPolicy')),
  ] },
  { id: 'urls', label: 'URL format', about: 'Tidy addresses are easier to share and report on. Rarely worth changing on a live page.', cols: ['url', 'clicks', 'urlLen', 'indexable', 'canonical', 'inlinks'], views: [
    v('params', 'Has parameters', 'info', `p.status_code = 200 AND INSTR(p.url, '?') > 0`),
    v('long', 'Over 115 characters', 'info', 'p.status_code = 200 AND LENGTH(p.url) > 115'),
    v('uppercase', 'Uppercase letters', 'info', `p.status_code = 200 AND (${PATH} GLOB '*[G-Z]*' OR (${PATH} GLOB '*[A-F]*' AND INSTR(p.url, '%') = 0))`),
    v('underscores', 'Underscores', 'info', `p.status_code = 200 AND INSTR(${PATH}, '_') > 0`),
    v('encoded', 'Spaces or non-ASCII characters', 'info', `p.status_code = 200 AND INSTR(${PATH}, '%') > 0`),
    v('slashes', 'Double slashes', 'warn', `p.status_code = 200 AND INSTR(${PATH}, '//') > 0`),
  ] },
  { id: 'files', label: 'Scripts, styles and fonts', about: 'What pages load beyond their HTML and images.', from: 'files', cols: ['file', 'fileType', 'party', 'filePages', 'fileHead'], views: [
    v('js', 'Scripts', 'info', `f.type = 'js'`),
    v('css', 'Stylesheets', 'info', `f.type = 'css'`),
    v('fonts', 'Fonts', 'info', `f.type = 'font'`),
    v('third-party', 'From another company', 'warn', `f.type IN ('js', 'css', 'font') AND f.party = 'third'`),
    v('blocking', 'Scripts that block rendering', 'warn', `f.type = 'js' AND f.position = 'head' AND COALESCE(f.is_async, 0) = 0 AND COALESCE(f.is_defer, 0) = 0 AND COALESCE(f.is_module, 0) = 0 AND COALESCE(f.is_preload, 0) = 0`),
  ] },
];

/** Views that read a column or table only filled by crawls from 1.2.0 on. */
const NEW_FIELDS = /page_images|title_count|meta_description_count|head_tags_in_body|content_hash|reading_ease|placeholder_text|text_ratio|insecure_forms|canonical_http IS NOT NULL|meta_refresh|img_alt/;
const measured = (db: Database.Database): boolean => !!db.prepare('SELECT 1 FROM pages WHERE title_count IS NOT NULL LIMIT 1').get();

function clicksCte(db: Database.Database): { sql: string; to: string | null } {
  const none = { sql: 't AS (SELECT NULL page_key, NULL clicks, NULL impressions WHERE 0)', to: null };
  const to = gscFreshness(db).effectiveMax;
  if (!to || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return none;
  return { sql: `t AS MATERIALIZED (SELECT page_key, SUM(clicks) clicks, SUM(impressions) impressions FROM ${pageRowsFor(db, to, 28).table} WHERE date > date('${to}', '-28 days') AND date <= '${to}' GROUP BY page_key)`, to };
}

const sourceOf = (g: GroupDef, w: ViewDef): Source => w.from ?? g.from ?? 'pages';
const usesNewFields = (g: GroupDef, w: ViewDef): boolean => sourceOf(g, w) === 'images' || NEW_FIELDS.test(w.where);

/** The view's own condition, and the section's when one is chosen (useSection registers in_section). */
const within = (w: ViewDef, s: { page: string }, section: boolean): string => {
  const where = w.unless ? `(${w.where}) AND NOT EXISTS (${w.unless})` : w.where;
  return section ? `(${where}) AND in_section(${s.page})` : where;
};

function countOf(db: Database.Database, g: GroupDef, w: ViewDef, section = false): number {
  const s = SOURCES[sourceOf(g, w)];
  // Counting never needs the clicks join; an image or a file counts once however many pages use it.
  const from = s.from.replace(/ LEFT JOIN t ON t\.page_key = [a-z]\.\w+/, '');
  const what = s.group ? `SELECT 1 FROM ${from} WHERE ${within(w, s, section)} GROUP BY ${s.group}` : `SELECT 1 FROM ${from} WHERE ${within(w, s, section)}`;
  return (db.prepare(`SELECT COUNT(*) n FROM (${what})`).get() as { n: number }).n;
}

/** Every group and view with its count: the dashboard's Crawl tab. */
export function explorerOverview(db: Database.Database, section?: string | null): ExplorerOverview {
  const cut = useSection(db, section);
  const has = measured(db);
  const groups = EXPLORER_GROUPS.map(g => ({
    id: g.id, label: g.label, about: g.about,
    views: g.views.map(w => ({ id: `${g.id}.${w.id}`, label: w.label, tone: w.tone, ...(w.note ? { note: w.note } : {}), count: (!has && usesNewFields(g, w)) || (w.unless && db.prepare(w.unless).get()) ? null : countOf(db, g, w, cut) })),
  }));
  const crawl = db.prepare(`SELECT MAX(crawled_at) at, COUNT(*) n FROM pages p${cut ? ' WHERE in_section(p.url_key)' : ''}`).get() as { at: string | null; n: number };
  return { crawledAt: crawl.at, pages: crawl.n, clicksTo: clicksCte(db).to, groups, sections: siteSections(db).sections.map(s => s.name) };
}

export function findView(id: string): { group: GroupDef; view: ViewDef } | null {
  const [gid, vid] = id.split('.');
  const group = EXPLORER_GROUPS.find(g => g.id === gid);
  const view = group?.views.find(w => w.id === vid);
  return group && view ? { group, view } : null;
}

/** A column's key, as in ExplorerRows.columns. An unknown key keeps the usual order. */
export interface ExplorerSort { column: string; desc: boolean }

function rowsSql(db: Database.Database, group: GroupDef, view: ViewDef, keys: string[] = view.cols ?? group.cols, sort?: ExplorerSort, section = false): { sql: string; columns: ExplorerColumn[] } {
  const src = SOURCES[sourceOf(group, view)];
  const by = sort ? keys.indexOf(sort.column) : -1;
  const columns = keys.map(k => ({ key: k, label: COLS[k].label, kind: COLS[k].kind }));
  const sql = `WITH ${clicksCte(db).sql} SELECT ${keys.map((k, i) => `${COLS[k].sql} c${i}`).join(', ')} FROM ${src.from} WHERE ${within(view, src, section)}${src.group ? ` GROUP BY ${src.group}` : ''} ORDER BY ${by >= 0 ? `(c${by} IS NULL OR c${by} = ''), c${by} COLLATE NOCASE ${sort!.desc ? 'DESC' : 'ASC'}, ` : ''}${src.order}`;
  return { sql, columns };
}

/** One page of a view's rows: most-clicked first, or by any of its columns with blanks last. */
export function explorerRows(db: Database.Database, id: string, o: { offset?: number; limit?: number; sort?: ExplorerSort; section?: string | null } = {}): ExplorerRows {
  const found = findView(id);
  if (!found) throw new Error(`unknown crawl view ${id}`);
  const { group, view } = found, cut = useSection(db, o.section);
  const offset = Math.max(0, Math.floor(Number(o.offset) || 0));
  const limit = Math.min(1000, Math.max(1, Math.floor(Number(o.limit) || 100)));
  const { sql, columns } = rowsSql(db, group, view, undefined, o.sort, cut);
  const rows = db.prepare(`${sql} LIMIT ? OFFSET ?`).raw().all(limit, offset) as ExplorerRows['rows'];
  return { view: id, label: view.label, group: group.label, total: countOf(db, group, view, cut), offset, columns, rows };
}

/** Every column any page view shows, in tab order: the export's page table. */
export const ALL_PAGE_COLUMNS: string[] = [...new Set(EXPLORER_GROUPS.filter(g => !g.from).flatMap(g => g.cols))];

/** Every row of a view, streamed: the export. */
export function explorerStream(db: Database.Database, id: string, cols?: string[]): { columns: ExplorerColumn[]; rows: Iterable<(string | number | null)[]> } {
  const found = findView(id);
  if (!found) throw new Error(`unknown crawl view ${id}`);
  const { sql, columns } = rowsSql(db, found.group, found.view, cols);
  // Opened when first read: an iterator nobody finishes would keep the connection busy.
  return { columns, rows: { [Symbol.iterator]: () => db.prepare(sql).raw().iterate() as IterableIterator<(string | number | null)[]> } };
}

/** The dashboard's call: the overview without a view, else a page of that view's rows. */
export function crawlExplorer(dataDir: string, siteUrl: string, a: { view?: string; offset?: number; limit?: number; sort?: ExplorerSort; section?: string | null }): ExplorerOverview | ExplorerRows {
  const file = dbPathFor(dataDir, siteUrl);
  if (!existsSync(file)) throw new Error('No data for this property yet.'); // opening it would create it
  const db = new AuditDatabase(file);
  try { return a.view ? explorerRows(db.db, a.view, a) : explorerOverview(db.db, a.section); } finally { db.close(); }
}
