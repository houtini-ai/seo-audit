/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { gunzipSync } from 'node:zlib';
import { readCapped, MAX_ROBOTS_BYTES, MAX_SITEMAP_BYTES } from './cappedBody.js';
import { urlKey, type UrlKeyOptions } from './url-key.js';
import { agentFor, hopFetch } from './guardedFetch.js';
import { CHROME_HEADERS, looksBotBlocked } from './userAgents.js';

/**
 * Sitemap discovery + parse for reconciliation against the crawl. Finds sitemaps via robots.txt
 * `Sitemap:` directives AND the conventional locations (/sitemap_index.xml, /sitemap.xml,
 * /wp-sitemap.xml), follows <sitemapindex> children recursively, handles
 * gzipped sitemaps, and returns the listed URLs normalised to url_key. Bounded (count + timeout)
 * so a giant sitemap set can't stall a crawl.
 */
const LOC = /<loc>\s*([^<\s]+?)\s*<\/loc>/gi;

// XML sitemaps legally escape URL characters (?a=1&b=2 is stored as ?a=1&amp;b=2). Decode
// numeric + the five predefined entities so stored URLs match crawl/GSC url_keys and the
// crawler seeds fetch the real URL, not the literal `&amp;` form. `&amp;` is decoded last
// so `&amp;lt;` correctly yields `&lt;` rather than `<`.
// A number past the last character there is stays as written: it threw, and every sitemap was lost with it.
const character = (as: string, n: number): string => (n <= 0x10ffff ? String.fromCodePoint(n) : as);
const decodeXmlEntities = (s: string): string => s
  .replace(/&#x([0-9a-f]+);/gi, (m, h: string) => character(m, parseInt(h, 16)))
  .replace(/&#(\d+);/g, (m, d: string) => character(m, Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&amp;/g, '&');

/**
 * What stands between each `open` and the next `close`. The search ends at the first one left open: as one regular
 * expression, each of a million unclosed tags read the rest of the file again, and nothing else could run for hours.
 */
function* between(txt: string, open: RegExp, close: RegExp): Generator<{ from: number; to: number; inside: string }> {
  const a = new RegExp(open.source, 'gi'), b = new RegExp(close.source, 'gi');
  for (let m = a.exec(txt); m; m = a.exec(txt)) {
    b.lastIndex = a.lastIndex; const end = b.exec(txt); if (!end) return;
    yield { from: m.index, to: b.lastIndex, inside: txt.slice(a.lastIndex, end.index) };
    a.lastIndex = b.lastIndex;
  }
}
function unwrapCdata(txt: string): string {
  const out: string[] = []; let at = 0;
  for (const c of between(txt, /<!\[CDATA\[/, /\]\]>/)) { out.push(txt.slice(at, c.from), c.inside); at = c.to; }
  return out.length ? out.join('') + txt.slice(at) : txt;
}

/** GET with redirects followed. `finalUrl` is where it landed - Yoast answers /sitemap.xml and
 * /wp-sitemap.xml with a redirect to /sitemap_index.xml, and that has to be known to avoid fetching
 * and reporting the same document three times. */
// Bounded (cappedBody.ts): a sitemap is at most 50 MB uncompressed (sitemaps.org), so the read stops
// there and a .gz is inflated with the same output limit. Unbounded, a 1 MB gzip bomb declared in
// robots.txt cost about 1 GB of memory. A document over the limit is reported, not parsed in part.
type Fetched = { text: string; finalUrl: string; oversized?: boolean };
// SSRF (review, 1.0.2): a sitemap index, a robots.txt Sitemap: line or a redirect can name any URL,
// including 169.254.169.254 or an intranet host. The property's OWN host may be local or private (a
// dev or intranet property is legitimate), so it's fetched as before; every other host goes through
// publicOnlyAgent, which refuses private, loopback and metadata addresses at connect time. Redirects
// are followed by hand so each hop is judged on its own host.
const MAX_HOPS = 5;
// `failedStatus` carries the HTTP status of a failed fetch (0 = no response) for the per-file record.
// `chromeFallback`: a bot block (403, 999, a WAF challenge) under the crawler's UA is retried once
// with the Chrome headers, as the page fetch does, so a walled site's sitemaps are still read.
async function fetchText(url: string, ua: string, ownHost: string, failedStatus?: { status: number }, signal?: AbortSignal, chromeFallback = false, robots = false): Promise<Fetched | null> {
  const most = robots ? MAX_ROBOTS_BYTES : MAX_SITEMAP_BYTES;
  try {
    let current = url;
    let res: Response | null = null;
    let asChrome = false;
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      const timeout = AbortSignal.timeout(15000);
      res = await hopFetch(current, {
        headers: asChrome ? CHROME_HEADERS : { 'user-agent': ua },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        dispatcher: agentFor(new URL(current).hostname, ownHost),
      });
      if (chromeFallback && !asChrome && looksBotBlocked(res.status, n => res!.headers.get(n))) {
        try { await res.body?.cancel(); } catch { /* no body */ }
        asChrome = true;
        hop--; // the same URL again, as Chrome: not a redirect hop
        continue;
      }
      const loc = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!loc) break;
      try { await res.body?.cancel(); } catch { /* no body */ }
      current = new URL(loc, current).toString();
      if (hop === MAX_HOPS) { if (failedStatus) failedStatus.status = res.status; return null; }
    }
    if (!res) return null;
    if (!res.ok) { if (failedStatus) failedStatus.status = res.status; try { await res.body?.cancel(); } catch { /* no body */ } return null; }
    const finalUrl = current;
    const { buf, truncated } = await readCapped(res, most);
    if (truncated && !robots) return { text: '', finalUrl, oversized: true };
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    if (finalUrl.toLowerCase().endsWith('.gz') || url.toLowerCase().endsWith('.gz') || ct.includes('gzip')) {
      try { return { text: gunzipSync(buf, { maxOutputLength: most }).toString('utf8'), finalUrl }; } catch (err) {
        if (err instanceof RangeError || (err as { code?: string })?.code === 'ERR_BUFFER_TOO_LARGE') return { text: '', finalUrl, oversized: true };
        return { text: buf.toString('utf8'), finalUrl };
      }
    }
    return { text: buf.toString('utf8'), finalUrl };
  } catch { if (failedStatus) failedStatus.status = 0; return null; }
}

