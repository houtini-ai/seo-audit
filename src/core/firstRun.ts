/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { promptTarget } from './prompts.js';
export { NO_DATA, noDataYet } from './firstRunText.js';
import { listLocalProperties } from './properties.js';

/**
 * The first few minutes: from "the key works" to a first audit. A new user has sites in Search Console and nothing
 * here, so every answer at that point says what to do next instead of showing an empty table or an error.
 */
export interface Listed { siteUrl: string; permissionLevel?: string }
/** Sites the key can read. Search Console also lists ones nobody has verified: those answer nothing. */
export const readable = (l: Listed[]): string[] => l.filter(p => p.permissionLevel !== 'siteUnverifiedUser').map(p => p.siteUrl);

/** Sites Search Console lists and this console holds nothing for. */
export function notAudited(dataDir: string, sites: string[]): string[] {
  const held = new Set(listLocalProperties(dataDir).filter(p => p.gsc).map(p => p.siteUrl));
  return sites.filter(s => !held.has(s));
}

/** What Claude is told after it lists the sites: offer the next step, don't just read out the list. */
export function afterListing(sites: string[], fresh: string[]): string {
  if (!sites.length) return '';
  const name = (l: string[]): string => l.slice(0, 10).map(promptTarget).join(', ') + (l.length > 10 ? ` and ${l.length - 10} more` : '');
  const audit = 'It is free, takes a few minutes, and a dashboard opens with the results: refresh_property with the site they choose.';
  if (fresh.length === sites.length) return `NEXT: nothing has been audited here yet. ${sites.length === 1 ? `Offer the user a first audit of ${name(sites)}.` : 'Ask the user which site to audit first.'} ${audit}`;
  return `NEXT: offer the user the dashboard (open_dashboard) for the sites with data${fresh.length ? `, or a first audit of one with none yet: ${name(fresh)}. ${audit}` : ', or a new audit (refresh_property).'}`;
}
