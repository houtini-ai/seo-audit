/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';

// The stored half of the site profile, with no other imports: brand detection and the audit read it, and
// siteProfile.ts (which reads those) edits it.
export const SITE_TYPES = ['general', 'ecommerce', 'jobs', 'travel', 'local', 'publisher'] as const;
export type SiteType = typeof SITE_TYPES[number];
export const SITE_TYPE_LABEL: Record<SiteType, string> = {
  general: 'General', ecommerce: 'Online shop', jobs: 'Jobs and recruitment', travel: 'Travel', local: 'Local business', publisher: 'News or publisher',
};


export const jsonList = (raw: string | null | undefined): string[] => { try { const v = JSON.parse(raw ?? '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
export type ProfileRow = { site_type: string | null; brand_names: string | null; competitors: string | null; markets: string | null; topics: string | null; updated_at: string | null };

const hasTable = (db: Database.Database): boolean => !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'site_profile'`).get();
export const readProfileRow = (db: Database.Database, siteUrl: string): ProfileRow | undefined =>
  (hasTable(db) ? db.prepare('SELECT * FROM site_profile WHERE site_url = ?').get(siteUrl) as ProfileRow | undefined : undefined);

/** The names people know the site by, beyond its domain. For brand detection; opens nothing. */
export const brandNamesFor = (db: Database.Database, siteUrl: string): string[] => jsonList(readProfileRow(db, siteUrl)?.brand_names);

/** The type the user chose, or null. A suggestion never switches a check off. */
export const chosenSiteType = (db: Database.Database, siteUrl: string): SiteType | null => {
  const t = readProfileRow(db, siteUrl)?.site_type;
  return SITE_TYPES.find(x => x === t) ?? null;
};

/** Letters and digits only, lower case; null under 3 characters. */
export function brandTokenOf(name: string): string | null {
  const t = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');
  return t.length >= 3 ? t : null;
}
