/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { createSign } from 'node:crypto';
import { EnvHttpProxyAgent, fetch as proxied } from 'undici';

/**
 * Asks Google as a service account: a request signed with its key buys a pass for an hour, and the pass goes with
 * each question. Google's own libraries do the same with 26 more packages, one of them with known faults and no
 * mended version. Everything here goes to Google's addresses and nowhere else: a redirect is refused, because
 * the pass would go with it.
 */
export interface AccountKey { email: string; key: string; keyId?: string }
export interface Ask { scope: string; method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number; signal?: AbortSignal }
/** `response` is Google's own answer. `code` is its status, or the network's name for what went wrong. */
export class GoogleAnswerError extends Error {
  constructor(message: string, readonly code: number | string, readonly response?: { status: number; data: any }, cause?: unknown) { super(message, { cause }); this.name = 'GoogleAnswerError'; }
}

const PASS = 'https://oauth2.googleapis.com/token';
const GOOGLE = /^https:\/\/(?:[a-z0-9-]+\.)*googleapis\.com\//;
const EARLY = 5 * 60_000; // a pass is renewed this long before it runs out, so that none ends part-way through a request
const b64 = (v: object): string => Buffer.from(JSON.stringify(v)).toString('base64url');

let agent: EnvHttpProxyAgent | null = null;
/** Many offices reach the internet only through a proxy, named in these settings. */
const viaProxy = (): boolean => ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'].some(k => process.env[k]);
const send = (url: string, init: RequestInit): Promise<Response> => (viaProxy() ? proxied(url, { ...init, dispatcher: agent ??= new EnvHttpProxyAgent() } as Parameters<typeof proxied>[1]) as unknown as Promise<Response> : fetch(url, init));

async function answer(url: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal): Promise<{ status: number; data: any }> {
  const clock = AbortSignal.timeout(timeoutMs);
  try {
    const r = await send(url, { ...init, redirect: 'error', signal: signal ? AbortSignal.any([clock, signal]) : clock }), text = await r.text();
    let data: any = text; try { data = text ? JSON.parse(text) : {}; } catch { /* an error page: kept as it is */ }
    if (r.ok) return { status: r.status, data };
    const e = data?.error, said = typeof e === 'string' ? [e, data.error_description].filter(Boolean).join(': ') : e?.message;
    throw new GoogleAnswerError(String(said ?? `Google answered ${r.status}`), r.status, { status: r.status, data });
  } catch (e) {
    if (e instanceof GoogleAnswerError || signal?.aborted) throw e;
    if (clock.aborted) throw new GoogleAnswerError(`Google did not answer in ${Math.round(timeoutMs / 1000)} seconds`, 'ETIMEDOUT', undefined, e);
    const why = (e as { cause?: { code?: string; message?: string } }).cause;
    throw new GoogleAnswerError(`Google could not be reached (${why?.code ?? why?.message ?? (e instanceof Error ? e.message : String(e))})`, why?.code ?? 'ENETWORK', undefined, e);
  }
}

export class GoogleAccount {
  /** By permission. The promise is kept, so that questions asked together share one pass. */
  private readonly passes = new Map<string, Promise<{ token: string; until: number }>>();
  constructor(private readonly key: AccountKey) {}

  /** `stale`: a pass Google has just turned down, so not that one again. */
  private async pass(scope: string, stale?: string): Promise<string> {
    const buy = (): Promise<{ token: string; until: number }> => {
      const p = this.buy(scope); this.passes.set(scope, p);
      p.catch(() => { if (this.passes.get(scope) === p) this.passes.delete(scope); }); // a failure is not kept
      return p;
    };
    const held = this.passes.get(scope); if (!held) return (await buy()).token;
    const p = await held; if (p.until > Date.now() && p.token !== stale) return p.token;
    return (await (this.passes.get(scope) === held ? buy() : this.passes.get(scope)!)).token;
  }

  private async buy(scope: string): Promise<{ token: string; until: number }> {
    const now = Math.floor(Date.now() / 1000), claim = `${b64({ alg: 'RS256', typ: 'JWT', ...(this.key.keyId ? { kid: this.key.keyId } : {}) })}.${b64({ iss: this.key.email, scope, aud: PASS, iat: now, exp: now + 3600 })}`;
    const assertion = `${claim}.${createSign('RSA-SHA256').update(claim).sign(this.key.key, 'base64url')}`;
    const { data } = await answer(PASS, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString() }, 30_000);
    if (typeof data?.access_token !== 'string') throw new GoogleAnswerError('Google gave no pass for this key', 'ENOPASS');
    return { token: data.access_token as string, until: Date.now() + Number(data.expires_in ?? 3600) * 1000 - EARLY };
  }

  /** One question. Google's answer, or a GoogleAnswerError. Nothing is tried again here, but for a pass that was no longer good. */
  async ask(url: string, o: Ask): Promise<any> {
    if (!GOOGLE.test(url)) throw new Error('A Google pass is sent to Google only.');
    for (let stale: string | undefined; ;) {
      const token = await this.pass(o.scope, stale), headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: 'application/json', ...(o.body === undefined ? {} : { 'content-type': 'application/json' }) };
      try { return (await answer(url, { method: o.method ?? 'GET', headers, ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }) }, o.timeoutMs ?? 60_000, o.signal)).data; } catch (e) {
        if (stale || (e as GoogleAnswerError).code !== 401) throw e;
        stale = token;
      }
    }
  }
}
