/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Fetch a page of the property, checking every redirect hop. The property's own host is reached as the user
// asked for it, wherever it is; any other host a redirect names only at a public address.
import { fetch as ufetch, type Agent } from 'undici';
import { isInternalHost } from './extract.js';
import { ownSiteAgent, publicOnlyAgent } from './netGuard.js';

// undici's own fetch, never Node's: an agent from one release does not work with the fetch of another, and every
// request through it fails.
export type HopFetch = (url: string | URL, init: { headers?: Record<string, string>; signal?: AbortSignal; dispatcher: Agent }) => Promise<Response>;
let standIn: HopFetch | null = null;
/** Test seam only: a local server stands in for a named site. */
export function setHopFetchForTests(f: HopFetch | null): void { standIn = f; }
export const hopFetch: HopFetch = (url, init) => (standIn ? standIn(url, init) : ufetch(url, { ...init, redirect: 'manual' }) as unknown as Promise<Response>);

// A connection is closed after each answer (pipelining 0). Reads come far apart, and one kept open can have been
// closed at the other end by then: a robots.txt that fails for that reason would stop a crawl.
let own: Agent | null = null, other: Agent | null = null;
/** The connection a request to `host` must use, when the property is `ownHost`. */
export const agentFor = (host: string, ownHost: string): Agent =>
  (isInternalHost(host, ownHost) ? (own ??= ownSiteAgent({ connections: 8, pipelining: 0 })) : (other ??= publicOnlyAgent({ connections: 4, pipelining: 0 })));

export interface GuardedInit { ownHost: string; headers?: Record<string, string>; signal?: AbortSignal; maxHops?: number }
/** GET with redirects followed one at a time. `url` is where it ended. */
export async function guardedFetch(url: string, o: GuardedInit): Promise<{ res: Response; url: string }> {
  let current = new URL(url);
  for (let hop = 0; ; hop++) {
    if (current.protocol !== 'http:' && current.protocol !== 'https:') throw new Error(`refused: ${current.protocol} is not a web address`);
    const res = await hopFetch(current, { headers: o.headers, signal: o.signal, dispatcher: agentFor(current.hostname, o.ownHost) });
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!loc) return { res, url: current.href };
    try { await res.body?.cancel(); } catch { /* no body */ }
    if (hop >= (o.maxHops ?? 10)) throw new Error('too many redirects');
    current = new URL(loc, current);
  }
}
