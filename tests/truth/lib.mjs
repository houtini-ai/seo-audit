/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Shared by the truth checks. RULE: nothing here, or in the checks, may import from src/ or dist/ to work out an
// expected value. An expected value comes from Google, from the page as Chrome reads it, or from plain arithmetic
// written again here. Only the value under test comes from the product.
import Database from 'better-sqlite3';
import { createSign } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const arg = n => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
export const DATA = arg('data') ?? process.env.SAC_DATA_DIR ?? path.join(os.homedir(), 'Documents', 'seo-audit-console');

/** Every property held, with the database that holds it. */
export function properties() {
  const only = arg('only')?.split(','), out = [];
  for (const f of readdirSync(DATA).filter(f => f.endsWith('.db') && !f.startsWith('_') && !/cache/.test(f))) {
    const db = new Database(path.join(DATA, f), { readonly: true });
    try { for (const p of db.prepare("SELECT * FROM property_meta ORDER BY COALESCE(last_synced_at,'') DESC LIMIT 1").all()) out.push({ site: p.site_url ?? p.siteUrl ?? p.gsc_property ?? p.property, file: path.join(DATA, f) }); } catch { /* not a property */ }
    db.close();
  }
  return out.filter(p => p.site && (!only || only.some(o => p.site.includes(o))));
}
export const open = f => new Database(f, { readonly: true });

/** Else the key file named in Claude Code's own settings. */
const fromClaude = () => { try { return JSON.parse(readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8')).mcpServers['seo-audit-console'].env.GOOGLE_APPLICATION_CREDENTIALS; } catch { return undefined; } };
let token;
/** A Google token, signed here: the product's own login is not used. */
async function login() {
  if (token && token.until > Date.now()) return token.value;
  const file = [process.env.GOOGLE_APPLICATION_CREDENTIALS, fromClaude()].find(f => f && existsSync(f)); if (!file) throw new Error('Set GOOGLE_APPLICATION_CREDENTIALS.');
  const key = JSON.parse(readFileSync(file, 'utf8')), now = Math.floor(Date.now() / 1000), b = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${b({ alg: 'RS256', typ: 'JWT' })}.${b({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/webmasters.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${body}.${createSign('RSA-SHA256').update(body).sign(key.private_key, 'base64url')}` }) });
  const j = await r.json(); if (!j.access_token) throw new Error(`Google login: ${JSON.stringify(j).slice(0, 200)}`);
  token = { value: j.access_token, until: Date.now() + 50 * 60_000 }; return token.value;
}
/** Search Console, asked directly. Every page of rows. */
export async function ask(site, startDate, endDate, dimensions = [], extra = {}) {
  const rows = [];
  for (let startRow = 0; ; startRow += 25000) {
    const r = await fetch(`https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, { method: 'POST', headers: { authorization: `Bearer ${await login()}`, 'content-type': 'application/json' }, body: JSON.stringify({ startDate, endDate, dimensions, type: 'web', dataState: 'all', rowLimit: 25000, startRow, ...extra }) });
    if (r.status === 429 || r.status >= 500) { await new Promise(x => setTimeout(x, 5000)); startRow -= 25000; continue; }
    const j = await r.json(); if (j.error) throw new Error(`${site}: ${j.error.message}`);
    rows.push(...(j.rows ?? [])); if ((j.rows ?? []).length < 25000) return rows;
  }
}
export const total = rows => { const c = rows.reduce((s, r) => s + r.clicks, 0), i = rows.reduce((s, r) => s + r.impressions, 0); return { clicks: c, impressions: i, position: i ? rows.reduce((s, r) => s + r.position * r.impressions, 0) / i : null }; };
export const day = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** Collects what was compared, so a check that compared nothing is not a pass. */
export class Report {
  constructor(name) { this.name = name; this.n = 0; this.bad = []; this.by = {}; }
  /** `slack`: allowed difference, as a share of the expected value; `abs`: or in units. */
  near(site, what, got, want, { slack = 0, abs = 0 } = {}) {
    this.n++; const k = this.by[what.split(':')[0]] ??= { n: 0, bad: 0 }; k.n++;
    const ok = got === want || (typeof got === 'number' && typeof want === 'number' && Math.abs(got - want) <= Math.max(abs, Math.abs(want) * slack) + 1e-9);
    if (!ok) { k.bad++; this.bad.push({ site, what, got, want }); }
    return ok;
  }
  end() {
    console.log(`\n${this.name}: ${this.n} comparisons, ${this.bad.length} differ.`); console.table(this.by);
    for (const b of this.bad.slice(0, Number(arg('show') ?? 40))) console.log(`  ${b.site} | ${b.what} | ours ${typeof b.got === 'object' ? JSON.stringify(b.got)?.slice(0, 160) : String(b.got).slice(0, 160)} | true ${typeof b.want === 'object' ? JSON.stringify(b.want)?.slice(0, 160) : String(b.want).slice(0, 160)}`);
    return this.bad.length;
  }
}
