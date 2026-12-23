/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { gscFreshness } from '../gscFreshness.js';
import { pageRowsFor } from '../gscPageTotals.js';
import { hasGscRows } from '../gscRows.js';
import { shortTitle } from './base.js';
import { words } from './lists.js';

/** The site's own pages, as the Site plan views read them: what each says, how it is linked and how often Google shows it. */
export const PLAN_DAYS = 90, MOST_PAGES = 3000;
export type PageKind = 'content' | 'list' | 'support';
export interface SitePage {
  page: string; path: string; folder: string; title: string; text: string; kind: PageKind; strength: number;
  /** Other pages whose own text links to it. */
  links: number;
  /** null = the site holds no Search Console data. */
  impressions: number | null; clicks: number | null; position: number | null;
}
export const pathOf = (u: string): string => { try { return decodeURI(new URL(u).pathname) || '/'; } catch { return u; } };
/** Pages every site has, which are about the business and not a topic. */
const SUPPORT = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:pages\/|policies\/)?(?:contact|about|privacy|terms|cookies?|legal|imprint|impressum|login|log-in|register|account|cart|basket|checkout|search|thank|newsletter|sitemap|accessibility|returns?|refunds?|shipping|delivery|warranty|careers|jobs|press|faqs?|disclaimer|gdpr|unsubscribe)(?:[-_](?:us|me|you|the|our|and|of|on|for|policy|policies|conditions|service|use|sale|notice|statement|info|information|page|team|story|form|details|results?|returns?|refunds?|delivery|shipping|exchanges|privacy|cookies?|preferences|settings|signup|sign-up|confirm(?:ed|ation)?|centre|center|kit))*(?:[/.]|$)/i;
const LISTS = /\/(?:tags?|categor(?:y|ies)|authors?|archives?|topics?|page)\/|\/(?:tags?|authors?|archives?)$/i;
const COPIES = /[?&](?:page|p|sort|sort_by|order|filter|view|dir|limit|variant)[=.[]|\/page\/\d+/i;

export function sitePages(adb: AuditDatabase): { pages: SitePage[]; total: number; end: string | null; shown: boolean } {
  const end = hasGscRows(adb.db) ? gscFreshness(adb.db).effectiveMax : null, seen = new Map<string, { impressions: number; clicks: number; position: number | null }>();
  if (end) {
    const T = pageRowsFor(adb.db, end, PLAN_DAYS).table;
    for (const r of adb.db.prepare(`SELECT page_key page, SUM(impressions) impressions, SUM(clicks) clicks, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) position FROM ${T} WHERE date > date(@end, '-${PLAN_DAYS} days') AND date <= @end GROUP BY page_key`).iterate({ end }) as Iterable<{ page: string; impressions: number; clicks: number; position: number | null }>) seen.set(r.page, r);
  }
  const links = new Map((adb.db.prepare(`SELECT target_key page, COUNT(DISTINCT source_key) n FROM links WHERE is_internal = 1 AND placement = 'body' AND source_key <> target_key GROUP BY target_key`).all() as { page: string; n: number }[]).map(r => [r.page, r.n]));
  const all = (adb.db.prepare(`SELECT url_key page, title, h1, body_chunks chunks, ipr FROM pages WHERE indexable = 1 AND status_code = 200 AND is_internal IS NOT 0 AND COALESCE(title, h1) IS NOT NULL`).all() as { page: string; title: string | null; h1: string | null; chunks: string | null; ipr: number | null }[]).filter(r => !COPIES.test(r.page));
  const under = new Map<string, number>();
  for (const r of all) { const p = pathOf(r.page).replace(/\/$/, ''), up = p.slice(0, p.lastIndexOf('/')); if (up) under.set(up, (under.get(up) ?? 0) + 1); }
  const pages = all.map((r): SitePage => {
    const path = pathOf(r.page), g = seen.get(r.page), title = shortTitle(r.title || r.h1 || path), parts = path.split('/').filter(Boolean);
    let body = ''; try { body = (JSON.parse(r.chunks ?? '[]') as { heading?: string; text?: string }[]).slice(0, 4).map(c => `${c.heading ?? ''} ${c.text ?? ''}`).join(' ').slice(0, 500); } catch { /* unreadable: the title stands alone */ }
    return {
      page: r.page, path, title, text: `${title}. ${r.h1 && r.h1 !== title ? `${r.h1}. ` : ''}${body}`, strength: r.ipr ?? 0, links: links.get(r.page) ?? 0,
      folder: parts.length > 1 ? `/${parts[0]}/` : parts.length ? 'Top level' : 'Home page',
      kind: !parts.length || SUPPORT.test(path) ? 'support' : LISTS.test(path) || (under.get(path.replace(/\/$/, '')) ?? 0) >= 3 ? 'list' : 'content',
      impressions: end ? g?.impressions ?? 0 : null, clicks: end ? g?.clicks ?? 0 : null, position: g?.position ?? null,
    };
  }).sort((a, b) => (b.impressions ?? 0) - (a.impressions ?? 0) || b.strength - a.strength);
  return { pages: pages.slice(0, MOST_PAGES), total: pages.length, end, shown: !!end };
}

/** Closeness of meaning, 0 to 1: the vectors are already of length one. */
export const near = (a: Float32Array, b: Float32Array): number => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
/**
 * Pages in groups by meaning. Items come in order of importance. Each joins the group whose middle it is
 * closest to, when that is close enough; then every item is placed again now that the middles are known.
 */
export function bySubject(v: Float32Array[], closeEnough: number, rounds = 6): number[] {
  const mid: Float32Array[] = [], at = new Array<number>(v.length).fill(-1);
  const best = (x: Float32Array): [number, number] => { let k = -1, s = -1; mid.forEach((m, i) => { const n = near(x, m); if (n > s) { s = n; k = i; } }); return [k, s]; };
  const middle = (k: number): void => { const m = new Float32Array(v[0].length); let n = 0; v.forEach((x, i) => { if (at[i] === k) { n++; for (let j = 0; j < m.length; j++) m[j] += x[j]; } }); if (!n) return; const l = Math.hypot(...m) || 1; for (let j = 0; j < m.length; j++) m[j] /= l; mid[k] = m; };
  v.forEach((x, i) => { const [k, s] = best(x); if (k >= 0 && s >= closeEnough) { at[i] = k; middle(k); } else { mid.push(x); at[i] = mid.length - 1; } });
  for (let r = 0; r < rounds; r++) {
    let moved = 0;
    v.forEach((x, i) => { const [k, s] = best(x), to = s >= closeEnough || k === at[i] ? k : at[i]; if (to !== at[i]) { at[i] = to; moved++; } });
    mid.forEach((_, k) => middle(k));
    if (!moved) break;
  }
  const order = new Map<number, number>(); // numbered again, so that no number is empty
  return at.map(k => { if (!order.has(k)) order.set(k, order.size); return order.get(k)!; });
}

export const EMPTY = /^(?:how|up|what|why|when|where|who|which|best|top|guide|review|reviews|vs|versus|using|use|your|you|our|we|do|does|can|should|really|new|complete|ultimate|introduction|explained|from|by|at|as|be|this|that|into|without|not|no|get|make|buy|choose|need|needs|connect|build|built|set|setup|run|work|works|working|test|tested|comes|down|things|ways|tips|free|step|steps|beginners?|beginner's|official|download|latest|top|vs|\d+)$/i;
/** What a group is about: the words most of its titles share and few others do, spelt as the site spells them. */
export function nameOf(titles: string[], others: string[], fallback: string): string {
  const count = (l: string[]): Map<string, { n: number; as: Map<string, number>; len: number }> => {
    const m = new Map<string, { n: number; as: Map<string, number>; len: number }>();
    for (const t of l) {
      const mine = new Set<string>();
      for (const part of t.split('|')) {
      const w = part.split(/[^\p{L}\p{N}.+#'’-]+/u).map(x => x.replace(/^[.'’-]+|[.'’-]+$/g, '')).filter(Boolean);
      for (let len = 1; len <= 3; len++) for (let i = 0; i + len <= w.length; i++) {
        const p = w.slice(i, i + len);
        if (EMPTY.test(p[0]) || EMPTY.test(p[len - 1]) || !words(p[0]).size || !words(p[len - 1]).size) continue;
        const key = [...words(p.join(' '))].join(' '), as = p.join(' '); if (!key || mine.has(key)) continue; mine.add(key);
        const x = m.get(key) ?? m.set(key, { n: 0, as: new Map(), len }).get(key)!; x.n++; x.as.set(as, (x.as.get(as) ?? 0) + 1);
      }
      }
    }
    return m;
  };
  const here = count(titles), there = count(others);
  const l = [...here].filter(([, x]) => x.n >= Math.max(2, titles.length * 0.3)).map(([k, x]) => ({ x, s: (x.n / titles.length) * (1 + 0.4 * (x.len - 1)) * Math.log2(1 + (others.length + 1) / (1 + (there.get(k)?.n ?? 0))) })).sort((a, b) => b.s - a.s);
  // One word has to belong here: a word the whole site uses names nothing.
  const alone = l[0] && l[0].x.len === 1 && l[0].x.n / titles.length < 4 * ((there.get([...here].find(([, x]) => x === l[0].x)![0])?.n ?? 0) / Math.max(1, others.length));
  if (!l.length || alone) { const two = l.find(o => o.x.len > 1); if (!two) return fallback; l.unshift(two); }
  // As the titles spell it, where they do: searches are all in lower case.
  const as = [...l[0].x.as].sort((a, b) => Number(/\p{Lu}/u.test(b[0])) - Number(/\p{Lu}/u.test(a[0])) || b[1] - a[1])[0][0];
  return as.charAt(0).toUpperCase() + as.slice(1);
}
