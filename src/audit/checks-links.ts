/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { AFFILIATE_HOSTS } from '../core/affiliate.js';
import { brandTokens, classifyAnchor } from '../core/backlinkProfile.js';
import { HTML_CT } from '../core/sql.js';
import type { CheckContext, CheckDef, RawFinding } from './checks.js';

/** Links within the site, and paid links out of it: what the words and the markup of each link tell Google. */
const rows = (c: CheckContext, sql: string, ...args: unknown[]): any[] => c.db.prepare(sql).all(...args);
const IDX = `status_code = 200 AND ${HTML_CT} AND indexable = 1`, SAMPLE = 10;
const pathOf = (u: string): string => { try { return new URL(u).pathname; } catch { return u; } };
/** Pages that belong in a menu, and nowhere else. */
const SUPPORT = /\/(?:contact|about|privacy|terms|cookies?|legal|imprint|impressum|log-?in|register|account|cart|basket|checkout|search|newsletter|sitemap|accessibility|returns?|refunds?|shipping|delivery|faqs?|help|support|careers?|press|policies|disclosure|disclaimer|authors?|tags?|topics?|categor(?:y|ies)|page)(?:[-/.]|$)/i;

/** Every in-content link into a page says "read more", "here" or the like, so none says what the page is about. */
function genericAnchors(c: CheckContext): RawFinding[] {
  const tokens = brandTokens(c.siteUrl ?? ''), by = new Map<string, { from: Set<string>; says: Map<string, number>; good: boolean }>();
  for (const l of rows(c, `SELECT DISTINCT l.source_key s, l.target_key t, l.anchor_text a, l.img_alt i FROM links l JOIN pages p ON p.url_key = l.target_key WHERE l.is_internal = 1 AND l.placement = 'body' AND l.source_key <> l.target_key AND p.${IDX}`)) {
    const said = String(l.a || l.i || '').replace(/[\s›»→>.…:!]+/g, ' ').trim(), x = by.get(l.t) ?? { from: new Set(), says: new Map(), good: false };
    // A link with no words (a bare image) has its own check; it says nothing either way.
    if (said) { if (classifyAnchor(said, tokens) === 'generic') { x.from.add(l.s); x.says.set(said.toLowerCase(), (x.says.get(said.toLowerCase()) ?? 0) + 1); } else x.good = true; }
    by.set(l.t, x);
  }
  return [...by].filter(([, x]) => !x.good && x.from.size >= 2).sort((a, b) => b[1].from.size - a[1].from.size).map(([k, x]) => ({ urlKey: k, evidence: { linkTexts: [...x.says.keys()].slice(0, 5).join(', '), pagesLinking: x.from.size, sources: [...x.from].slice(0, SAMPLE) } }));
}

/** The same descriptive words, in the text of different articles, send readers and Google to different pages. */
function oneAnchorManyPages(c: CheckContext): RawFinding[] {
  const tokens = brandTokens(c.siteUrl ?? ''), pages = rows(c, `SELECT COUNT(*) n FROM pages WHERE ${IDX}`)[0].n as number, by = new Map<string, Map<string, Set<string>>>(), used = new Map<string, Set<string>>();
  for (const l of rows(c, `SELECT DISTINCT l.source_key s, l.target_key t, LOWER(TRIM(l.anchor_text)) a FROM links l JOIN pages p ON p.url_key = l.target_key WHERE l.is_internal = 1 AND l.placement = 'body' AND l.source_key <> l.target_key AND p.${IDX} AND LENGTH(l.anchor_text) BETWEEN 8 AND 80`)) {
    if (SUPPORT.test(pathOf(l.t))) continue; // a tag or category chip under an article
    const a = l.a.replace(/\s+/g, ' '); if (!/\p{L}{3,}.*\s.*\p{L}{3,}/u.test(a) || classifyAnchor(a, tokens) !== 'keyword') continue;
    (used.get(a) ?? used.set(a, new Set()).get(a)!).add(l.s);
    const t = by.get(a) ?? by.set(a, new Map()).get(a)!; (t.get(l.t) ?? t.set(l.t, new Set()).get(l.t)!).add(l.s);
  }
  const out: RawFinding[] = [];
  for (const [a, targets] of by) {
    // A button on every page ("view full details") is the template talking, not a choice of words.
    if (targets.size < 2 || targets.size > 5 || used.get(a)!.size > Math.max(10, pages * 0.1)) continue;
    const l = [...targets].map(([t, s]) => ({ t, n: s.size, s })).sort((x, y) => y.n - x.n), both = l.filter(x => x.n >= 2);
    // Twice each, from different pages: once can be a slip, or an old article naming an old page.
    // Both from one page is a list of cards: two products or two jobs with the same name.
    if (both.length < 2 || both.some((x, i) => both.some((y, j) => j > i && [...x.s].some(s => y.s.has(s))))) continue;
    out.push({ urlKey: both[0].t, evidence: { linkText: a, pages: l.slice(0, SAMPLE).map(x => ({ url: x.t, linkedThisWayFrom: x.n, example: [...x.s][0] })), note: 'Judgement: two pages can fairly share these words, such as a guide and a shop page. Then make each link say which it is.' } });
  }
  return out.sort((x, y) => (y.evidence.pages as { linkedThisWayFrom: number }[])[1].linkedThisWayFrom - (x.evidence.pages as { linkedThisWayFrom: number }[])[1].linkedThisWayFrom);
}

