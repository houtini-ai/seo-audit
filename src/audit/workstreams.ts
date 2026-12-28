/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Groups the checks into the handful of jobs a consultant would hand out. An audit can hold thousands
 * of findings across dozens of checks; these are the decisions behind them. Every check belongs to
 * exactly one job: named here, else by its category.
 */
export interface Workstream { id: string; label: string; /** What doing it gets you, in one line. */ why: string }

export const WORKSTREAMS: Workstream[] = [
  { id: 'fix-broken', label: 'Fix broken pages and redirects', why: 'Visitors, links and Google are being sent to pages that are gone or the long way round.' },
  { id: 'indexing', label: 'Get the right pages indexed', why: 'Google is told to skip pages you want found, or left to choose between copies.' },
  { id: 'snippets', label: 'Win more clicks from where you rank', why: 'These pages already show in search. Better titles and descriptions earn more of the clicks.' },
  { id: 'refresh', label: 'Refresh pages losing ground', why: 'Clicks or rankings are slipping on pages that used to earn them.' },
  { id: 'content', label: 'Answer the search better', why: 'The page ranks for something it barely covers, is thin, or competes with another of your pages.' },
  { id: 'links', label: 'Point internal links at what matters', why: 'Pages with demand are hard to reach from the rest of the site.' },
  { id: 'schema', label: 'Correct the structured data', why: 'Errors or gaps stop Google showing stars, prices, breadcrumbs and other extras.' },
  { id: 'speed', label: 'Cut what slows pages down', why: 'Heavy images, blocking files and slow responses cost visitors, on phones most of all.' },
  { id: 'access', label: 'Make pages usable for everyone', why: 'Links, buttons and images that assistive technology and Google cannot read.' },
  { id: 'housekeeping', label: 'Housekeeping', why: 'Security, sharing tags and set-up details. Worth doing, rarely urgent.' },
];

const NAMED: Record<string, string[]> = {
  'fix-broken': ['broken-internal-links', 'redirect-chain', 'internal-links-to-redirects', 'backlinks-to-404', 'ipr-bleed-by-status', 'redirect-to-non-indexable', 'redirect-loop', 'temporary-redirect-with-equity', 'redirect-retired', 'redirect-to-homepage', 'broken-subresource', 'external-broken', 'external-unreachable', 'external-redirected', 'broken-image', 'traffic-to-dead-url', 'soft-404-shell', 'soft-404-handling', 'product-gone-404', 'meta-refresh-redirect'],
  snippets: ['ctr-below-expected', 'impressions-rising-clicks-flat', 'missing-title', 'duplicate-title', 'multiple-title', 'title-too-long', 'title-h1-mismatch', 'title-missing-top-query', 'title-changed-by-js', 'missing-meta-description', 'duplicate-meta-description', 'multiple-meta-description', 'meta-description-length', 'snippet-restricted', 'data-nosnippet-on-main', 'image-preview-restricted', 'discover-max-image-preview'],
  refresh: ['traffic-decay', 'lost-queries', 'position-slipping', 'stale-content', 'nonbrand-decline-masked', 'rising-pages', 'clicks-down-on-last-year'],
  content: ['striking-distance', 'keyword-cannibalisation', 'h1-missing-top-query', 'body-missing-top-query', 'rag-answer-gap', 'weak-passage-answer', 'answer-not-front-loaded', 'intent-vs-pagetype-mismatch', 'missing-h1', 'multiple-h1', 'heading-hierarchy'],
  links: ['generic-internal-anchors', 'one-anchor-several-pages', 'menu-only-pages', 'unmarked-paid-links', 'orphan-no-links', 'orphan-with-impressions', 'deep-pages', 'underlinked-high-demand', 'underlinked-editorial', 'high-ipr-no-traffic', 'anchor-text-incoherent', 'entity-internal-link-gap', 'internal-nofollow', 'excessive-links', 'non-crawlable-links', 'meta-nofollow', 'internal-links-other-form'],
  indexing: ['ghost-pages', 'robots-blocked-with-traffic', 'robots-txt-unreachable', 'robots-txt-health', 'ai-search-bot-blocked', 'faceted-spider-trap', 'discover-crawl-waste', 'pagination-canonical-to-page-1', 'sitemap-orphan', 'content-only-in-rendered-dom', 'hydration-content-loss'],
  speed: ['images-missing-dimensions'],
  access: ['image-alt', 'missing-lang', 'missing-viewport'],
  housekeeping: ['missing-social-tags', 'og-incomplete', 'favicon-missing', 'analytics-missing', 'discover-missing-og'],
};
const BY_CHECK = new Map(Object.entries(NAMED).flatMap(([w, ids]) => ids.map(id => [id, w] as const)));
const BY_CATEGORY: Record<string, string> = {
  crawlability: 'indexing', indexation: 'indexing', onpage: 'housekeeping', content: 'content', schema: 'schema',
  security: 'housekeeping', performance: 'speed', accessibility: 'access', merged: 'content',
};

export const workstreamOf = (checkId: string, category: string): string => BY_CHECK.get(checkId) ?? BY_CATEGORY[category] ?? 'housekeeping';
/** What to do first: the audit's own order, each check once. The dashboard and the chat card both use it. */
export function firstFindings<T extends { check_id: string }>(top: readonly T[], most: number): T[] {
  const seen = new Set<string>();
  return top.filter(f => !seen.has(f.check_id) && !!seen.add(f.check_id)).slice(0, most);
}
/** Check ids named above, for the test that every one still exists. */
export const NAMED_CHECKS: string[] = [...BY_CHECK.keys()];
