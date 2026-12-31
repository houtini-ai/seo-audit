/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { createVerify, generateKeyPairSync } from 'node:crypto';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleAccount } from '../../src/core/googleAccount.js';
import { googleError } from '../../src/core/googleApi.js';

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 }), key = { email: 'robot@project.example', key: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), keyId: 'k1' };
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly', URL_ = 'https://searchconsole.googleapis.com/webmasters/v3/sites', proxies = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'];
type Call = { url: string; init: RequestInit };
/** Stands in for Google: `reply` answers a question, and passes are numbered. */
function google(reply: (n: number, c: Call) => Response | Promise<Response>, pass: () => Response = () => Response.json({ access_token: `pass${++bought}`, expires_in: 3600 })): { asked: Call[]; passes: Call[] } {
  const asked: Call[] = [], passes: Call[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { const c = { url, init }; if (url.includes('oauth2')) { passes.push(c); return pass(); } asked.push(c); return reply(asked.length, c); });
  return { asked, passes };
}
let bought = 0;
beforeEach(() => { bought = 0; for (const p of proxies) vi.stubEnv(p, undefined); }); // taken away, not emptied: outside Windows an empty https_proxy hides HTTPS_PROXY
 afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });
const authOf = (c: Call): string => (c.init.headers as Record<string, string>).authorization;

describe('asking Google with a service account', () => {
  it('signs for a pass as Google sets out, and sends the pass with the question', async () => {
    const g = google(() => Response.json({ siteEntry: [] })); expect(await new GoogleAccount(key).ask(URL_, { scope: SCOPE })).toEqual({ siteEntry: [] });
    const form = new URLSearchParams(String(g.passes[0].init.body)), [h, c, sig] = form.get('assertion')!.split('.'), read = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString());
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer'); expect(read(h)).toEqual({ alg: 'RS256', typ: 'JWT', kid: 'k1' });
    expect(read(c)).toMatchObject({ iss: key.email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token' }); expect(read(c).exp - read(c).iat).toBe(3600);
    expect(createVerify('RSA-SHA256').update(`${h}.${c}`).verify(pair.publicKey, sig, 'base64url')).toBe(true);
    expect(authOf(g.asked[0])).toBe('Bearer pass1'); expect(g.asked[0].init.redirect).toBe('error'); expect(g.passes[0].init.redirect).toBe('error');
  });
  it('shares one pass between questions asked together, and buys another before it runs out', async () => {
    vi.useFakeTimers(); const g = google(() => Response.json({})), a = new GoogleAccount(key), ask = () => a.ask(URL_, { scope: SCOPE });
    await Promise.all([ask(), ask(), ask()]); expect(g.passes).toHaveLength(1); vi.advanceTimersByTime(54 * 60_000); await ask(); expect(g.passes).toHaveLength(1);
    vi.advanceTimersByTime(2 * 60_000); await Promise.all([ask(), ask()]); expect(g.passes).toHaveLength(2); await a.ask(URL_, { scope: 'another' }); expect(g.passes).toHaveLength(3);
  });
  it('replaces a pass Google turns down, once', async () => {
    const g = google(n => (n === 1 ? Response.json({ error: { message: 'expired' } }, { status: 401 }) : Response.json({ ok: 1 }))), a = new GoogleAccount(key);
    expect(await a.ask(URL_, { scope: SCOPE })).toEqual({ ok: 1 }); expect(g.asked.map(authOf)).toEqual(['Bearer pass1', 'Bearer pass2']);
    const never = google(() => Response.json({ error: { message: 'no' } }, { status: 401 })); await expect(new GoogleAccount(key).ask(URL_, { scope: SCOPE })).rejects.toMatchObject({ code: 401, message: 'no' }); expect(never.asked).toHaveLength(2);
  });
  it('passes on what Google said, in the form the rest of the console reads', async () => {
    google(() => Response.json({ error: { code: 403, message: 'No permission', status: 'PERMISSION_DENIED', details: [{ '@type': 'x/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED' }] } }, { status: 403 }));
    expect(googleError(await new GoogleAccount(key).ask(URL_, { scope: SCOPE }).catch(e => e))).toMatchObject({ message: 'No permission', status: 403, reason: 'SERVICE_DISABLED' });
    google(() => Response.json({}), () => Response.json({ error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }, { status: 400 })); const a = new GoogleAccount(key);
    expect(googleError(await a.ask(URL_, { scope: SCOPE }).catch(e => e))).toMatchObject({ message: 'invalid_grant: Invalid JWT Signature.', status: 400, reason: 'invalid_grant' });
    const g = google(() => Response.json({ ok: 1 })); expect(await a.ask(URL_, { scope: SCOPE })).toEqual({ ok: 1 }); expect(g.passes).toHaveLength(1); // the failure was not kept
    google(() => new Response('<html>busy', { status: 502 })); await expect(new GoogleAccount(key).ask(URL_, { scope: SCOPE })).rejects.toMatchObject({ code: 502, message: 'Google answered 502' });
  });
  it('names a network fault, a wait that ran out and a cancel for what they are', async () => {
    google(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); }); await expect(new GoogleAccount(key).ask(URL_, { scope: SCOPE })).rejects.toMatchObject({ code: 'ECONNRESET', response: undefined });
    const slow = (_: number, c: Call): Promise<Response> => new Promise((_ok, no) => { c.init.signal!.addEventListener('abort', () => no(c.init.signal!.reason)); });
    google(slow); await expect(new GoogleAccount(key).ask(URL_, { scope: SCOPE, timeoutMs: 20 })).rejects.toMatchObject({ code: 'ETIMEDOUT' });
    google(slow); const stop = new AbortController(); setTimeout(() => stop.abort(), 20); await expect(new GoogleAccount(key).ask(URL_, { scope: SCOPE, signal: stop.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('never sends a pass to anybody else', async () => {
    const g = google(() => Response.json({})); for (const u of ['https://evil.example/', 'http://www.googleapis.com/x', 'https://googleapis.com.evil.example/', 'https://evil.example/https://www.googleapis.com/']) await expect(new GoogleAccount(key).ask(u, { scope: SCOPE })).rejects.toThrow(/Google only/); expect(g.passes).toHaveLength(0);
  });
  it('goes through the proxy the computer is set to use', async () => {
    const seen: string[] = [], proxy = http.createServer(); proxy.on('connect', (q, s) => { seen.push(q.url!); s.end('HTTP/1.1 502 No\r\n\r\n'); }); await new Promise<void>(r => { proxy.listen(0, '127.0.0.1', () => r()); });
    vi.stubEnv('HTTPS_PROXY', `http://127.0.0.1:${(proxy.address() as { port: number }).port}`); await expect(new GoogleAccount(key).ask(URL_, { scope: SCOPE })).rejects.toThrow(/could not be reached/); expect(seen).toEqual(['oauth2.googleapis.com:443']); proxy.close();
  });
});
it('Google\'s libraries, and what came with them, are not back', () => {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { dev?: boolean }> };
  expect(Object.entries(lock.packages).filter(([k, v]) => /node_modules\/(google-auth-library|gaxios|node-fetch|googleapis-common)$/.test(k) && !v.dev).map(([k]) => k)).toEqual([]);
});
