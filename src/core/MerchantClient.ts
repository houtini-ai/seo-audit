/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { GoogleError, type Google } from './googleApi.js';

/**
 * Google Merchant Center, read only: products and their problems, clicks, and Google's market reports.
 * There is no read-only permission in Google's API (its one scope is "content"), so what this may do is set by the
 * role the user gives the service account. The only write here is the one-time registration Google requires.
 * Shapes follow Google's published definitions of products_v1, reports_v1 and accounts_v1 (December 2026).
 */
const SCOPE = 'https://www.googleapis.com/auth/content', BASE = 'https://merchantapi.googleapis.com';
export const MOST_PRODUCTS = 20000;

export interface MerchantAccount { id: string; name: string; site: string | null }
export interface FeedIssue { code: string; what: string; detail: string | null; help: string | null; attribute: string | null; severity: 'DISAPPROVED' | 'DEMOTED' | 'NOT_IMPACTED'; where: string; mine: boolean }
export interface FeedProduct {
  offerId: string; title: string; link: string | null; canonical: string | null; label: string;
  price: number | null; sale: number | null; currency: string | null; stock: string | null;
  gtins: string[]; group: string | null; approved: boolean; issues: FeedIssue[];
}
const money = (p: any): number | null => (p?.amountMicros != null && Number.isFinite(Number(p.amountMicros)) ? Number(p.amountMicros) / 1e6 : null);
export const day = (d: any): string | null => (d?.year ? `${d.year}-${String(d.month ?? 1).padStart(2, '0')}-${String(d.day ?? 1).padStart(2, '0')}` : null);

export function feedProduct(p: any): FeedProduct {
  const a = p?.productAttributes ?? {}, s = p?.productStatus ?? {};
  return {
    offerId: String(p?.offerId ?? ''), title: a.title ?? '', link: a.link ?? null, canonical: a.canonicalLink ?? null, label: p?.feedLabel ?? '',
    price: money(a.price), sale: money(a.salePrice), currency: a.price?.currencyCode ?? null, stock: a.availability && a.availability !== 'AVAILABILITY_UNSPECIFIED' ? a.availability : null,
    gtins: (a.gtins ?? []).map(String), group: a.itemGroupId ?? null,
    approved: (s.destinationStatuses ?? []).some((d: any) => (d.approvedCountries ?? []).length > 0),
    issues: (s.itemLevelIssues ?? []).map((i: any): FeedIssue => ({ code: i.code ?? '', what: i.description ?? i.code ?? '', detail: i.detail ?? null, help: i.documentation ?? null, attribute: i.attribute ?? null, severity: i.severity === 'DISAPPROVED' || i.severity === 'DEMOTED' ? i.severity : 'NOT_IMPACTED', where: i.reportingContext ?? '', mine: !/pending/i.test(i.resolution ?? '') })),
  };
}

export class Merchant {
  constructor(private readonly google: Google) {}
  private get = (path: string): Promise<any> => this.google.call(`${BASE}/${path}`, { scope: SCOPE });

  async accounts(): Promise<MerchantAccount[]> {
    const out: MerchantAccount[] = []; let token = '';
    do {
      const r = await this.get(`accounts/v1/accounts?pageSize=500${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`);
      for (const a of r.accounts ?? []) out.push({ id: String(a.accountId ?? String(a.name).split('/').pop()), name: a.accountName ?? '', site: a.homePageUri ?? null });
      token = r.nextPageToken ?? '';
    } while (token && out.length < 5000);
    return out;
  }
  /** Every product up to the cap. `more` says the account holds others. */
  async products(account: string, say: (n: number) => void, cap = MOST_PRODUCTS): Promise<{ products: FeedProduct[]; more: boolean }> {
    const out: FeedProduct[] = []; let token = '';
    do {
      const r = await this.get(`products/v1/accounts/${account}/products?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`);
      for (const p of r.products ?? []) if (!p.archived) out.push(feedProduct(p));
      token = r.nextPageToken ?? ''; say(out.length);
    } while (token && out.length < cap);
    return { products: out.slice(0, cap), more: !!token || out.length > cap };
  }
  async report(account: string, view: string, query: string, cap = 50000): Promise<any[]> {
    const out: any[] = []; let token = '';
    do {
      const r = await this.google.call(`${BASE}/reports/v1/accounts/${account}/reports:search`, { scope: SCOPE, method: 'POST', body: { query, pageSize: 10000, ...(token ? { pageToken: token } : {}) } });
      for (const x of r.results ?? []) if (x[view]) out.push(x[view]);
      token = r.nextPageToken ?? '';
    } while (token && out.length < cap);
    return out;
  }
  /** A write: tells Google who to contact about this project. Needs the Admin role, once. */
  async register(account: string, email: string): Promise<void> {
    await this.google.call(`${BASE}/accounts/v1/accounts/${account}/developerRegistration:registerGcp`, { scope: SCOPE, method: 'POST', body: { developerEmail: email } });
  }
}

export type Step = 'key' | 'api' | 'person' | 'register' | 'reports';
/** Which step of the setup a refusal means. Null: something else went wrong. */
export function stepFor(e: unknown): Step | null {
  if (!(e instanceof GoogleError)) return null;
  const r = e.reason ?? '';
  if (/SERVICE_DISABLED|accessNotConfigured/i.test(r)) return 'api';
  if (/NOT_REGISTERED|PROJECT_REGISTRATION/i.test(r)) return 'register';
  // Google's guide documents this one only by its words: an older form of the same fault carries no code of its own.
  if (e.status === 401 && /not registered with the merchant account/i.test(e.message)) return 'register';
  if (/invalid_grant|CREDENTIALS|ACCESS_TOKEN/i.test(r)) return 'key';
  if (/PERMISSION_DENIED|unauthorized|forbidden/i.test(r) || e.status === 401 || e.status === 403) return 'person';
  return null;
}
