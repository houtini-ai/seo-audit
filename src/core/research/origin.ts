/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/** Where every Research view's figures come from: shared by the page and the downloads. */
export const DFS = 'DataForSEO', GOOGLE = 'Google results pages, read by DataForSEO', GSC = 'Search Console', CRAWL = 'Your crawl';
export const EST = 'Estimated', SAMPLED = 'Sampled: one look, on the day it was read', MEASURED = 'Measured';
/** Where each view's figures come from, and what kind of figure they are. Every view needs a line here: a probe checks. */
export const ORIGIN: Record<string, { source: string; basis: string }> = {
  keyword: { source: `${DFS}; ${GOOGLE}`, basis: `Volume, difficulty and cost per click estimated; the results page sampled` },
  ideas: { source: DFS, basis: `${EST}. Your own positions are measured` }, questions: { source: `${DFS}; ${GOOGLE}`, basis: 'Volume estimated; questions sampled' },
  serp: { source: GOOGLE, basis: SAMPLED }, gap: { source: DFS, basis: 'Volume and difficulty estimated; positions sampled' },
  features: { source: `${DFS}; ${GSC}; ${CRAWL}`, basis: 'Volume estimated; features sampled; clicks measured' },
  domain: { source: DFS, basis: 'Volume and visits estimated; positions sampled' }, competitors: { source: DFS, basis: EST }, pages: { source: DFS, basis: 'Visits estimated; positions sampled' },
  topics: { source: `${GSC}; ${CRAWL}`, basis: MEASURED },
  audience: { source: `${GOOGLE}; Apple Podcasts; Wikipedia`, basis: 'Sampled: what these searches showed, not the size of an audience' },
  audiences: { source: 'Two or three saved Audience results', basis: 'Sampled' },
  stories: { source: 'News feeds; Google News', basis: 'Sampled: what the feeds held when read' }, cited: { source: 'Articles on the publications named', basis: 'Sampled: the articles read' },
  beatable: { source: 'Pages the publications cite', basis: 'Sampled: what each page said when read' }, pitchable: { source: `${CRAWL}; your pages`, basis: 'Read from the page' },
  calendar: { source: 'Published calendars of dates', basis: 'As published' }, 'rival-coverage': { source: `${DFS} backlinks; Google News`, basis: 'Sampled: links and stories found so far' },
  'link-changes': { source: `${DFS} backlinks; the linking pages`, basis: 'Sampled: links its crawler has found' }, 'linked-pages': { source: `${DFS} backlinks`, basis: 'Sampled: links its crawler has found' },
  mentions: { source: `${GOOGLE}; the pages themselves`, basis: SAMPLED }, 'google-links': { source: 'The links file you downloaded from Search Console', basis: 'Sampled by Google' },
  sections: { source: `${GSC}; ${CRAWL}`, basis: MEASURED }, 'server-log': { source: 'The server log you gave', basis: MEASURED }, staging: { source: 'Both copies of the site', basis: 'Read from the pages' }, 'pull-data': { source: 'Your pages', basis: 'Read from the pages' },
  'change-test': { source: GSC, basis: `${MEASURED}; the likely range is worked out` }, timeline: { source: `${GSC}; Google's status page; your crawls`, basis: MEASURED },
  'index-watch': { source: 'Search Console URL Inspection', basis: MEASURED }, forecast: { source: GSC, basis: 'Forecast from measured weeks' },
  visits: { source: 'Google Analytics', basis: MEASURED }, speed: { source: 'PageSpeed Insights; Chrome visitors', basis: 'Lab figures sampled; visitor figures measured' }, bing: { source: 'The files you downloaded from Bing Webmaster Tools', basis: MEASURED },
  'tell-bing': { source: CRAWL, basis: MEASURED }, 'site-plan': { source: `${GSC}; ${CRAWL}`, basis: `${MEASURED}; what to do is a suggestion` }, links: { source: CRAWL, basis: 'Suggestions, with the sentence each rests on' },
  'topic-cover': { source: `Wikidata; ${DFS}; ${GSC}; ${CRAWL}`, basis: 'Volume estimated; your impressions measured' }, 'wiki-clicks': { source: `Wikipedia reader clicks; ${GSC}`, basis: 'Visits measured; clicks to gain estimated' }, seasons: { source: 'Wikipedia page views', basis: 'Measured views, used as a guide to searches' },
  'lost-pages': { source: `${GSC}; backlinks; the Internet Archive; ${CRAWL}`, basis: MEASURED }, 'filter-pages': { source: `${CRAWL}; ${GSC}; ${DFS}`, basis: 'Volume estimated; the rest measured' }, 'brand-check': { source: 'Wikidata; your pages', basis: 'As published' },
  merchant: { source: 'Google Merchant Center', basis: 'Measured by Google' }, jobs: { source: `${CRAWL}; ${GSC}`, basis: MEASURED }, traffic: { source: GSC, basis: MEASURED }, authors: { source: `${CRAWL}; ${GSC}`, basis: MEASURED },
  airules: { source: 'Your robots.txt', basis: 'As published' }, next: { source: 'Everything held for this site', basis: 'Clicks and hours estimated; the evidence is in the table' },
  facts: { source: 'Your pages; the sources named in each row', basis: 'A model\'s reading, with the sentence it rests on' }, aipages: { source: `${GSC}; the AI prompt answers held here`, basis: 'Clicks measured; AI answers sampled' },
  followups: { source: `${DFS} (ChatGPT)`, basis: SAMPLED }, aigaps: { source: GOOGLE, basis: SAMPLED },
};
export const LIST_SAYS = { source: `${DFS}; ${GSC}`, basis: 'Volume and difficulty estimated; your positions measured' };
