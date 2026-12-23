/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { Agent, fetch as ufetch } from 'undici';
import { MAX_HTML_BYTES, MAX_ROBOTS_BYTES, readCapped } from './cappedBody.js';
import { decodeHtmlBody } from './extract.js';
import { publicOnlyAgent } from './netGuard.js';
import { isRateLimited, parseRetryAfter, rateLimitWaitMs, RETRY_AFTER_CAP_MS, retrySpacingMs } from './rateLimit.js';
import { DEFAULT_ROBOTS_TOKEN, robotsUnreachable, rulesFromText, type RobotsRules } from './robots.js';
import { SOURCE_USER_AGENT } from './sources/SourceClient.js';

/**
 * Reads pages on other people's sites the way a guest should: under our own name, only where
 * robots.txt allows it, one request a second to a site, and no more after three failures there.
 * Public addresses only, at every redirect.
 *
 * "Slow down" (429, or 503 with Retry-After) is a request, not a fault: wait as long as the site says, ask less
 * often from then on, and try once more. Someone else's site that says it twice is left alone.
 */
export interface PageRead { url: string; status: number; text: string; type: string; /** The X-Robots-Tag header. */ robotsTag?: string | null }
export interface ReadOptions { maxBytes?: number; /** Never wait past this moment (ms). */ until?: number; /** The site asked us to slow down. */ onSlow?: () => void }
export type ReadPublic = (url: string, o?: ReadOptions) => Promise<PageRead>;
export class NotRead extends Error { constructor(message: string, readonly reason: 'robots' | 'stopped' | 'slow' | 'http' | 'network', readonly status?: number) { super(message); this.name = 'NotRead'; } }

const GAP_MS = 1000, STOP_AFTER = 3, MAX_HOPS = 4, TIMEOUT_MS = 15_000, WIDEST_GAP_MS = 10_000;
let agent: Agent | null = null;

