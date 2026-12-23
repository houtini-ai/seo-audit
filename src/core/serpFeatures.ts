/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { hostMatchesDomain, organicHost, referenceHost } from './serpHost.js';
import { LOCAL_BUSINESS_TYPES, collectTypedNodes, typesOf } from '../audit/schemaTypes.js';
import type { SiteType } from './siteProfileStore.js';

/**
 * Every feature of a Google results page the console knows, in one place: its plain name, who can win
 * it, what a page needs first, and how we can tell who has it. Every view, chart and label reads this.
 * `type` is DataForSEO's name for it.
 */
export type Need = 'indexed' | 'snippet' | 'top10' | 'passage' | 'product' | 'video' | 'article' | 'largeImage' | 'images' | 'recipe' | 'job' | 'event' | 'local' | 'review' | 'lodging';
export interface SerpFeature {
  type: string; label: string;
  /** page: one of your pages can win it. listing: a listing or feed does (shop, map). part: you join in, on someone else's site. none: nothing to win. */
  won: 'page' | 'listing' | 'part' | 'none';
  needs: Need[];
  how: string;
  /** Only these kinds of site can win it. Absent = any. */
  sites?: SiteType[];
  /** On nearly every page, so it says nothing about a market: left out of charts. */
  common?: true;
}
const f = (type: string, label: string, won: SerpFeature['won'], needs: Need[], how: string, o: Partial<SerpFeature> = {}): SerpFeature => ({ type, label, won, needs, how, ...o });
const BASE: Need[] = ['indexed', 'snippet'];
export const SERP_FEATURES: SerpFeature[] = [
  f('organic', 'Normal results', 'page', ['indexed'], 'Rank for the search.', { common: true }),
  f('ai_overview', 'AI Overview', 'page', [...BASE, 'passage'], 'Answer the search in one clear passage on a page Google can read. Google asks for no special markup.'),
  f('ai_mode', 'AI Mode', 'page', [...BASE, 'passage'], 'The same as an AI Overview: a clear passage on a page Google can read.'),
  f('featured_snippet', 'Featured snippet', 'page', [...BASE, 'top10', 'passage'], 'Answer the search directly under a heading that asks it, in the format Google shows now: a paragraph, a list or a table.'),
  f('people_also_ask', 'People also ask', 'page', [...BASE, 'passage'], 'Answer the question in a short passage under a heading that asks it.'),
  f('video', 'Videos', 'page', [...BASE, 'video'], 'Publish a video that answers the search, on YouTube or on a page of its own with video markup.'),
  f('short_videos', 'Short videos', 'part', [], 'Post a short vertical video that answers the search on YouTube, TikTok or Instagram.'),
  f('images', 'Images', 'page', ['indexed', 'images', 'largeImage'], 'Use your own images, with alt text, near the words they show.', { common: true }),
  f('popular_products', 'Popular products', 'listing', ['indexed', 'product'], 'List the product in Merchant Center, or mark up the product page with price and stock.', { sites: ['ecommerce'] }),
  f('shopping', 'Shopping', 'listing', ['indexed', 'product'], 'List the product in Merchant Center, or mark up the product page with price and stock.', { sites: ['ecommerce'] }),
  f('refine_products', 'Product filters', 'none', [], 'Google shows these to narrow a search. They show which filters buyers use.'),
  f('product_considerations', 'Things to know', 'none', [], 'Google writes these. They show what buyers weigh up, so cover them on your page.'),
  f('compare_sites', 'Compare sites', 'part', [], 'Shows sites that compare offers. Ask to be listed on the ones shown.'),
  f('google_reviews', 'Reviews', 'listing', ['local'], 'Reviews of a Google Business Profile.', { sites: ['local', 'travel'] }),
  f('perspectives', 'What people are saying', 'part', [], 'Forum posts and social videos. Take part, under your own name, in the threads Google shows.'),
  f('discussions_and_forums', 'Discussions and forums', 'part', [], 'Take part, under your own name, in the threads Google shows.'),
  f('twitter', 'Posts on X', 'part', [], 'Posts from accounts Google picks for the search.'),
  f('local_pack', 'Local results', 'listing', ['local'], 'Complete a Google Business Profile for each place customers can visit.', { sites: ['local', 'travel', 'ecommerce'] }),
  f('map', 'Map', 'listing', ['local'], 'Complete a Google Business Profile for each place customers can visit.', { sites: ['local', 'travel', 'ecommerce'] }),
  f('hotels_pack', 'Hotels', 'listing', ['lodging'], 'List the property in Hotel Center or a Business Profile.', { sites: ['travel'] }),
  f('google_flights', 'Flights', 'none', [], 'Airlines and booking partners supply these.'),
  f('jobs', 'Jobs', 'page', ['indexed', 'job'], 'Mark up each vacancy with JobPosting, one job to a page.', { sites: ['jobs'] }),
  f('events', 'Events', 'page', ['indexed', 'event'], 'Mark up each event with Event, one event to a page.'),
  f('recipes', 'Recipes', 'page', ['indexed', 'recipe'], 'Mark up each recipe with Recipe.', { sites: ['publisher', 'general'] }),
  f('top_stories', 'Top stories', 'page', ['indexed', 'article', 'largeImage'], 'Report the story while it is news, with article markup and a large image.', { sites: ['publisher'] }),
  f('knowledge_graph', 'Knowledge panel', 'none', [], 'Google builds this from what it knows of the subject. If it is about you, claim it.'),
  f('scholarly_articles', 'Scholarly articles', 'none', [], 'Academic papers.'),
  f('answer_box', 'Answer box', 'none', [], 'Google answers this itself.'),
  f('carousel', 'Carousel', 'none', [], 'Google picks these.'),
  f('found_on_web', 'Found on the web', 'none', [], 'Google picks these.'),
  f('related_searches', 'Related searches', 'none', [], 'Other searches to cover.', { common: true }),
  f('people_also_search', 'People also search for', 'none', [], 'Other searches to cover.', { common: true }),
  f('paid', 'Ads', 'none', [], 'Paid places.', { common: true }),
];
const BY_TYPE = new Map(SERP_FEATURES.map(x => [x.type, x]));
export const serpFeature = (type: string): SerpFeature | undefined => BY_TYPE.get(type);
export const featureName = (type: string): string => BY_TYPE.get(type)?.label ?? (type.charAt(0).toUpperCase() + type.slice(1)).replace(/_/g, ' ');

