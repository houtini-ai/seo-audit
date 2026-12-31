/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { readCapped, MAX_HTML_BYTES } from './cappedBody.js';
import { guardedFetch } from './guardedFetch.js';
import { loadHtml } from './safeHtml.js';
import { AuditDatabase } from './AuditDatabase.js';
import { dbPathFor } from './paths.js';
import { hostFormForProperty } from './url-key.js';
import { decodeHtmlBody, isInternalHost, type ExtractedPage, type extractPage } from './extract.js';
import { extractSafely } from './extractSafely.js';
import { newVisit } from './netGuard.js';
import { renderHtml, closeRenderer, rendererAvailable, RendererUnavailableError } from './render.js';
import { scanTypedNodes, typesOf } from '../audit/schemaTypes.js';

const DEFAULT_UA = 'Mozilla/5.0 (compatible; seo-audit-console/0.1; +https://github.com/houtini-ai/seo-audit)';

export interface RenderDiff {
  rawWordCount: number;
  renderedWordCount: number;
  wordCountDelta: number;          // rendered - raw (positive = content appears only after JS)
  rawInternalLinks: number;
  renderedInternalLinks: number;
  linksOnlyRendered: number;       // distinct internal link targets present rendered but not in raw HTML
  sampleNewLinks: string[];
  titleChanged: boolean;
  rawTitle: string | null;
  renderedTitle: string | null;
  canonicalChanged: boolean;
  // #55 group E: canonical, robots and main-content words on each side.
  rawCanonical: string | null;      // absolute canonical in the raw HTML
  renderedCanonical: string | null;
  rawRobots: string | null;         // <meta name="robots"> content
  renderedRobots: string | null;
  rawNoindex: boolean;              // meta robots or X-Robots-Tag noindex, before JS
  renderedNoindex: boolean;         // after JS (the header can't change, so a header noindex holds on both sides)
  robotsChanged: boolean;           // effective noindex differs between raw and rendered
  rawMainWords: number | null;      // mainWordCount of the raw HTML (null when the HTML wasn't supplied)
  renderedMainWords: number | null;
  /** Distinct JSON-LD @types (lowercased, schema.org prefix stripped) in the raw HTML and after JS. */
  rawSchemaTypes: string[] | null;     // null = the scan hit its bound: unknown, not "no types"
  renderedSchemaTypes: string[] | null;
}

/** Distinct JSON-LD @types on a page: top-level, @graph and the page's own edges (scanTypedNodes), sorted.
 * Null when the scan was truncated: a type missing from a cut-short scan is unknown, not absent. */
export function schemaTypeList(jsonLd: string | null): string[] | null {
  const scan = scanTypedNodes(jsonLd);
  return scan.truncated ? null : [...new Set(scan.nodes.flatMap(n => typesOf(n)))].sort();
}

/**
 * Words in the page's main content: the first <main> or [role=main] when there is one, otherwise the
 * <body> without its nav, header, footer and aside (and their ARIA roles). Scripts, styles, noscript,
 * template and inline SVG are dropped first. The same rule on both sides, so a raw-vs-rendered drop
 * means JS removed main copy, not that chrome was counted on one side only.
 */
export function mainWordCount(html: string): number {
  const $ = loadHtml(html);
  $('script, style, noscript, template, svg').remove();
  let root = $('main, [role="main"]').first();
  if (!root.length) {
    root = $('body');
    root.find('nav, header, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"]').remove();
  }
  const text = root.text().replace(/\s+/g, ' ').trim();
  return text ? text.split(' ').length : 0;
}

/** Pure diff of the raw-HTML extract vs the rendered-DOM extract - the "Response vs Render" delta.
 * This is the testable core; no network/browser. Pass both HTML strings to get main-content words. */
export function diffRawVsRendered(raw: ExtractedPage, rendered: ExtractedPage, html?: { raw: string; rendered: string }): RenderDiff {
  const rawKeys = new Set(raw.links.filter(l => l.isInternal).map(l => l.targetKey));
  const newLinks = [...new Set(
    rendered.links.filter(l => l.isInternal && !rawKeys.has(l.targetKey)).map(l => l.targetKey),
  )];
  return {
    rawWordCount: raw.wordCount,
    renderedWordCount: rendered.wordCount,
    wordCountDelta: rendered.wordCount - raw.wordCount,
    rawInternalLinks: raw.internalLinks,
    renderedInternalLinks: rendered.internalLinks,
    linksOnlyRendered: newLinks.length,
    sampleNewLinks: newLinks.slice(0, 10),
    titleChanged: (raw.title ?? '') !== (rendered.title ?? ''),
    rawTitle: raw.title,
    renderedTitle: rendered.title,
    canonicalChanged: (raw.canonicalKey ?? '') !== (rendered.canonicalKey ?? ''),
    rawCanonical: raw.canonicalUrl,
    renderedCanonical: rendered.canonicalUrl,
    rawRobots: raw.robots,
    renderedRobots: rendered.robots,
    rawNoindex: raw.noindex,
    renderedNoindex: rendered.noindex,
    robotsChanged: raw.noindex !== rendered.noindex,
    rawMainWords: html ? mainWordCount(html.raw) : null,
    renderedMainWords: html ? mainWordCount(html.rendered) : null,
    rawSchemaTypes: schemaTypeList(raw.jsonLd),
    renderedSchemaTypes: schemaTypeList(rendered.jsonLd),
  };
}