/** sitemaps.org limits, per file: 50,000 URLs (or child sitemaps in an index) and 50 MB uncompressed. */
export const SITEMAP_MAX_ENTRIES = 50000;

/** What a news sitemap holds, against Google's rules for one. */
export interface NewsSitemap { entries: number; /** Older than two days, with an hour allowed. */ old: number; oldest: string | null; incomplete: number; missing: string[] }
const NEWS_TAGS: [string, RegExp][] = [['publication name', /<news:name>\s*[^<\s]/i], ['language', /<news:language>\s*[^<\s]/i], ['date', /<news:publication_date>\s*[^<\s]/i], ['title', /<news:title>\s*[^<\s]/i]];
function readNews(blocks: string[], now = Date.now()): NewsSitemap | null {
  const l = blocks.filter(b => /<news:news[\s>]/i.test(b)); if (!l.length) return null;
  const out: NewsSitemap = { entries: l.length, old: 0, oldest: null, incomplete: 0, missing: [] }; let first = Infinity;
  for (const b of l) {
    const lack = NEWS_TAGS.filter(([, re]) => !re.test(b)).map(([n]) => n); if (lack.length) { out.incomplete++; out.missing = [...new Set([...out.missing, ...lack])]; }
    const d = /<news:publication_date>\s*([^<\s]+)/i.exec(b)?.[1] ?? '', at = Date.parse(d); if (!Number.isFinite(at)) continue;
    // A date with no time could be any moment of that day, so it counts from the day's end.
    if (now - (d.length === 10 ? at + 86400000 : at) > 49 * 3600000) out.old++;
    if (at < first) { first = at; out.oldest = d; }
  }
  return out;
}

/** One sitemap document the crawl requested, and what came back. */
export interface SitemapFile {
  url: string;
  /** How it was found: declared in robots.txt, a conventional location probe, or listed by a sitemap index. */
  source: 'robots' | 'conventional' | 'index';
  outcome: 'ok' | 'http-error' | 'no-response' | 'not-sitemap' | 'oversized';
  httpStatus: number | null;
  kind: 'urlset' | 'sitemapindex' | null;
  /** <url> entries in a urlset, or child <sitemap> entries in an index. Counted in full, independent of the crawl's URL cap. */
  entries: number | null;
  /** Uncompressed size in bytes. */
  bytes: number | null;
  /** <loc> values that are not absolute http(s) URLs. */
  invalidLocs: number;
  /** Null: not a news sitemap. */
  news: NewsSitemap | null;
}