/**
 * Rich results Google has ended, from its own change log (developers.google.com/search/updates and the
 * posts of June and November 2025, read 22 Dec 2026). The markup does no harm; nothing can be won with
 * it. Left out because the same markup still earns something else: practice problems, course info,
 * learning videos and vehicle listings.
 */
export const ENDED_FEATURES: { label: string; types: string[]; ended: string }[] = [
  { label: 'FAQ', types: ['faqpage'], ended: 'May 2026' },
  { label: 'How-to', types: ['howto'], ended: 'September 2023' },
  { label: 'Fact check', types: ['claimreview'], ended: 'September 2025' },
  { label: 'Estimated salary', types: ['occupation'], ended: 'September 2025' },
  { label: 'Special announcement', types: ['specialannouncement'], ended: 'July 2025' },
];

// ── Who has a feature ──

/** One thing shown inside a feature: a video, a thread, an image, the answer to a question. */
export interface FeatureEntry { type: string; title: string; /** Null when the reply doesn't name the site. */ host: string | null; /** Who posted or sells it: a channel, a shop. */ by: string | null; url: string | null }

/** What each feature on the page shows. An entry can be unnamed, which is not the same as somebody else's. */
export function featureEntries(items: any[]): FeatureEntry[] {
  const out: FeatureEntry[] = [], clip = (s: string): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > 120 ? `${t.slice(0, 117)}...` : t; };
  const add = (type: string, x: any, title?: string): void => {
    const h = organicHost(x), source = typeof x?.source === 'string' ? x.source.trim() : '';
    const [place, by] = source.split(' · ').map((s: string) => s.trim());
    const google = !!h.host && /(^|\.)google\.[a-z.]+$/.test(h.host);
    const host = google ? null : h.host ?? (/^r\/\w+$/.test(place) ? 'reddit.com' : null) ?? referenceHost({ source: place }).host;
    out.push({ type, title: clip(String(title ?? x?.title ?? x?.alt ?? '')), host, by: (x?.seller ?? by ?? (/^r\//.test(place) || !host ? place : null)) || null, url: google ? null : h.url });
  };
  for (const it of items) {
    if (!it) continue;
    if (it.type === 'featured_snippet') add(it.type, it);
    else if (it.type === 'people_also_ask') {
      for (const q of it.items ?? []) for (const e of q?.expanded_element ?? []) {
        if (e?.references?.length) for (const r of e.references) add(it.type, r, q.title);
        else if (e?.type === 'people_also_ask_expanded_element') add(it.type, e, q.title);
        else out.push({ type: it.type, title: String(q?.title ?? ''), host: null, by: null, url: null });
      }
    } else if (it.type !== 'organic' && it.type !== 'ai_overview' && it.type !== 'paid' && it.type !== 'related_searches' && it.type !== 'people_also_search') {
      for (const x of it.items ?? []) if (x && typeof x === 'object') add(it.type, x);
    }
  }
  return out;
}
const plain = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Sites that carry other people's work: the site alone doesn't say whose it is. */
const PLATFORM = /(^|\.)(youtube|tiktok|instagram|facebook|reddit|x|twitter|linkedin|quora|pinterest)\.com$/;
/** Yours, someone else's, or null when it can't be told. Brands are the names your channels and shop go by. */
export function isOurs(e: Pick<FeatureEntry, 'host' | 'by'>, domain: string, brands: string[], also: string[] = []): boolean | null {
  if (e.host && hostMatchesDomain(e.host, domain)) return true;
  // A site of its own that isn't yours is somebody else's, whatever its name: delta.com is not delta.co.uk.
  if (e.host && !PLATFORM.test(e.host)) return false;
  const by = plain(e.by ?? ''), names = [...brands, ...also].map(plain).filter(Boolean);
  if (by && names.includes(by)) return true;
  // "Acme Tools Ltd" may be Acme Tools. Without your own names to compare with, another name settles nothing.
  if (!by || !brands.length || names.some(n => n.length > 3 && (by.includes(n) || n.includes(by)))) return null;
  return false;
}
/** An AI answer's source: Google often gives only its name ("Houtini"), which a site's own domain name also matches. */
export const isOurSource = (s: { host: string | null; name?: string | null }, domain: string, brands: string[] = []): boolean | null => isOurs({ host: s.host, by: s.name ?? null }, domain, brands, [domain.split('.')[0]]);
export const anyOurs = (l: (boolean | null)[]): boolean | null => (l.includes(true) ? true : !l.length || l.includes(null) ? null : false);

// ── What a page has ──

export interface PageFacts {
  page: string; indexable: boolean; noSnippet: boolean; largeImage: boolean; altImages: number; types: Set<string>;
  passages: Set<string>[];
}
/** Reads a `pages` row (json_ld, robots, x_robots_tag, body_chunks, ...) into the facts the needs test. */
export function pageFacts(r: { page: string; indexable: number | null; robots: string | null; xrt: string | null; images: number; noalt: number; json_ld: string | null; chunks: string | null }, words: (s: string) => Set<string>): PageFacts {
  const robots = `${r.robots ?? ''},${r.xrt ?? ''}`.toLowerCase().replace(/\s/g, '');
  let chunks: { heading?: string; text?: string }[] = [];
  try { chunks = JSON.parse(r.chunks ?? '[]'); } catch { /* unreadable: no passages */ }
  return {
    page: r.page, indexable: r.indexable === 1, noSnippet: /(^|,)(nosnippet|max-snippet:0)(,|$)/.test(robots), largeImage: robots.includes('max-image-preview:large'),
    altImages: Math.max(0, (r.images ?? 0) - (r.noalt ?? 0)), types: new Set(collectTypedNodes(r.json_ld).flatMap(typesOf)),
    passages: chunks.map(c => words(`${c.heading ?? ''} ${c.text ?? ''}`)),
  };
}
const ARTICLE = ['article', 'newsarticle', 'blogposting', 'reportagenewsarticle', 'techarticle'];
const LODGING = ['hotel', 'lodgingbusiness', 'bedandbreakfast', 'hostel', 'motel', 'resort', 'vacationrental', 'campground'];
const any = (p: PageFacts, t: Iterable<string>): boolean => [...t].some(x => p.types.has(x));
/** One passage holds every word of the search. A plain word test: it can't tell a good answer from a bad one. */
export const covers = (p: PageFacts, w: Set<string>): boolean => !w.size || p.passages.some(t => [...w].every(x => t.has(x)));
const NEEDS: Record<Need, { missing: string; test: (p: PageFacts, o: { position: number | null; words: Set<string> }) => boolean }> = {
  indexed: { missing: 'Google may not index the page', test: p => p.indexable },
  snippet: { missing: 'The page forbids snippets', test: p => !p.noSnippet },
  top10: { missing: 'Rank in the top 10 first', test: (_, o) => o.position != null && o.position <= 10 },
  passage: { missing: 'No single passage covers the whole search', test: (p, o) => covers(p, o.words) },
  product: { missing: 'No product markup', test: p => any(p, ['product', 'productgroup']) },
  video: { missing: 'No video on the page', test: p => any(p, ['videoobject']) },
  article: { missing: 'No article markup', test: p => any(p, ARTICLE) },
  largeImage: { missing: 'Large image previews are not allowed', test: p => p.largeImage },
  images: { missing: 'No image with alt text', test: p => p.altImages > 0 },
  recipe: { missing: 'No recipe markup', test: p => any(p, ['recipe']) },
  job: { missing: 'No job markup', test: p => any(p, ['jobposting']) },
  event: { missing: 'No event markup', test: p => [...p.types].some(t => t === 'event' || t.endsWith('event')) },
  local: { missing: 'No business details in the markup', test: p => any(p, LOCAL_BUSINESS_TYPES) },
  review: { missing: 'No review markup', test: p => any(p, ['review', 'aggregaterating']) },
  lodging: { missing: 'No accommodation markup', test: p => any(p, LODGING) },
};
/** What stands between a page and a feature. Empty = nothing we can see: Google still chooses. */
export const missingFor = (ft: SerpFeature, p: PageFacts, o: { position: number | null; words: Set<string> }): string[] => ft.needs.filter(n => !NEEDS[n].test(p, o)).map(n => NEEDS[n].missing);

// ── Result types in Search Console ──

/** Search Console's names for how a result looked, in plain words. */
const APPEARANCE: Record<string, string> = {
  PRODUCT_SNIPPETS: 'Product details', MERCHANT_LISTINGS: 'Shopping listing', REVIEW_SNIPPET: 'Review stars', VIDEO: 'Video', TRANSLATED_RESULT: 'Translated result',
  RECIPE_FEATURE: 'Recipe gallery', RECIPE_RICH_SNIPPET: 'Recipe details', JOB_LISTING: 'Job listing', JOB_DETAILS: 'Job details', EVENT: 'Event', WEBLITE: 'Weblight page',
  AMP_BLUE_LINK: 'AMP page', AMP_TOP_STORIES: 'AMP in Top stories', AMP_IMAGE_RESULT: 'AMP image', TPF_FAQ: 'FAQ (ended)', TPF_HOWTO: 'How-to (ended)', TPF_QA: 'Q&A', FORUMS: 'Discussions and forums', ORGANIC_SHOPPING: 'Shopping listing', SUBSCRIBED_CONTENT: 'Subscribed content', EDU_Q_AND_A: 'Education Q&A', MATH_SOLVERS: 'Maths solver',
};
export const appearanceName = (t: string): string => APPEARANCE[t] ?? (t.charAt(0) + t.slice(1).toLowerCase()).replace(/_/g, ' ');
