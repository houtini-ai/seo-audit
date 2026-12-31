/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';
import { slugSimilarity, tokenWeights } from '../core/slugs.js';

/**
 * Finding → fix generators. Each produces a concrete, paste-ready remediation from
 * crawl/GSC data — the differentiator over a static report. All are dry-run: they
 * return artifacts, they never write to the user's site.
 */

// schema-dts is compile-time types; at runtime we build plain objects + serialise.
// safeJsonLd escapes for safe <script> embedding (per schema-dts docs).
const safeJsonLd = (data: unknown): string =>
  JSON.stringify(data, null, 2).replace(/</g, '\\u003C').replace(/>/g, '\\u003E').replace(/&/g, '\\u0026').replace(/'/g, '\\u0027');

export const pathOf = (u: string): string => { try { return new URL(u).pathname; } catch { return u || '/'; } };
const pathTokens = (u: string): string[] => pathOf(u).toLowerCase().split(/[/\-_.]+/).filter(Boolean);
function tokenOverlap(a: string, b: string): number {
  const ta = new Set(pathTokens(a)), tb = new Set(pathTokens(b));
  if (!tb.size) return 0;
  let m = 0;
  for (const t of tb) if (ta.has(t)) m++;
  return m / Math.max(ta.size, tb.size);
}

// ── JSON-LD generation (for missing-structured-data) ──────────────────────
export interface JsonLdResult { type: string; jsonLd: Record<string, unknown>; scriptTag: string; filledFrom: string[]; todo: string[] }

/** A shop's category pages live under /shop/ too: only a price or og:type=product says a page is one product. */
const isProduct = (og: Record<string, string>): boolean => /^(og:)?product/i.test(og['og:type'] ?? '') || Object.keys(og).some(k => /^(product|og):price/i.test(k));
function inferType(urlKey: string, og: Record<string, string>): string {
  const p = pathOf(urlKey);
  if (p === '/' || p === '') return 'Organization';
  if (/\/(articles?|blog|news|posts?|guides?)\//.test(p)) return 'Article';
  if (isProduct(og)) return 'Product';
  return 'WebPage';
}

// Resolve a possibly-relative URL to absolute against the page URL (Google requires
// absolute image/logo URLs — generating a relative one just reproduces the finding).
function absUrl(v: string | undefined, base: string): string | undefined {
  if (!v) return undefined;
  try { return new URL(v, base).toString(); } catch { return v; }
}

export function generateJsonLd(page: any): JsonLdResult {
  // A malformed og_tags row must degrade to a fix without og:image, not error the tool call.
  const og: Record<string, string> = (() => { try { return page.og_tags ? JSON.parse(page.og_tags) : {}; } catch { return {}; } })();
  const type = inferType(page.url_key, og);
  const filledFrom: string[] = [];
  const todo: string[] = [];
  const o: Record<string, unknown> = { '@context': 'https://schema.org', '@type': type };
  const ogImage = absUrl(og['og:image'], page.url); // absolutised

  if (type === 'Organization') {
    if (page.title) { o.name = page.title; filledFrom.push('name←title'); } else todo.push('name');
    o.url = page.url; filledFrom.push('url');
    // A page title is a slogan as often as a name, and og:image is a banner: neither is passed off as the logo.
    todo.push('name: check it is the organisation\'s own name', 'logo', 'sameAs (social profiles)');
  } else if (type === 'Article') {
    o.headline = page.h1 || page.title || ''; filledFrom.push('headline←h1/title');
    o.url = page.url; filledFrom.push('url');
    if (page.meta_description) { o.description = page.meta_description; filledFrom.push('description'); }
    if (ogImage) { o.image = ogImage; filledFrom.push('image←og:image'); } else todo.push('image');
    o.author = { '@type': 'Person', name: 'TODO — author name' };
    todo.push('author.name', 'datePublished', 'dateModified');
  } else if (type === 'Product') {
    if (page.title) { o.name = page.title; filledFrom.push('name←title'); } else todo.push('name');
    if (ogImage) { o.image = ogImage; filledFrom.push('image←og:image'); } else todo.push('image');
    o.offers = { '@type': 'Offer', price: 'TODO', priceCurrency: 'TODO' };
    todo.push('offers.price', 'offers.priceCurrency', 'offers.availability');
  } else {
    if (page.title) { o.name = page.title; filledFrom.push('name←title'); }
    o.url = page.url; filledFrom.push('url');
    if (page.meta_description) { o.description = page.meta_description; filledFrom.push('description'); }
  }
  return { type, jsonLd: o, scriptTag: `<script type="application/ld+json">\n${safeJsonLd(o)}\n</script>`, filledFrom, todo };
}

// ── Redirect suggestion (for broken-internal-links / 404s) ────────────────
export interface RedirectResult { brokenUrl: string; suggested: string | null; score: number; rule: string; note?: string }

export type RedirectFormat = 'htaccess' | 'nginx' | 'nextjs';

// Escape regex metacharacters — a path with `.`/`+`/`(` must not match other URLs or
// break the nginx config load.
const reEsc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** One form of a path, to tell whether two are the same page: decoded, no final slash. */
const samePath = (p: string): string => { try { return decodeURIComponent(p).replace(/\/+$/, '') || '/'; } catch { return p.replace(/\/+$/, '') || '/'; } };
const comment = (format: RedirectFormat, text: string): string => text.split('\n').map(l => `${format === 'nextjs' ? '//' : '#'} ${l}`).join('\n');
/** In a destination these mean something to one of the servers (a captured group, the end of a line, a named part). */
const safeTarget = (path: string, format: RedirectFormat): string => path.replace(format === 'nextjs' ? /[$;'"{}\\:()*+]/g : /[$;'"{}\\]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * One permanent redirect for one address, or why there isn't one to give. A rule here is pasted into a live
 * server, so whenever the server's own matching can't tell this address from another, there is no rule:
 *  - these rules see the path alone, so an address with a query (/?p=123) would take the page at its path with it;
 *  - a rule for the home page or the site's front controller takes the whole site with it;
 *  - a rule onto the same path (http to https, a final slash) goes round for ever.
 */
export function ruleBetween(from: string, to: string, format: RedirectFormat): { rule: string; note?: undefined } | { rule: null; note: string } {
  let a: URL, b: URL;
  try { a = new URL(from); b = new URL(to); } catch { return { rule: null, note: `${from} or its destination is not a full address.` }; }
  const bare = (h: string): string => h.replace(/^www\./, ''), elsewhere = bare(a.host) !== bare(b.host);
  if (a.search) return { rule: null, note: `${a.pathname}${a.search} has a query, and a plain redirect rule sees only the path: it would redirect every address at ${a.pathname}. Redirect it in your CMS or its redirect plugin instead.` };
  if (a.pathname === '/' || /^\/(?:index|default)\.(?:php|html?|aspx?|jsp)$/i.test(a.pathname)) return { rule: null, note: `${a.pathname} is the way in to the whole site, so no redirect rule is given for it. Check what this address should do by hand.` };
  if (!elsewhere && samePath(a.pathname) === samePath(b.pathname)) return { rule: null, note: 'Both addresses have the same path, so a redirect rule would loop. The server already sends one form to the other: point the links at the final address.' };
  let path: string; try { path = decodeURIComponent(a.pathname); } catch { return { rule: null, note: `${a.pathname} is not written in a form a redirect rule can match.` }; }
  if (format === 'htaccess' && b.search.includes('&')) return { rule: null, note: `The destination has a query with "&" in it, which an Apache rule can misread. Write that one by hand.` };
  if (format === 'htaccess' && b.pathname.includes('%')) return { rule: null, note: `The destination has encoded characters (${b.pathname}), which an Apache rule can encode a second time. Write that one by hand.` };
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(path) || (format === 'nextjs' && /[^\x20-\x7e]/.test(path))) return { rule: null, note: `${a.pathname} has characters this kind of rule can't match safely. Redirect it by hand.` };
  return { rule: redirectRule(path, (elsewhere ? b.origin : '') + safeTarget(b.pathname, format) + b.search.replace(/[$;'"{}\\]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`), format) };
}

// One exact-match 301 rule. htaccess uses RedirectMatch with an anchored regex — plain
// `Redirect 301 /from /to` is PREFIX-matching and silently redirects every sub-path. Apache and nginx
// compare with the DECODED path. The final slash is optional: the stored address has lost its own.
export function redirectRule(fromPath: string, toPath: string, format: RedirectFormat): string {
  if (format === 'nextjs') return `{ source: ${JSON.stringify(fromPath.replace(/[:()*+?{}\\]/g, '\\$&'))}, destination: ${JSON.stringify(toPath)}, permanent: true },`;
  const re = `^${reEsc(fromPath.replace(/\/+$/, ''))}/?$`, quoted = /[\s;"'{}#]/.test(re) ? `"${re.replace(/"/g, '\\"')}"` : re;
  return format === 'nginx' ? `rewrite ${quoted} ${toPath} permanent;` : `RedirectMatch 301 ${quoted} ${toPath}`;
}

/**
 * Suggest a 301 for a broken/redirecting URL. When the crawler already RECORDED the real
 * destination (redirect findings), pass it as `knownTarget` — it is used verbatim. Otherwise the most
 * similar live page is only a guess, so its rule comes commented out: pasted unread, it does nothing.
 */
export function suggestRedirect(brokenUrl: string, livePages: { url: string }[], format: RedirectFormat = 'htaccess', knownTarget?: string | null): RedirectResult {
  const from = pathOf(brokenUrl);
  if (knownTarget) {
    const r = ruleBetween(brokenUrl, knownTarget, format);
    return { brokenUrl, suggested: knownTarget, score: 1, rule: r.rule ?? comment(format, r.note), ...(r.note ? { note: r.note } : {}) };
  }
  // The last part of the path says what the page was. Folders and dates are shared by pages about anything.
  const last = (u: string): string => `https://x/${pathOf(u).split('/').filter(Boolean).pop() ?? ''}`;
  const weights = tokenWeights(livePages.map(p => last(p.url)));
  let best: string | null = null, bestScore = 0;
  for (const p of livePages) { const s = slugSimilarity(last(brokenUrl), last(p.url), weights); if (s > bestScore) { bestScore = s; best = p.url; } }
  const score = Math.round(bestScore * 100) / 100;
  if (!best || bestScore < 0.6) return { brokenUrl, suggested: null, score, rule: comment(format, `no confident match for ${from} — choose a target manually`) };
  const r = ruleBetween(brokenUrl, best, format), note = r.note ?? `${best} is the live page with the most similar address. That is a guess: check that it answers the same need, then remove the comment mark.`;
  return { brokenUrl, suggested: best, score, rule: comment(format, r.rule ? `${note}\n${r.rule}` : note), note };
}

/** Collapse a recorded redirect chain: one exact-match rule per hop, straight to the final URL. `skipped`: hops no rule can be given for, and why. */
export function collapseChainRules(finalUrl: string, hops: { from: string; to: string }[], format: RedirectFormat): { finalUrl: string; rules: string[]; skipped?: { from: string; why: string }[] } {
  const rules = new Set<string>(), skipped: { from: string; why: string }[] = [];
  for (const h of hops) { const r = ruleBetween(h.from, finalUrl, format); if (r.rule) rules.add(r.rule); else skipped.push({ from: h.from, why: r.note! }); }
  return { finalUrl, rules: [...rules], ...(skipped.length ? { skipped } : {}) };
}

// ── Internal-link suggestions (for orphan / striking-distance) ────────────
export interface LinkSuggestion { donorUrl: string; ipr: number; inlinkCount: number; relevance: number }

export function suggestInternalLinks(db: Database.Database, receiverUrlKey: string, anchor: string): { anchor: string; donors: LinkSuggestion[] } {
  const alreadyLinking = new Set(
    (db.prepare('SELECT DISTINCT source_key FROM links WHERE target_key = ?').all(receiverUrlKey) as { source_key: string }[]).map(r => r.source_key),
  );
  // Donors come from the 80 highest-iPR pages (link equity flowing from strong pages to the
  // under-linked receiver), then the most topically related of those win; iPR breaks ties.
  // HTML pages only — never suggest linking from a non-HTML resource (RSS feed, image, PDF).
  // Match the MIME type before any charset parameter (mirrors isHtmlContentType).
  const candidates = db.prepare(
    "SELECT url, url_key, ipr, inlink_count FROM pages WHERE status_code=200 AND indexable=1 AND (LOWER(content_type) LIKE 'text/html%' OR LOWER(content_type) LIKE 'application/xhtml+xml%') AND url_key != ? ORDER BY ipr DESC LIMIT 80",
  ).all(receiverUrlKey) as { url: string; url_key: string; ipr: number; inlink_count: number }[];
  const donors = candidates
    .filter(c => !alreadyLinking.has(c.url_key))
    .map(c => ({ donorUrl: c.url, ipr: Math.round(c.ipr ?? 0), inlinkCount: c.inlink_count, relevance: Math.round(tokenOverlap(c.url, receiverUrlKey) * 100) / 100 }))
    .sort((a, b) => b.relevance - a.relevance || b.ipr - a.ipr)
    .slice(0, 5);
  return { anchor, donors };
}
