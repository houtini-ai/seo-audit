/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';
import { pageRowsFor } from './gscPageTotals.js';
import { HTML_CT } from './sql.js';

/**
 * What a page makes a browser fetch, part by part: the answer to "what is slowing it down?".
 * A crawl lists the parts and weighs the images; it does not time them, so nothing here says how
 * many seconds a part costs. File sizes are the file named in the page: a phone may be sent a smaller one.
 */
export interface SpeedPart { part: string; found: string; /** Pages it is on. */ pages: number; /** The files or hosts to look at, worst first. */ look: string[]; fix: string }
export interface SpeedPage { page: string; clicks: number | null; answerMs: number | null; htmlKb: number | null; /** Images the page loads straight away; null when none could be weighed. */ imageKb: number | null; blocking: number; otherHosts: number; heaviest: { url: string; kb: number } | null }
export interface SpeedCauses { pagesRead: number; parts: SpeedPart[]; pages: SpeedPage[] }

const BLOCKS = `position = 'head' AND COALESCE(is_preload,0) = 0 AND ((type = 'js' AND COALESCE(is_async,0) = 0 AND COALESCE(is_defer,0) = 0 AND COALESCE(is_module,0) = 0) OR (type = 'css' AND (media IS NULL OR TRIM(LOWER(media)) IN ('', 'all', 'screen', 'only screen'))))`;
const HEAVY_IMAGE = 300_000, SLOW_MS = 800, BIG_HTML = 500_000, MANY_SCRIPTS = 15;
const size = (b: number): string => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1000)} KB`);
const host = (u: string): string => { try { return new URL(u).hostname; } catch { return u; } };
const num = (x: number): string => Math.round(x).toLocaleString('en-GB');
const on = (n: number): string => `${num(n)} ${n === 1 ? 'page' : 'pages'}`;
const middle = (l: number[]): number => { const s = [...l].sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)] ?? 0; };

export function speedCauses(db: Database.Database, maxDate: string | null): SpeedCauses | null {
  const has = (t: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t) && !!db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get();
  const pages = db.prepare(`SELECT url_key k, response_time_ms ms, bytes, content_encoding enc, (redirects IS NULL OR redirects IN ('', '[]')) straight FROM pages WHERE status_code = 200 AND ${HTML_CT}`).all() as { k: string; ms: number | null; bytes: number | null; enc: string | null; straight: number }[];
  if (!pages.length || !has('page_resources')) return null;
  const live = new Set(pages.map(p => p.k)), parts: SpeedPart[] = [];
  const clicks = new Map<string, number>();
  if (maxDate) for (const r of db.prepare(`SELECT page_key k, SUM(clicks) n FROM ${pageRowsFor(db, maxDate, 28).table} WHERE date <= ? AND date > date(?, '-28 days') AND page_key IS NOT NULL GROUP BY page_key`).all(maxDate, maxDate) as { k: string; n: number }[]) clicks.set(r.k, r.n);

  // Images: what each page loads straight away (not marked lazy), and the heaviest files.
  const early = new Map<string, number>(), heaviest = new Map<string, { url: string; kb: number }>();
  if (has('image_assets') && has('page_images')) {
    const files = new Map<string, { bytes: number; type: string; pages: Set<string>; early: boolean }>(), once = new Set<string>();
    for (const r of db.prepare(`SELECT i.page_key k, i.url, LOWER(COALESCE(i.loading, '')) = 'lazy' lazy, a.bytes, a.content_type type FROM page_images i JOIN image_assets a ON a.url = i.url WHERE i.kind = 'img' AND a.bytes > 0 AND a.status BETWEEN 200 AND 299`).iterate() as Iterable<{ k: string; url: string; lazy: number; bytes: number; type: string }>) {
      if (!live.has(r.k)) continue;
      const f = files.get(r.url) ?? files.set(r.url, { bytes: r.bytes, type: r.type, pages: new Set(), early: false }).get(r.url)!;
      f.pages.add(r.k); if (!r.lazy) f.early = true;
      if (r.bytes > (heaviest.get(r.k)?.kb ?? 0) * 1000) heaviest.set(r.k, { url: r.url, kb: Math.round(r.bytes / 1000) });
      if (!r.lazy && !once.has(`${r.k} ${r.url}`)) { once.add(`${r.k} ${r.url}`); early.set(r.k, (early.get(r.k) ?? 0) + r.bytes); }
    }
    const heavy = [...files].filter(([, f]) => f.bytes > HEAVY_IMAGE).sort((a, b) => b[1].bytes * b[1].pages.size - a[1].bytes * a[1].pages.size);
    if (heavy.length) {
      const on = new Set(heavy.flatMap(([, f]) => [...f.pages])), now = heavy.filter(([, f]) => f.early).length;
      parts.push({ part: 'Heavy images', pages: on.size, found: `${num(heavy.length)} ${heavy.length === 1 ? 'image' : 'images'} over 300 KB, ${size(heavy.reduce((s, [, f]) => s + f.bytes, 0))} in all. ${now ? `${num(now)} load straight away, before the visitor scrolls.` : 'All wait until the visitor scrolls to them.'}`,
        look: heavy.slice(0, 5).map(([u, f]) => `${u} (${size(f.bytes)}, ${f.type.replace('image/', '').toUpperCase()}, ${f.pages.size} ${f.pages.size === 1 ? 'page' : 'pages'})`), fix: 'Resize to the width shown and save as WebP or AVIF; turn an animated GIF into a video. Start with the ones that load straight away.' });
    }
  }
  // Files the browser must fetch before it can draw anything.
  const blocking = new Map<string, number>(), blockFiles = new Map<string, number>();
  for (const r of db.prepare(`SELECT DISTINCT page_key k, resource_url u FROM page_resources WHERE ${BLOCKS}`).iterate() as Iterable<{ k: string; u: string }>) { if (live.has(r.k)) { blocking.set(r.k, (blocking.get(r.k) ?? 0) + 1); blockFiles.set(r.u, (blockFiles.get(r.u) ?? 0) + 1); } }
  const top = (m: Map<string, number>): [string, number][] => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), typical = middle([...blocking.values()]);
  if (typical >= 3) parts.push({ part: 'Files that hold up the first paint', pages: blocking.size, found: `A typical page waits for ${num(typical)} stylesheets and scripts in its head before it can draw.`, look: top(blockFiles).slice(0, 6).map(([u, n]) => `${u} (${on(n)})`), fix: 'Add defer to scripts, load styles only where they are used, and put the few rules the top of the page needs in the page itself.' });
  // Scripts, and who they belong to.
  const scripts = new Map<string, number>(), hosts = new Map<string, Set<string>>(), others = new Map<string, Set<string>>();
  for (const r of db.prepare(`SELECT DISTINCT page_key k, resource_url u, type, party FROM page_resources WHERE type IN ('js', 'css', 'font') AND NOT (type = 'font' AND COALESCE(is_preload,0) = 0)`).iterate() as Iterable<{ k: string; u: string; type: string; party: string }>) {
    if (!live.has(r.k)) continue;
    if (r.type === 'js') scripts.set(r.k, (scripts.get(r.k) ?? 0) + 1);
    if (r.party === 'third') { const h = host(r.u); (hosts.get(h) ?? hosts.set(h, new Set()).get(h)!).add(r.k); (others.get(r.k) ?? others.set(r.k, new Set()).get(r.k)!).add(h); }
  }
  if (hosts.size) parts.push({ part: 'Code from other hosts', pages: others.size, found: `Pages load scripts or styles from ${num(hosts.size)} other ${hosts.size === 1 ? 'host' : 'hosts'}.`, look: [...hosts].sort((a, b) => b[1].size - a[1].size).slice(0, 6).map(([h, s]) => `${h} (${on(s.size)})`), fix: 'Remove what nobody uses any more, and load the rest after the page is usable.' });
  const usual = middle([...scripts.values()]);
  if (usual >= MANY_SCRIPTS) parts.push({ part: 'Many script files', pages: scripts.size, found: `A typical page loads ${num(usual)} script files.`, look: [], fix: 'Find which app, plugin or theme feature adds each one, and stop loading it on pages that do not use it.' });
  // The server and the page's own HTML.
  const timed = pages.filter(p => p.straight && p.ms != null), slow = timed.filter(p => p.ms! >= SLOW_MS).sort((a, b) => b.ms! - a.ms!);
  if (slow.length) parts.push({ part: 'Slow answers from the server', pages: slow.length, found: `${num(slow.length)} of ${num(timed.length)} pages took ${SLOW_MS / 1000} seconds or more to arrive; a typical one took ${num(middle(timed.map(p => p.ms!)))} ms. Timed once, from this computer.`, look: slow.slice(0, 5).map(p => `${p.k} (${num(p.ms!)} ms)`), fix: 'Cache the finished page. Check the slowest ones twice before acting: one slow answer can be chance.' });
  const big = pages.filter(p => (p.bytes ?? 0) > BIG_HTML).sort((a, b) => b.bytes! - a.bytes!);
  if (big.length) parts.push({ part: 'Large HTML', pages: big.length, found: `${num(big.length)} ${big.length === 1 ? 'page is' : 'pages are'} over 500 KB before images, scripts and styles.`, look: big.slice(0, 5).map(p => `${p.k} (${size(p.bytes!)})`), fix: 'Look for data, styles or menus repeated inside the page.' });

  const list = [...pages].sort((a, b) => (clicks.get(b.k) ?? 0) - (clicks.get(a.k) ?? 0) || (early.get(b.k) ?? 0) - (early.get(a.k) ?? 0)).slice(0, 8);
  return { pagesRead: pages.length, parts, pages: list.map(p => ({ page: p.k, clicks: maxDate ? clicks.get(p.k) ?? 0 : null, answerMs: p.straight ? p.ms : null, htmlKb: p.bytes == null ? null : Math.round(p.bytes / 1000), imageKb: early.has(p.k) ? Math.round(early.get(p.k)! / 1000) : null, blocking: blocking.get(p.k) ?? 0, otherHosts: others.get(p.k)?.size ?? 0, heaviest: heaviest.get(p.k) ?? null })) };
}
