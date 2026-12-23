/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { extractPage, type ExtractedPage } from '../extract.js';
import { NotRead } from '../politeReader.js';
import { robotsUnreachable, rulesFromText, type RobotsRules } from '../robots.js';
import { hostFormForProperty, urlKey } from '../url-key.js';
import { short, type RunCtx } from './base.js';

/**
 * A page of the user's own site as it is now. The crawl may be weeks old, so a fault it shows is only claimed
 * against live data (a feed, a source, a file from Google) once the page has been read again.
 */
export interface LivePage { status: number; url: string; /** Why Google may not use it; null = no reason found. */ why: string | null; page: ExtractedPage | null }
export const MOST_REREAD = 200;
/** One run's time for reading pages again. A shop that keeps asking us to slow down uses all of it. */
export const REREAD_MS = 300_000;
/** The pages that answered. `slowed`: some are missing because the site asked us to slow down. */
export class Reread extends Map<string, LivePage> { slowed = false; }
const hex = (k: string): string => k.replace(/%[0-9a-f]{2}/gi, x => x.toUpperCase());

/** Reads each page once, one a second: shops limit faster readers, and waiting that out takes longer. A page that refused, failed or was past the limit is missing from the answer: not known, never fine. */
export async function reread(ctx: Pick<RunCtx, 'visitOwn' | 'say'>, siteUrl: string, urls: string[], until = Date.now() + REREAD_MS, now: () => number = Date.now): Promise<Reread> {
  const out = new Reread(), list = [...new Set(urls)].slice(0, MOST_REREAD), hostForm = hostFormForProperty(siteUrl) ?? 'asis', rules = new Map<string, RobotsRules | null>();
  let asked = false; const how = { until, onSlow: () => { asked = true; ctx.say('Your site asked us to slow down, so we are waiting'); } };
  /** Google's own rules: that this console may read a page says nothing about Googlebot. */
  const google = async (origin: string): Promise<RobotsRules | null> => {
    if (rules.has(origin)) return rules.get(origin)!;
    let r: RobotsRules | null = null;
    try { r = rulesFromText((await ctx.visitOwn(`${origin}/robots.txt`, how)).text, 'Googlebot'); } catch (e) { if (e instanceof NotRead && e.status && !robotsUnreachable(e.status)) r = rulesFromText('', 'Googlebot'); }
    rules.set(origin, r); return r;
  };
  for (const [i, url] of list.entries()) {
    if (now() > until) { out.slowed ||= asked; break; }
    if (i % 10 === 0) ctx.say(`Reading your pages again: ${short(i)} of ${short(list.length)}`);
    try {
      const r = await ctx.visitOwn(url, how), at = new URL(r.url), page = /html/i.test(r.type) || !r.type ? extractPage(r.text, r.url, at.hostname, { hostForm }, r.robotsTag) : null, canonical = page?.canonicalKey ?? null, home = at.pathname === '/' && new URL(url).pathname !== '/';
      const g = await google(at.origin), why = home ? 'Goes to your home page' : page?.noindex ? 'Marked noindex' : g && !g.isAllowed(at.pathname + at.search) ? 'Blocked by robots.txt' : canonical && hex(canonical) !== hex(urlKey(r.url, { hostForm })) ? `Points Google to ${canonical}` : null;
      out.set(url, { status: 200, url: r.url, why, page });
    } catch (e) {
      if (e instanceof NotRead && e.status === 429) out.slowed = true;
      // 401, 403 and 429 are about this reader, not the page.
      if (e instanceof NotRead && e.reason === 'http' && e.status && ![401, 403, 429].includes(e.status)) out.set(url, { status: e.status, url, why: `Answers ${e.status}`, page: null });
    }
  }
  return out;
}