export function politeReader(o: { fetchImpl?: typeof ufetch; gapMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number; /** The user's own site: a page may be asked for twice more, and one refusal does not end the visit. */ own?: boolean } = {}): ReadPublic {
  const fetchImpl = o.fetchImpl ?? ufetch, gap = o.gapMs ?? GAP_MS, now = o.now ?? Date.now, sleep = o.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
  const queue = new Map<string, Promise<unknown>>(), failed = new Map<string, number>(), rules = new Map<string, Promise<RobotsRules | null>>(), gaps = new Map<string, number>(), slow = new Set<string>();
  const ask = (url: string): ReturnType<typeof ufetch> => {
    agent ??= publicOnlyAgent({ connections: 4, keepAliveTimeout: 10_000 });
    return fetchImpl(url, { headers: { 'user-agent': SOURCE_USER_AGENT, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }, redirect: 'manual', dispatcher: agent, signal: AbortSignal.timeout(TIMEOUT_MS) });
  };
  /** One request at a time to a host, spaced out. */
  const inTurn = <T>(host: string, run: () => Promise<T>): Promise<T> => {
    const mine = (queue.get(host) ?? Promise.resolve()).then(run);
    queue.set(host, mine.then(() => sleep(gaps.get(host) ?? gap), () => sleep(gaps.get(host) ?? gap)));
    return mine;
  };
  const asked = (host: string): NotRead => new NotRead(`${host} asked us to slow down, so it was left alone.`, 'slow', 429);
  const leftAlone = (host: string): void => { if ((failed.get(host) ?? 0) >= STOP_AFTER) throw slow.has(host) ? asked(host) : new NotRead(`${host} failed ${STOP_AFTER} times, so it was left alone.`, 'stopped'); };
  /** Asks, and when told to slow down waits and asks again. Runs inside `inTurn`, so nothing else goes to that host meanwhile. */
  const patient = async (url: string, host: string, opt: ReadOptions): ReturnType<typeof ufetch> => {
    leftAlone(host); // It may have been given up on while this one waited its turn.
    for (let tries = 1; ; tries++) {
      const res = await ask(url), header = (n: string): string | null => res.headers.get(n);
      if (!isRateLimited(res.status, header)) return res;
      await res.body?.cancel(); opt.onSlow?.();
      gaps.set(host, Math.min(WIDEST_GAP_MS, Math.max(GAP_MS, (gaps.get(host) ?? gap) * 2)));
      // A longer wait than we can give is an answer too: never come back early.
      const says = parseRetryAfter(header('retry-after'), now()), wait = says != null && says > RETRY_AFTER_CAP_MS ? says : retrySpacingMs(tries, rateLimitWaitMs(header('retry-after'), tries, now()));
      const tooLong = opt.until != null ? now() + wait > opt.until : wait > RETRY_AFTER_CAP_MS;
      if (tooLong || tries > (o.own ? 2 : 1)) { slow.add(host); failed.set(host, tooLong || !o.own ? STOP_AFTER : (failed.get(host) ?? 0) + 1); throw asked(host); }
      await sleep(wait);
    }
  };
  /** Null: robots.txt can't be read, which means stay out (RFC 9309). */
  const robots = (origin: string, host: string, opt: ReadOptions): Promise<RobotsRules | null> => {
    let r = rules.get(origin);
    if (!r) rules.set(origin, r = inTurn(host, async () => {
      let at = `${origin}/robots.txt`;
      try {
        for (let hop = 0; hop <= MAX_HOPS; hop++) {
          const res = await patient(at, host, opt), to = res.headers.get('location');
          if (res.status >= 300 && res.status < 400 && to) { await res.body?.cancel(); at = new URL(to, at).href; continue; }
          if (robotsUnreachable(res.status)) { await res.body?.cancel(); return null; }
          if (!res.ok) { await res.body?.cancel(); return rulesFromText('', DEFAULT_ROBOTS_TOKEN); }
          return rulesFromText((await readCapped(res as unknown as { body: globalThis.ReadableStream<Uint8Array> | null }, MAX_ROBOTS_BYTES)).buf.toString('utf8'), DEFAULT_ROBOTS_TOKEN);
        }
      } catch (e) { if (e instanceof NotRead) { failed.set(host, STOP_AFTER); throw e; } /* otherwise no answer */ }
      return null;
    }));
    return r;
  };
  return async (start, opt = {}) => {
    let url = start;
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      const u = new URL(url), host = u.hostname;
      if (!/^https?:$/.test(u.protocol)) throw new NotRead('Not a web address.', 'http');
      leftAlone(host);
      const allow = await robots(u.origin, host, opt);
      if (!allow) { failed.set(host, STOP_AFTER); throw new NotRead(`${host} did not give its robots.txt, so it was left alone.`, 'robots'); }
      if (!allow.isAllowed(u.pathname + u.search)) throw new NotRead(`${host} asks automated readers to stay out.`, 'robots');
      const got = await inTurn(host, async (): Promise<PageRead | string> => {
        try {
          const res = await patient(url, host, opt), to = res.headers.get('location');
          if (res.status >= 300 && res.status < 400 && to) { await res.body?.cancel(); return new URL(to, url).href; }
          if (!res.ok) { await res.body?.cancel(); throw new NotRead(`${host} answered ${res.status}.`, 'http', res.status); }
          const { buf } = await readCapped(res as unknown as { body: globalThis.ReadableStream<Uint8Array> | null }, opt.maxBytes ?? MAX_HTML_BYTES);
          failed.delete(host); slow.delete(host);
          const type = res.headers.get('content-type') ?? '';
          return { url, status: res.status, type, text: decodeHtmlBody(buf, type), robotsTag: res.headers.get('x-robots-tag') };
        } catch (e) {
          // "That page is gone" is an answer, not a site in trouble.
          if (!(e instanceof NotRead && (e.status === 404 || e.status === 410 || e.reason === 'slow'))) failed.set(host, (failed.get(host) ?? 0) + 1);
          throw e instanceof NotRead ? e : new NotRead(`${host} did not answer.`, 'network');
        }
      });
      if (typeof got !== 'string') return got;
      url = got;
    }
    throw new NotRead('Too many redirects.', 'http');
  };
}

/** Runs `work` over items, a few at a time, keeping their order. A failure gives null for that item. */
export async function each<T, R>(items: T[], atOnce: number, work: (x: T, i: number) => Promise<R>): Promise<(R | null)[]> {
  const out: (R | null)[] = new Array(items.length).fill(null); let next = 0;
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => { while (next < items.length) { const i = next++; try { out[i] = await work(items[i], i); } catch { /* null */ } } }));
  return out;
}
