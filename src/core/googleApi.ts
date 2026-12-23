/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { readFileSync } from 'node:fs';
import { JWT } from 'google-auth-library';
import { placeholderReason } from './secrets.js';

/**
 * Google services other than Search Console, asked with the user's own service account. Each permission is
 * requested only when its feature is used, never at start.
 */
export interface Google {
  /** The service account's address: what the user adds as a person in each Google product. */
  email: string;
  call: (url: string, o: { scope: string; method?: 'GET' | 'POST'; body?: unknown }) => Promise<any>;
}
export class GoogleError extends Error {
  constructor(message: string, readonly status: number | null, /** Google's own stable code for the fault. */ readonly reason: string | null) { super(message); this.name = 'GoogleError'; }
}

/** Google's error body, by its stable codes. Its message text is only for people to read. */
export function googleError(e: unknown): GoogleError {
  const r = (e as { response?: { status?: number; data?: any } })?.response, err = typeof r?.data === 'object' ? r?.data?.error : null;
  const info = (Array.isArray(err?.details) ? err.details : []).find((d: any) => String(d?.['@type']).endsWith('ErrorInfo'));
  const reason = info?.metadata?.REASON ?? info?.reason ?? (typeof err === 'string' ? err : null) ?? err?.status ?? null;
  return new GoogleError(String(err?.message ?? (e instanceof Error ? e.message : e)).slice(0, 300), r?.status ?? null, reason ? String(reason) : null);
}

/** Null when no key is set or it can't be read. */
export function googleFromEnv(env: NodeJS.ProcessEnv = process.env, setting = 'GOOGLE_APPLICATION_CREDENTIALS'): Google | null {
  const file = env[setting]?.trim(); if (!file || placeholderReason(file)) return null;
  let k: { client_email?: string; private_key?: string; private_key_id?: string };
  try { k = JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
  if (!k.client_email || !k.private_key) return null;
  const clients = new Map<string, JWT>();
  return {
    email: k.client_email,
    call: async (url, o) => {
      let c = clients.get(o.scope); if (!c) clients.set(o.scope, c = new JWT({ email: k.client_email, key: k.private_key, keyId: k.private_key_id, scopes: [o.scope] }));
      for (let attempt = 0; ; attempt++) {
        try { return (await c.request({ url, method: o.method ?? 'GET', ...(o.body === undefined ? {} : { data: o.body }), timeout: 60000 })).data; } catch (e) {
          const err = googleError(e);
          // Only reads are tried again: a write may have worked before the answer was lost.
          const read = (o.method ?? 'GET') === 'GET' || /:search$|:runReport$|\/searchAnalytics\/query$/.test(url);
          if (!read || attempt >= 2 || !(err.status === 429 || (err.status ?? 0) >= 500)) throw err;
          await new Promise(r => setTimeout(r, 2000 * 2 ** attempt));
        }
      }
    },
  };
}
