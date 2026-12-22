/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { AuditDatabase } from './AuditDatabase.js';
import { dbPathFor } from './paths.js';
import { DEFAULT_LOCATION_CODE, LOCATION_LABEL, locationFromTld, resolveLocation } from './PortfolioStore.js';
import { normaliseDomain, isValidDomain, targetForProperty } from './portfolioTarget.js';
import { parseJsonLdNodes } from '../audit/templates.js';
import { schemaTypePresence, typesOf, LOCAL_BUSINESS_TYPES } from '../audit/schemaTypes.js';
import { PRODUCT_PATH } from '../audit/checks-redirects.js';
import { SITE_TYPES, brandTokenOf, chosenSiteType, jsonList, readProfileRow, type SiteType } from './siteProfileStore.js';

/**
 * What a site is and who it is for: its type, brand names, competitors, countries and topics. The
 * user sets it once and every feature reads it. The type is suggested from the crawled pages' own
 * markup until the user chooses; a suggestion is always shown as one, with the pages it came from.
 */
export interface TypeSuggestion { type: SiteType; reason: string; pagesRead: number }
export interface SiteProfile {
  siteUrl: string;
  /** The user's choice, or null while only a suggestion exists. */
  siteType: SiteType | null;
  brandNames: string[];
  competitors: string[];
  /** DataForSEO location codes; the first is the default for lookups. */
  markets: number[];
  topics: string[];
  updatedAt: string | null;
}
export interface SiteProfileInput { siteType?: string | null; brandNames?: string[]; competitors?: string[]; markets?: (string | number)[]; topics?: string[] }

const MAX = { brandNames: 20, competitors: 20, markets: 10, topics: 30 };
/** Below this share of the pages read, a page type says nothing about the site. */
const MIN_SHARE = 0.1;
/** Many blog themes mark every post as news, so a publisher needs a larger share. */
const MIN_NEWS_SHARE = 0.3;
const MIN_PAGES = 3;
const MAX_READ = 2000;

export function getSiteProfile(adb: AuditDatabase, siteUrl: string): SiteProfile {
  const r = readProfileRow(adb.db, siteUrl);
  const saved = adb.getDfsLocation(siteUrl);
  // The default country is the property's saved lookup location, so the profile and paid lookups can't disagree.
  const main = saved != null && saved !== '' ? resolveLocation(saved).code : locationFromTld(targetForProperty(siteUrl)) ?? DEFAULT_LOCATION_CODE;
  return {
    siteUrl, siteType: chosenSiteType(adb.db, siteUrl), brandNames: jsonList(r?.brand_names), competitors: jsonList(r?.competitors),
    markets: [main, ...jsonList(r?.markets).map(Number).filter(c => Number.isInteger(c) && c !== main)],
    topics: jsonList(r?.topics), updatedAt: r?.updated_at ?? null,
  };
}

const clean = (values: unknown, max: number, what: string): string[] => {
  if (!Array.isArray(values)) throw new Error(`${what} must be a list`);
  const seen = new Set<string>(), out: string[] = [];
  for (const v of values) {
    const s = String(v).replace(/\s+/g, ' ').trim().slice(0, 100);
    if (s && !seen.has(s.toLowerCase())) { seen.add(s.toLowerCase()); out.push(s); }
  }
  if (out.length > max) throw new Error(`Up to ${max} ${what}, please.`);
  return out;
};

/** Save the fields given; the others keep their value. Refuses what it can't use, naming it. */
export function saveSiteProfile(adb: AuditDatabase, siteUrl: string, input: SiteProfileInput): SiteProfile {
  const now = getSiteProfile(adb, siteUrl);
  const next = { ...now };
  if (input.siteType !== undefined) {
    const t = input.siteType === null || input.siteType === '' ? null : SITE_TYPES.find(x => x === input.siteType);
    if (t === undefined) throw new Error(`"${input.siteType}" is not a site type.`);
    next.siteType = t;
  }
  if (input.brandNames !== undefined) {
    next.brandNames = clean(input.brandNames, MAX.brandNames, 'brand names');
    const short = next.brandNames.find(n => brandTokenOf(n) === null);
    if (short) throw new Error(`"${short}" is too short to find in searches: use at least 3 letters or digits.`);
  }
  if (input.competitors !== undefined) {
    const own = targetForProperty(siteUrl);
    next.competitors = [...new Set(clean(input.competitors, MAX.competitors, 'competitors').map(normaliseDomain))].filter(d => d !== own);
    const bad = next.competitors.find(d => !isValidDomain(d));
    if (bad) throw new Error(`"${bad}" is not a domain, such as example.com.`);
  }
  if (input.topics !== undefined) next.topics = clean(input.topics, MAX.topics, 'topics');
  if (input.markets !== undefined) {
    if (!Array.isArray(input.markets) || !input.markets.length) throw new Error('Choose at least one country.');
    const codes = input.markets.map(m => { const l = resolveLocation(m); if (l.note || !LOCATION_LABEL[l.code]) throw new Error(`"${m}" is not a country the console knows.`); return l.code; });
    next.markets = [...new Set(codes)].slice(0, MAX.markets);
  }
  adb.db.transaction(() => {
    adb.db.prepare(`INSERT INTO site_profile (site_url, site_type, brand_names, competitors, markets, topics, updated_at) VALUES (?,?,?,?,?,?,datetime('now'))
      ON CONFLICT(site_url) DO UPDATE SET site_type=excluded.site_type, brand_names=excluded.brand_names, competitors=excluded.competitors, markets=excluded.markets, topics=excluded.topics, updated_at=excluded.updated_at`)
      .run(siteUrl, next.siteType, JSON.stringify(next.brandNames), JSON.stringify(next.competitors), JSON.stringify(next.markets), JSON.stringify(next.topics));
    if (input.markets !== undefined && next.markets[0] !== now.markets[0]) adb.setDfsLocation(siteUrl, next.markets[0]);
  })();
  return getSiteProfile(adb, siteUrl);
}