/** A page "depends on JS" when meaningful content or links exist only after rendering. */
export function dependsOnJsFlag(d: RenderDiff): boolean {
  return d.linksOnlyRendered > 0
    || (d.rawWordCount < 50 && d.renderedWordCount >= 100)                 // body only after render
    || (!(d.rawTitle ?? '').trim() && !!(d.renderedTitle ?? '').trim());   // title only after render
}

export interface RenderAuditResult {
  available: boolean;              // was the renderer usable
  note?: string;                   // why not, when unavailable; or which pages failed to render
  failed?: number;                 // pages skipped because fetching or rendering them failed
  audited: number;
  dependsOnJs: number;             // pages where content/links appear only after render
  rows: (RenderDiff & { urlKey: string })[];
  /** Passed URLs not on the property's own host (or not http/https): not fetched or rendered. */
  skipped?: string[];
}

/**
 * Response vs Render: for a BOUNDED, sampled set of indexable HTML pages, fetch the raw HTML (undici)
 * and the rendered DOM (headless Chromium) and diff the two extracts. Persists to `render_audit`;
 * powers the `content-only-in-rendered-dom` check. Opt-in and slow (a real browser), so it's a
 * separate pass, never part of the default crawl. Degrades gracefully when Playwright/Chromium
 * isn't installed.
 */