export interface SitemapResult {
  urls: { urlKey: string; url: string; lastmod: string | null }[];
  sitemapsFetched: number;
  /** Sitemaps declared in robots.txt. */
  sources: string[];
  /** Conventional locations that existed but robots.txt didn't declare (e.g. a Yoast sitemap_index.xml). */
  undeclared: string[];
  /** Sitemaps over the 50 MB limit (after decompression): not parsed, so their URLs are missing here. */
  oversized: string[];
  /** Every sitemap document requested, with its outcome and size (sitemap-invalid / sitemap-too-large). */
  files: SitemapFile[];
  /** True when the URL or sitemap cap stopped the walk with sitemaps still queued. */
  capped: boolean;
}

// Probed on every crawl, not only when robots.txt is silent (#25): robots.txt often lists just a
// couple of child sitemaps (post-sitemap.xml, page-sitemap.xml) while the index also carries
// category/tag/author sitemaps, which made indexable-not-in-sitemap over-report.
const CONVENTIONAL = ['/sitemap_index.xml', '/sitemap.xml', '/wp-sitemap.xml'];

export async function fetchSitemapUrls(
  origin: string, ua: string, keyOpts: UrlKeyOptions, opts: { maxSitemaps?: number; maxUrls?: number; signal?: AbortSignal; chromeFallback?: boolean } = {},
): Promise<SitemapResult> {
  const ownHost = new URL(origin).hostname;
  const signal = opts.signal;
  const chromeFallback = opts.chromeFallback === true;
  const maxSitemaps = opts.maxSitemaps ?? 60;
  const maxUrls = opts.maxUrls ?? 100000;

  // Discover sitemap locations from robots.txt; fall back to /sitemap.xml.
  const sources: string[] = [];
  const robots = (await fetchText(new URL('/robots.txt', origin).toString(), ua, ownHost, undefined, signal, chromeFallback, true))?.text;
  // A relative value (`Sitemap: /sitemap.xml`) is resolved against the origin: it used to be
  // requested as written, which is not a URL, and was reported as a sitemap that didn't respond.
  if (robots) for (const m of robots.matchAll(/^[ \t\uFEFF]*sitemap:[ \t]*(\S+)/gim)) {
    const v = m[1].trim();
    try { sources.push(/^https?:\/\//i.test(v) ? v : new URL(v, origin).toString()); } catch { sources.push(v); }
  }
  const conventional = CONVENTIONAL.map(p => new URL(p, origin).toString());
  const undeclared: string[] = [];
  const oversized: string[] = [];

  // Sitemaps are compared by urlKey, never by raw string: robots.txt declaring
  // https://www.example.com/sitemap_index.xml while the crawl origin is https://example.com made
  // the declared index look undeclared, and it was fetched again under each spelling.
  const keyOf = (u: string): string => { try { return urlKey(u, keyOpts); } catch { return u; } };
  const declaredKeys = new Set(sources.map(keyOf));
  const conventionalKeys = new Set(conventional.map(keyOf));

  const out = new Map<string, { url: string; lastmod: string | null }>(); // urlKey → entry (dedup)
  // Declared sitemaps first, then the conventional locations. Every SPELLING of the starting set is
  // queued - if the declared spelling fails to fetch, the conventional one still gets its chance.
  // What stops duplicate work is `parsed`: keys of documents successfully parsed, including the
  // target a redirect landed on, so /sitemap.xml → /sitemap_index.xml (or a www/apex respelling of a
  // declared index) is neither parsed nor reported again. `queuedKeys` stops an index's children
  // (which usually include the declared ones) from being queued twice.
  const queue: string[] = [];
  const queuedKeys = new Set<string>();
  const parsed = new Set<string>();
  const sourceOf = new Map<string, SitemapFile['source']>();
  for (const u of sources) sourceOf.set(u, 'robots');
  for (const u of conventional) if (!sourceOf.has(u)) sourceOf.set(u, 'conventional');
  for (const u of new Set([...sources, ...conventional])) { queue.push(u); queuedKeys.add(keyOf(u)); }
  const files: SitemapFile[] = [];
  let capped = false;
  const isAbsoluteHttp = (u: string): boolean => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };
  let fetched = 0;
  const LOC_ONE = /<loc>\s*([^<\s]+?)\s*<\/loc>/i;
  const LASTMOD_ONE = /<lastmod>\s*([^<\s]+?)\s*<\/lastmod>/i;
  const add = (loc: string, lastmod: string | null): void => {
    try { const k = urlKey(loc, keyOpts); if (!out.has(k)) out.set(k, { url: loc, lastmod }); } catch { /* skip bad loc */ }
  };
  while (queue.length && fetched < maxSitemaps && out.size < maxUrls && !signal?.aborted) {
    const sm = queue.shift()!;
    const smKey = keyOf(sm);
    if (parsed.has(smKey)) continue; // this document was already parsed (another spelling, or a redirect target): no fetch
    const failed = { status: 0 };
    const got = await fetchText(sm, ua, ownHost, failed, signal, chromeFallback);
    fetched++;
    const file: SitemapFile = { url: sm, source: sourceOf.get(sm) ?? 'index', outcome: 'ok', httpStatus: null, kind: null, entries: null, bytes: null, invalidLocs: 0, news: null };
    if (!got) { files.push({ ...file, outcome: failed.status ? 'http-error' : 'no-response', httpStatus: failed.status || null }); continue; }
    file.httpStatus = 200;
    if (got.oversized) { oversized.push(sm); files.push({ ...file, outcome: 'oversized' }); continue; }
    // <loc><![CDATA[https://…]]></loc> is valid XML and several generators write it: unwrap it, or
    // every such URL was counted as an invalid <loc> and neither seeded nor stored.
    const txt = unwrapCdata(got.text);
    // A catch-all route can answer 200 with HTML for /sitemap.xml: only count real sitemap XML.
    // A failed fetch is NOT marked parsed, so another spelling of the same sitemap is still tried.
    if (!txt || !/<(urlset|sitemapindex)[\s>]/i.test(txt)) { files.push({ ...file, outcome: 'not-sitemap', bytes: Buffer.byteLength(txt ?? '') }); continue; }
    const finalKey = keyOf(got.finalUrl);
    if (declaredKeys.has(smKey)) declaredKeys.add(finalKey);  // a declared sitemap's redirect target is declared too
    if (finalKey !== smKey && parsed.has(finalKey)) { parsed.add(smKey); continue; } // landed on a document already parsed
    parsed.add(smKey);
    parsed.add(finalKey);
    if (conventionalKeys.has(smKey) && !declaredKeys.has(smKey) && !declaredKeys.has(finalKey)) undeclared.push(sm);
    file.bytes = Buffer.byteLength(txt);
    if (/<sitemapindex[\s>]/i.test(txt)) {
      file.kind = 'sitemapindex';
      let entries = 0;
      for (const m of txt.matchAll(LOC)) {
        entries++;
        const child = decodeXmlEntities(m[1]);
        if (!isAbsoluteHttp(child)) { file.invalidLocs++; continue; }
        const ck = keyOf(child);
        if (queuedKeys.has(ck) || parsed.has(ck)) continue;
        if (queue.length + fetched < maxSitemaps) { queue.push(child); queuedKeys.add(ck); sourceOf.set(child, 'index'); } // child sitemap (recursive: an index may list indexes)
        else capped = true;
      }
      files.push({ ...file, entries });
      continue;
    }
    // Parse per-<url> block so each <lastmod> claim stays paired with its <loc>. Entries are counted
    // in full even once the crawl's URL cap stops collecting, so the 50,000 limit is judged on the file.
    file.kind = 'urlset';
    let entries = 0;
    const blocks = [...between(txt, /<url>/, /<\/url>/)].map(b => b.inside);
    for (const b of blocks) {
      entries++;
      const loc = b.match(LOC_ONE)?.[1];
      if (!loc) { file.invalidLocs++; continue; }
      const u = decodeXmlEntities(loc);
      if (!isAbsoluteHttp(u)) { file.invalidLocs++; continue; }
      if (out.size < maxUrls) add(u, b.match(LASTMOD_ONE)?.[1] ?? null);
    }
    file.news = readNews(blocks);
    // Defensive fallback for malformed sitemaps that list bare <loc>s without <url> wrappers.
    if (entries === 0) {
      for (const m of txt.matchAll(LOC)) {
        entries++;
        const u = decodeXmlEntities(m[1]);
        if (!isAbsoluteHttp(u)) { file.invalidLocs++; continue; }
        if (out.size < maxUrls) add(u, null);
      }
    }
    files.push({ ...file, entries });
  }
  if (queue.some(q => !parsed.has(keyOf(q)))) capped = true;
  return { urls: [...out].map(([k, v]) => ({ urlKey: k, url: v.url, lastmod: v.lastmod })), sitemapsFetched: fetched, sources, undeclared, oversized, files, capped };
}
