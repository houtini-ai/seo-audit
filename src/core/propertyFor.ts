/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * The property a plain domain means: one held here, else one Search Console lists, else the domain as
 * typed. The whole domain (sc-domain:) comes before a single address, as it covers more.
 */
export async function propertyFor(asked: string, held: { siteUrl: string; gsc?: boolean }[], listed: () => Promise<string[]>): Promise<string> {
  const s = asked.trim(); if (/^(sc-domain:|https?:)/i.test(s)) return s;
  const host = s.toLowerCase().replace(/^www\./, ''), hostOf = (p: string): string => p.replace(/^sc-domain:|^https?:\/\//, '').replace(/\/$/, '').replace(/^www\./, '').toLowerCase();
  const best = (l: string[]): string | undefined => l.filter(p => hostOf(p) === host && p.toLowerCase() !== s.toLowerCase()).sort((a, b) => Number(b.startsWith('sc-domain:')) - Number(a.startsWith('sc-domain:')) || Number(b.startsWith('https:')) - Number(a.startsWith('https:')))[0];
  const mine = best(held.filter(p => p.gsc).map(p => p.siteUrl)); if (mine) return mine;
  try { const theirs = best(await listed()); if (theirs) return theirs; } catch { /* Search Console can't be asked: go by what is here */ }
  return best(held.map(p => p.siteUrl)) ?? s;
}