export async function auditRender(
  dataDir: string,
  siteUrl: string,
  opts: { limit?: number; urls?: string[]; userAgent?: string } = {},
  update: (p: Record<string, unknown>) => void = () => {},
  signal?: AbortSignal,
): Promise<RenderAuditResult> {
  const db = new AuditDatabase(dbPathFor(dataDir, siteUrl));
  try {
    if (!(await rendererAvailable())) {
      return { available: false, note: 'Rendering needs the optional "playwright" package: run `npm i playwright && npx playwright install chromium`. The HTTP audit is unaffected.', audited: 0, dependsOnJs: 0, rows: [] };
    }
    const hostForm = hostFormForProperty(siteUrl) ?? 'asis';
    const baseHost = (() => { try { return new URL(siteUrl.replace(/^sc-domain:/, 'https://')).hostname; } catch { return siteUrl; } })();
    const keyOpts = { hostForm } as Parameters<typeof extractPage>[3];
    const limit = opts.limit ? Math.floor(opts.limit) : 10;

    // Only the property's own pages: a passed URL on another host (or an internal-network address)
    // is never fetched or rendered, and is listed as skipped.
    const ownUrl = (u: string): boolean => { try { const x = new URL(u); return (x.protocol === 'http:' || x.protocol === 'https:') && isInternalHost(x.hostname, baseHost); } catch { return false; } };
    const skipped = (opts.urls ?? []).filter(u => !ownUrl(u));
    const pages = opts.urls?.length
      ? opts.urls.filter(ownUrl).map(u => ({ url: u })).slice(0, limit)
      : db.db.prepare(`SELECT url FROM pages WHERE status_code=200 AND indexable=1 AND url LIKE 'http%' ORDER BY word_count ASC LIMIT ${limit}`).all() as { url: string }[];

    const ua = opts.userAgent ?? DEFAULT_UA;
    newVisit(baseHost);
    const upsert = db.db.prepare(
      `INSERT INTO render_audit (url_key, raw_word_count, rendered_word_count, raw_internal_links, rendered_internal_links,
         links_only_rendered, sample_new_links, title_changed, raw_title, rendered_title, canonical_changed,
         raw_canonical, rendered_canonical, raw_robots, rendered_robots, x_robots_tag, raw_noindex, rendered_noindex, robots_changed,
         raw_main_words, rendered_main_words, raw_schema_types, rendered_schema_types, raw_status, rendered_at)
       VALUES (@url_key,@raw_word_count,@rendered_word_count,@raw_internal_links,@rendered_internal_links,
         @links_only_rendered,@sample_new_links,@title_changed,@raw_title,@rendered_title,@canonical_changed,
         @raw_canonical,@rendered_canonical,@raw_robots,@rendered_robots,@x_robots_tag,@raw_noindex,@rendered_noindex,@robots_changed,
         @raw_main_words,@rendered_main_words,@raw_schema_types,@rendered_schema_types,@raw_status,datetime('now'))
       ON CONFLICT(url_key) DO UPDATE SET raw_word_count=excluded.raw_word_count, rendered_word_count=excluded.rendered_word_count,
         raw_internal_links=excluded.raw_internal_links, rendered_internal_links=excluded.rendered_internal_links,
         links_only_rendered=excluded.links_only_rendered, sample_new_links=excluded.sample_new_links,
         title_changed=excluded.title_changed, raw_title=excluded.raw_title, rendered_title=excluded.rendered_title,
         canonical_changed=excluded.canonical_changed, raw_canonical=excluded.raw_canonical, rendered_canonical=excluded.rendered_canonical,
         raw_robots=excluded.raw_robots, rendered_robots=excluded.rendered_robots, x_robots_tag=excluded.x_robots_tag,
         raw_noindex=excluded.raw_noindex, rendered_noindex=excluded.rendered_noindex, robots_changed=excluded.robots_changed,
         raw_main_words=excluded.raw_main_words, rendered_main_words=excluded.rendered_main_words, raw_schema_types=excluded.raw_schema_types,
         rendered_schema_types=excluded.rendered_schema_types, raw_status=excluded.raw_status,
         rendered_at=datetime('now')`,
    );

    const rows: (RenderDiff & { urlKey: string })[] = [];
    let dependsOnJs = 0;
    let failed = 0;
    let firstFailure: string | null = null;
    try {
      for (let i = 0; i < pages.length; i++) {
        if (signal?.aborted) break;
        const url = pages[i].url;
        update({ phase: 'render', done: i, total: pages.length, current: url });
        let rawHtml: string, rendered: string, rawStatus: number, xRobotsTag: string | null, rawEx: ExtractedPage, renEx: ExtractedPage;
        try {
          const { res } = await guardedFetch(url, { ownHost: baseHost, headers: { 'user-agent': ua, 'accept-encoding': 'gzip, deflate, br' }, signal: AbortSignal.timeout(20000) });
          rawStatus = res.status;
          xRobotsTag = res.headers.get('x-robots-tag');
          rawHtml = decodeHtmlBody((await readCapped(res, MAX_HTML_BYTES)).buf, res.headers.get('content-type'));
          rendered = await renderHtml(url, ua);
          // The response header is the same before and after JS, so it applies to both extracts.
          rawEx = await extractSafely(rawHtml, url, baseHost, keyOpts, xRobotsTag);
          renEx = await extractSafely(rendered, url, baseHost, keyOpts, xRobotsTag);
        } catch (e) {
          // No browser on this install (npm ships the optional playwright package without Chromium):
          // every URL would fail the same way, so stop and say how to fix it instead of reporting a
          // "completed" batch that rendered nothing.
          if (e instanceof RendererUnavailableError) {
            return { available: false, note: `${e.message} The HTTP audit is unaffected.`, audited: rows.length, dependsOnJs, rows };
          }
          failed++;
          firstFailure ??= `${url}: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}`;
          continue; // unreachable page / render timeout - skip this URL, keep the batch going
        }
        const diff = diffRawVsRendered(rawEx, renEx, { raw: rawHtml, rendered });
        const found = db.db.prepare('SELECT url_key FROM pages WHERE url=? LIMIT 1').get(url) as { url_key?: string } | undefined;
        const key = found?.url_key ?? url;
        upsert.run({
          url_key: key, raw_word_count: diff.rawWordCount, rendered_word_count: diff.renderedWordCount,
          raw_internal_links: diff.rawInternalLinks, rendered_internal_links: diff.renderedInternalLinks,
          links_only_rendered: diff.linksOnlyRendered, sample_new_links: diff.sampleNewLinks.length ? JSON.stringify(diff.sampleNewLinks) : null,
          title_changed: diff.titleChanged ? 1 : 0, raw_title: diff.rawTitle, rendered_title: diff.renderedTitle, canonical_changed: diff.canonicalChanged ? 1 : 0,
          raw_canonical: diff.rawCanonical, rendered_canonical: diff.renderedCanonical, raw_robots: diff.rawRobots, rendered_robots: diff.renderedRobots,
          x_robots_tag: xRobotsTag, raw_noindex: diff.rawNoindex ? 1 : 0, rendered_noindex: diff.renderedNoindex ? 1 : 0, robots_changed: diff.robotsChanged ? 1 : 0,
          raw_main_words: diff.rawMainWords, rendered_main_words: diff.renderedMainWords,
          raw_schema_types: diff.rawSchemaTypes ? JSON.stringify(diff.rawSchemaTypes) : null, rendered_schema_types: diff.renderedSchemaTypes ? JSON.stringify(diff.renderedSchemaTypes) : null, raw_status: rawStatus,
        });
        rows.push({ ...diff, urlKey: key });
        if (dependsOnJsFlag(diff)) dependsOnJs++;
      }
    } finally {
      await closeRenderer();
    }
    const note = failed
      ? `${failed} of ${pages.length} page(s) could not be rendered and were skipped (first: ${firstFailure}).`
      : undefined;
    return { available: true, audited: rows.length, dependsOnJs, rows, ...(note ? { note, failed } : {}), ...(skipped.length ? { skipped } : {}) };
  } finally {
    db.close();
  }
}
