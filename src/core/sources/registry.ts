/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * The free data sources the console reads, in one list: who runs each one, how fast we may ask,
 * how long an answer keeps, what the licence asks of us, and whether it needs the user's own key.
 * A new free API is added here first; SourceClient then gives it the queue, the cache, the shared
 * User-Agent and the back-off, and the Settings page lists it without further work.
 */
export interface SourceDef {
  id: string;
  name: string;
  /** What the console uses it for, in one line, as shown in Settings. */
  use: string;
  /** Requests are spaced per host, so two sources on one host share its allowance. */
  host: string;
  /** Other hosts of the same service, which share the first one's allowance. */
  also?: RegExp;
  auth: 'none' | 'key';
  /** The setting that holds the key, when auth is 'key'. */
  keyEnv?: 'CRUX_API_KEY';
  /** Shortest time between two requests to the host: slower than its published limit, with room to spare. */
  minGapMs: number;
  /** How long a stored answer is used before asking again. */
  cacheDays: number;
  licence: string;
  /** The credit line to show beside the data. Null where the licence asks for none. */
  attribution: string | null;
  /** The official page these facts come from. */
  docsUrl: string;
  /** True when its own client keeps the results in the property databases. */
  ownStore?: boolean;
  /** A caution the user should know, or null. */
  note: string | null;
}

export const SOURCES = [
  {
    id: 'wikidata', name: 'Wikidata', use: 'Recognises the people, products and places your pages are about',
    host: 'www.wikidata.org', auth: 'none', minGapMs: 500, cacheDays: 45, // limit 200 a minute (mediawiki.org, Wikimedia APIs/Rate limits); this is 120
    licence: 'CC0 (public domain)', attribution: null,
    docsUrl: 'https://www.wikidata.org/wiki/Wikidata:Data_access', note: null,
  },
  {
    id: 'google-news', name: 'Google News feed', use: 'Recent articles for a topic you look up',
    host: 'news.google.com', auth: 'none', minGapMs: 5000, cacheDays: 1 / 24, // no published limit, so slow on purpose
    licence: 'Google terms of service', attribution: 'News results from Google News',
    docsUrl: 'https://policies.google.com/terms',
    note: 'Asked only when you search. Google may limit commercial use of this feed.',
  },
  {
    id: 'crux', name: 'Chrome UX Report', use: 'Real-visitor loading speed and stability (Core Web Vitals)',
    host: 'chromeuxreport.googleapis.com', auth: 'key', keyEnv: 'CRUX_API_KEY', minGapMs: 500, cacheDays: 7, // limit 150 a minute, shared with its history API; this is 120
    licence: 'Google APIs terms of service', attribution: 'Chrome UX Report',
    docsUrl: 'https://developer.chrome.com/docs/crux/api', ownStore: true, note: 'The key is free, from Google Cloud.',
  },
  {
    id: 'itunes', name: 'Apple Podcasts directory', use: 'Finds podcasts about a topic',
    host: 'itunes.apple.com', auth: 'none', minGapMs: 3500, cacheDays: 7, // limit about 20 a minute (Apple, iTunes Search API); this is 17
    licence: 'Apple search API terms', attribution: 'Found on Apple Podcasts',
    docsUrl: 'https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/index.html',
    note: 'Artwork and previews are not shown: Apple allows them only for promoting its store.',
  },
  {
    id: 'wikipedia', name: 'Wikipedia', use: 'Finds the article for a topic, and its sections',
    host: 'en.wikipedia.org', also: /^[a-z-]{2,12}\.wikipedia\.org$/, auth: 'none', minGapMs: 500, cacheDays: 30, // limit 200 a minute with an honest User-Agent; this is 120
    licence: 'CC BY-SA 4.0', attribution: 'From Wikipedia, CC BY-SA 4.0',
    docsUrl: 'https://www.mediawiki.org/wiki/API:Etiquette', note: 'Titles, headings and links are kept, never passages of text.',
  },
  {
    id: 'wikipedia-clickstream', name: 'Wikipedia reader paths', use: 'Shows which articles people read one after another',
    host: 'dumps.wikimedia.org', auth: 'none', minGapMs: 5000, cacheDays: 31,
    licence: 'CC0 (public domain)', attribution: null, docsUrl: 'https://meta.wikimedia.org/wiki/Research:Wikipedia_clickstream',
    ownStore: true, note: 'One file a month of up to 450 MB, downloaded only when you ask for it. The newest is kept on this computer.',
  },
  {
    id: 'gdelt', name: 'GDELT world news', use: 'Finds recent news stories about a topic or a name',
    host: 'api.gdeltproject.org', auth: 'none', minGapMs: 7000, cacheDays: 1 / 12, // it asks for one request every 5 seconds
    licence: 'Free for any use, with a credit', attribution: 'World news from the GDELT Project (gdeltproject.org)',
    docsUrl: 'https://www.gdeltproject.org/about.html', note: 'Headlines and links only. It is slow at busy times.',
  },
  {
    id: 'nager', name: 'Nager.Date', use: 'Public holidays by country, for the story calendar',
    host: 'date.nager.at', auth: 'none', minGapMs: 1000, cacheDays: 30,
    licence: 'MIT', attribution: 'Public holidays from Nager.Date', docsUrl: 'https://date.nager.at/Api', note: null,
  },
  {
    id: 'ons', name: 'Office for National Statistics', use: 'Dates of coming UK statistics releases, for the story calendar',
    host: 'www.ons.gov.uk', auth: 'none', minGapMs: 2000, cacheDays: 1,
    licence: 'Open Government Licence v3.0', attribution: 'Contains public sector information licensed under the Open Government Licence v3.0',
    docsUrl: 'https://www.ons.gov.uk/help/termsandconditions', note: null,
  },
  {
    id: 'pageviews', name: 'Wikipedia article views', use: 'Shows when interest in a subject rises each year',
    host: 'wikimedia.org', auth: 'none', minGapMs: 1000, cacheDays: 30,
    licence: 'CC0 (public domain)', attribution: null, docsUrl: 'https://doc.wikimedia.org/generated-data-platform/aqs/analytics-api/', note: null,
  },
  {
    id: 'wayback', name: 'Internet Archive', use: 'Lists the pages your site used to have, to find any that were lost',
    host: 'web.archive.org', auth: 'none', minGapMs: 10000, cacheDays: 7, // no published limit, so slow on purpose
    licence: 'Internet Archive terms of use', attribution: 'Old addresses from the Internet Archive',
    docsUrl: 'https://archive.org/developers/wayback-cdx-server.html', note: 'Addresses and dates only, for your own sites. It can be slow.',
  },
  {
    id: 'google-status', name: 'Google Search Status Dashboard', use: 'Dates of announced Google updates, to set beside your clicks',
    host: 'status.search.google.com', auth: 'none', minGapMs: 5000, cacheDays: 0.5, // no published limit, so slow on purpose
    licence: 'Google terms of service', attribution: 'Google Search Status Dashboard',
    docsUrl: 'https://status.search.google.com/summary', note: null,
  },
] as const satisfies readonly SourceDef[];

export type SourceId = typeof SOURCES[number]['id'];

export function sourceDef(id: SourceId): SourceDef {
  return SOURCES.find(s => s.id === id)!;
}
