/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { isIPv4 } from 'node:net';
import { fetch as ufetch, type Agent } from 'undici';
import { ownSiteAgent, publicOnlyAgent } from './netGuard.js';
import { SOURCE_USER_AGENT } from './sources/SourceClient.js';

/** Reads that are neither the crawl nor a visit to someone else's site. */
let own: Agent | null = null, away: Agent | null = null;
/** A site the user typed as theirs. It may be on this computer or their network, with a certificate of its own making. */
export async function fetchOwn(url: string): ReturnType<typeof ufetch> {
  const u = new URL(url), here = /^(localhost|\[::1\])$|\.(local|test|internal|localhost)$/i.test(u.hostname) || (isIPv4(u.hostname) && /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname));
  return ufetch(url, { redirect: 'manual', headers: { 'user-agent': SOURCE_USER_AGENT, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }, signal: AbortSignal.timeout(20_000), dispatcher: here ? (own ??= ownSiteAgent({ connections: 4 }, { rejectUnauthorized: false })) : (away ??= ownSiteAgent({ connections: 4 })) });
}
/** A crawler owner's published address list: small, public, asked for once a reading. */
export async function botList(url: string): Promise<unknown> {
  const r = await ufetch(url, { headers: { 'user-agent': SOURCE_USER_AGENT, accept: 'application/json' }, dispatcher: publicOnlyAgent({ connections: 2 }), signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`It answered ${r.status}.`);
  return r.json();
}