/** Tracking parameters that shops and networks use only for paid referrals. */
const PAID_PARAM = /[?&](?:affid|aff_id|affiliate_?id|irclickid|awinaffid|ascsubtag|afftrack)=[^&]/i, AMAZON = /(?:^|\.)amazon\.[a-z.]{2,6}$/;
export function isPaidLink(u: string): boolean {
  let x: URL; try { x = new URL(u); } catch { return false; }
  const h = x.hostname.toLowerCase().replace(/^www\./, '');
  return AFFILIATE_HOSTS.some(d => h === d || h.endsWith(`.${d}`)) || (AMAZON.test(h) && /-\d\d$/.test(x.searchParams.get('tag') ?? '')) || PAID_PARAM.test(x.search);
}
function unmarkedPaidLinks(c: CheckContext): RawFinding[] {
  const by = new Map<string, { n: number; eg: { target: string; linkText: string | null }[] }>();
  for (const l of rows(c, `SELECT DISTINCT l.source_key s, l.target_url t, l.anchor_text a, l.rel r FROM links l JOIN pages p ON p.url_key = l.source_key WHERE l.is_internal = 0 AND p.${IDX}`)) {
    if (/\b(?:sponsored|nofollow)\b/i.test(l.r ?? '') || !isPaidLink(l.t)) continue;
    const x = by.get(l.s) ?? { n: 0, eg: [] }; x.n++; if (x.eg.length < SAMPLE) x.eg.push({ target: l.t, linkText: l.a || null }); by.set(l.s, x);
  }
  return [...by].sort((a, b) => b[1].n - a[1].n).map(([k, x]) => ({ urlKey: k, evidence: { unmarked: x.n, examples: x.eg } }));
}

/** In the menu or footer, and never mentioned in the text of any page. */
function menuOnly(c: CheckContext): RawFinding[] {
  return rows(c, `SELECT p.url_key k, p.url u, SUM(l.placement = 'body') b, COUNT(DISTINCT l.source_key) n FROM pages p JOIN links l ON l.target_key = p.url_key AND l.is_internal = 1 AND l.source_key <> p.url_key WHERE p.${IDX} GROUP BY p.url_key HAVING b = 0 ORDER BY n DESC`)
    .filter(r => !/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/i.test(pathOf(r.u)) && !SUPPORT.test(pathOf(r.u))).map(r => ({ urlKey: r.k, evidence: { pagesLinkingFromMenus: r.n, inContentLinks: 0 } }));
}

export const LINK_CHECKS: CheckDef[] = [
  { id: 'generic-internal-anchors', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 2, fixType: 'per-page', title: 'Every link to this page says "read more" or the like',
    fix: 'Change at least one in-content link so its words say what the page is about. Google reads the words of a link to understand the page behind it, and so do people using a screen reader.', run: genericAnchors },
  { id: 'one-anchor-several-pages', category: 'onpage', severity: 'low', labels: ['D', 'N'], certainty: 0.6, effortBase: 2, fixType: 'per-page', title: 'The same link words point to different pages',
    fix: 'Choose the page these words should lead to and point the links there, or change the words so each link names its own page. Mixed signals make it harder for Google to tell which page is about this.', run: oneAnchorManyPages },
  { id: 'unmarked-paid-links', category: 'onpage', severity: 'med', labels: ['D'], certainty: 1, effortBase: 2, fixType: 'global', title: 'Affiliate links not marked as paid',
    fix: 'Add rel="sponsored" to these links (rel="nofollow" is accepted too). Google asks for this on every link you can earn from: https://developers.google.com/search/docs/crawling-indexing/qualify-outbound-links', run: unmarkedPaidLinks },
  { id: 'menu-only-pages', category: 'crawlability', severity: 'low', labels: ['D'], certainty: 1, effortBase: 2, fixType: 'per-page', title: 'Page linked only from menus or the footer',
    fix: 'Link to it from the text of a page or two about the same subject. A link in a sentence says what the page is about; a menu gives every page the same small push.', run: menuOnly },
];