const JOBS = new Set(['jobposting']);
const TRAVEL = new Set(['hotel', 'lodgingbusiness', 'resort', 'hostel', 'bedandbreakfast', 'vacationrental', 'campground', 'trip', 'touristtrip', 'flight', 'touristattraction', 'touristdestination', 'boattrip', 'bustrip', 'traintrip']);
const NEWS = new Set(['newsarticle', 'reportagenewsarticle', 'analysisnewsarticle', 'opinionnewsarticle', 'liveblogposting']);

/**
 * The type the crawled pages point to. A page counts once for each kind it shows: a product for sale
 * (a shop address, or Product markup with an offer), a job, a trip or place to stay, a news article.
 * Null with no crawl: nothing was read, which is not the same as "general".
 */
export function suggestSiteType(db: Database.Database): TypeSuggestion | null {
  const total = (db.prepare(`SELECT COUNT(*) c FROM pages WHERE indexable = 1`).get() as { c: number }).c;
  if (!total) return null;
  const step = Math.max(1, Math.ceil(total / MAX_READ));
  const rows = db.prepare(`SELECT url, json_ld FROM (SELECT url, json_ld, ROW_NUMBER() OVER (ORDER BY url_key) n FROM pages WHERE indexable = 1) WHERE (n - 1) % ? = 0`).all(step) as { url: string; json_ld: string | null }[];
  const n = { ecommerce: 0, jobs: 0, travel: 0, publisher: 0 };
  for (const r of rows) {
    const nodes = parseJsonLdNodes(r.json_ld);
    const types = nodes.flatMap(typesOf);
    const forSale = nodes.some(x => typesOf(x).some(t => t === 'product' || t === 'productgroup') && (x.offers || x.hasVariant));
    if (PRODUCT_PATH.test(r.url) || forSale) n.ecommerce++;
    if (types.some(t => JOBS.has(t))) n.jobs++;
    if (types.some(t => TRAVEL.has(t))) n.travel++;
    if (types.some(t => NEWS.has(t))) n.publisher++;
  }
  const what = { ecommerce: 'products for sale', jobs: 'job adverts', travel: 'trips or places to stay', publisher: 'news articles' } as const;
  const best = (Object.entries(n) as [keyof typeof n, number][])
    .filter(([t, c]) => c >= MIN_PAGES && c / rows.length >= (t === 'publisher' ? MIN_NEWS_SHARE : MIN_SHARE))
    .sort((a, b) => b[1] - a[1])[0];
  if (best) return { type: best[0], reason: `${best[1].toLocaleString('en-GB')} of ${rows.length.toLocaleString('en-GB')} pages read are ${what[best[0]]}`, pagesRead: rows.length };
  const shortest = db.prepare(`SELECT url, json_ld FROM pages WHERE indexable = 1 ORDER BY LENGTH(url_key) LIMIT 5`).all() as { url: string; json_ld: string | null }[];
  const home = shortest.find(p => { try { return new URL(p.url).pathname === '/'; } catch { return false; } });
  if (home && schemaTypePresence(home.json_ld, LOCAL_BUSINESS_TYPES) === 'present') return { type: 'local', reason: 'The home page says it is a local business', pagesRead: rows.length };
  return { type: 'general', reason: `No type stands out in the ${rows.length.toLocaleString('en-GB')} pages read`, pagesRead: rows.length };
}

/** The profile, the suggestion and the choices, for the page that edits it. Null when the property has no database. */
export function siteProfileView(dataDir: string, siteUrl: string): { profile: SiteProfile; suggestion: TypeSuggestion | null } | null {
  const file = dbPathFor(dataDir, siteUrl);
  if (!existsSync(file)) return null;
  const adb = new AuditDatabase(file);
  try { return { profile: getSiteProfile(adb, siteUrl), suggestion: suggestSiteType(adb.db) }; } finally { adb.close(); }
}
