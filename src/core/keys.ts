/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { GEMINI_MODEL } from './factCheck.js';
import { GoogleError, googleError, googleFromEnv, type Google } from './googleApi.js';
import { stepFor } from './MerchantClient.js';
import { ResearchStore } from './research/store.js';
import { placeholderReason } from './secrets.js';

/**
 * Every key the console can use: the one list behind the Settings page, its checks and the setup text Claude reads.
 *
 * What a service answers is never passed on: some repeat the key back in their error text (Majestic does, seen
 * 23 December 2026). A check reads codes and says what they mean in our own words.
 */
export type KeyId = 'searchConsole' | 'dataforseo' | 'majestic' | 'crux' | 'gemini' | 'merchant';
/** working · empty: works, but sees nothing yet · refused: not working · unknown: could not be checked · unchecked · missing. */
export type KeyState = 'working' | 'empty' | 'refused' | 'unknown' | 'unchecked' | 'missing';
export interface KeyDef {
  id: KeyId; name: string; settings: string[]; use: string; cost: string; required?: true;
  /** Where the service issues the key: opened and confirmed 23 December 2026. */
  get: string; getLabel: string;
  /** What to paste, with a stand-in that the console itself recognises as not real. */
  example: Record<string, string>; hint?: string;
  /** The same key as another one, unless its own setting is filled in. */
  fallback?: KeyId;
  /** For the text Claude reads: what is off without it. */
  off: string; fix: string;
}
const KEY_FILE = 'C:\\path\\to\\your-key-file.json';
export const KEYS: KeyDef[] = [
  { id: 'searchConsole', name: 'Google Search Console', settings: ['GOOGLE_APPLICATION_CREDENTIALS'], required: true, cost: 'Free',
    use: 'Your clicks, impressions and positions, and how Google sees each page. Also Google Analytics, if you give it access',
    get: 'https://console.cloud.google.com/iam-admin/serviceaccounts', getLabel: 'Create a key file', example: { GOOGLE_APPLICATION_CREDENTIALS: KEY_FILE },
    hint: 'The value is the path to the key file you downloaded, not what is inside it. Then add the service account\'s email address to each property in Search Console, under Settings, Users and permissions.',
    off: 'most of the console is', fix: 'Set GOOGLE_APPLICATION_CREDENTIALS to the path of a Google Cloud service-account JSON key, then add that key\'s client_email as a user on the property in Search Console (manual/getting-started.md, step 2).' },
  { id: 'dataforseo', name: 'DataForSEO', settings: ['DATAFORSEO_USERNAME', 'DATAFORSEO_PASSWORD'], cost: 'Paid per lookup, quoted first',
    use: 'Search volumes, Google results, competitors and backlinks', get: 'https://app.dataforseo.com/api-access', getLabel: 'Get a key',
    example: { DATAFORSEO_USERNAME: 'your-api-login', DATAFORSEO_PASSWORD: 'your-api-password' }, hint: 'Use the API login and API password from that page, not the password you sign in with.',
    off: 'the paid keyword, SERP, competitor and backlink tools are', fix: 'Optional, paid: a DataForSEO account (manual/dataforseo.md).' },
  { id: 'gemini', name: 'Gemini', settings: ['GEMINI_API_KEY'], cost: 'Your own key, billed by Google',
    use: 'Checks facts on your pages against the sources they link to. It is sent text from public pages, never your Search Console data. On the free tier Google may use what it is sent to improve its products',
    get: 'https://aistudio.google.com/apikey', getLabel: 'Get a key', example: { GEMINI_API_KEY: 'your-gemini-api-key' },
    off: 'checking facts on your pages against sources is', fix: 'Optional: your own Gemini API key. On the free tier Google may use what is sent to improve its products; only text from public pages is sent.' },
  { id: 'crux', name: 'Chrome UX Report', settings: ['CRUX_API_KEY'], cost: 'Free',
    use: 'How fast your pages are for real Chrome users. The speed test uses the same key', get: 'https://console.cloud.google.com/apis/credentials', getLabel: 'Get a key',
    example: { CRUX_API_KEY: 'your-google-api-key' }, hint: 'In the same Google Cloud project, turn on "Chrome UX Report API", and "PageSpeed Insights API" for the speed test.',
    off: 'real-user Core Web Vitals (sync_crux) are', fix: 'Optional, free: a Google Cloud API key with the Chrome UX Report API (manual/getting-started.md, "CrUX key").' },
  { id: 'majestic', name: 'Majestic', settings: ['MAJESTIC_API_KEY'], cost: 'Your Majestic plan', use: 'Trust Flow scores for linking domains', get: 'https://majestic.com/account/api', getLabel: 'Get a key',
    example: { MAJESTIC_API_KEY: 'your-majestic-api-key' }, off: 'Trust Flow enrichment is', fix: 'Optional, paid (manual/majestic.md).' },
  { id: 'merchant', name: 'Google Merchant Center', settings: ['MERCHANT_CREDENTIALS_FILE'], fallback: 'searchConsole', cost: 'Free',
    use: 'Your products, what Google says is wrong with them, and their clicks. Read only', get: 'https://console.cloud.google.com/iam-admin/serviceaccounts', getLabel: 'Create a key file',
    example: { MERCHANT_CREDENTIALS_FILE: KEY_FILE }, hint: 'Only needed when Merchant Center should use a different key file from Search Console. Leave it out and the Search Console one is used.',
    off: 'Merchant Center is', fix: 'Optional: it uses the Search Console key file unless MERCHANT_CREDENTIALS_FILE names another.' },
];
export const keyDef = (id: KeyId): KeyDef => KEYS.find(k => k.id === id)!;
export const isSet = (k: KeyDef, env: NodeJS.ProcessEnv): boolean => k.settings.every(n => placeholderReason(env[n]) === null);
/** Merchant Center's own key file, or else the Search Console one. */
export const merchantGoogle = (env: NodeJS.ProcessEnv = process.env): Google | null => googleFromEnv(env, isSet(keyDef('merchant'), env) ? 'MERCHANT_CREDENTIALS_FILE' : 'GOOGLE_APPLICATION_CREDENTIALS');

export interface KeyResult { state: KeyState; detail: string }
export interface KeyRow extends KeyResult { id: KeyId; name: string; use: string; cost: string; settings: string[]; required: boolean; get: string; getLabel: string; hint: string | null; example: Record<string, string>; shared: string | null; checkedAt: string | null; canCheck: boolean }

// ── The checks ──

const UNREACHED = (name: string): KeyResult => ({ state: 'unknown', detail: `${name} didn't answer. That says nothing about the key: try again later.` });
const BUSY = (name: string): KeyResult => ({ state: 'unknown', detail: `${name} is limiting requests at the moment. That says nothing about the key: try again later.` });
const REFUSED = (name: string): KeyResult => ({ state: 'refused', detail: `${name} refused this key. It may have been mistyped, deleted or replaced.` });
const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

type Fetcher = typeof fetch;
interface Answer { status: number; body: any }
/** Null: no usable answer. The reason is never carried along, since it can hold the address or the key. */
async function ask(f: Fetcher, url: string, o: RequestInit = {}): Promise<Answer | null> {
  try {
    // A redirect would carry the key to another address.
    const r = await f(url, { ...o, redirect: 'error', signal: AbortSignal.timeout(20000) }), body = await r.json().catch(() => null);
    return { status: r.status, body };
  } catch { return null; }
}

/** What Google's own codes mean, for an API key. Null: it answered. */
function googleKeyFault(a: Answer | null, name: string, api: string): KeyResult | null {
  if (!a || a.status >= 500) return UNREACHED(name);
  if (a.status < 400) return a.body ? null : UNREACHED(name);
  const r = googleError({ response: { status: a.status, data: a.body } }).reason ?? '';
  if (a.status === 429) return BUSY(name);
  if (/SERVICE_DISABLED|accessNotConfigured/i.test(r)) return { state: 'refused', detail: `"${api}" isn't turned on in the Google Cloud project this key belongs to. Turn it on there, then check again.` };
  if (/API_KEY_\w*BLOCKED/i.test(r)) return { state: 'refused', detail: `This key's own restrictions don't let it use "${api}" from here. Change them in Google Cloud, under Credentials.` };
  if (/API_KEY_INVALID|UNAUTHENTICATED|API_KEY_EXPIRED/i.test(r) || a.status === 401) return REFUSED(name);
  if (a.status === 403) return { state: 'refused', detail: `${name} says this key has no permission.` };
  return { state: 'unknown', detail: `${name} gave an answer that couldn't be read (${a.status}).` };
}

/** The key file itself, before anyone is asked. Null: it reads as a service account's key. */
function fileFault(setting: string, env: NodeJS.ProcessEnv): string | null {
  const file = env[setting]!.trim();
  if (!existsSync(file)) return `There is no file at the path in ${setting}.`;
  try {
    const k = JSON.parse(readFileSync(file, 'utf8')) as { type?: string; client_email?: string; private_key?: string };
    return k.type === 'service_account' && k.client_email && k.private_key ? null : `The file in ${setting} isn't a service account's key file.`;
  } catch { return `The file in ${setting} can't be read as a key file.`; }
}
const accountFault = (e: unknown, name: string, api: string, email: string): KeyResult => {
  const g = e instanceof GoogleError ? e : googleError(e), r = g.reason ?? '';
  if (g.status === 429 || /RATE_LIMIT|rateLimitExceeded|quotaExceeded/i.test(r)) return BUSY(name);
  if ((g.status ?? 0) >= 500) return UNREACHED(name);
  if (/invalid_grant/i.test(r)) return { state: 'refused', detail: "Google refused the key file. It may have been deleted in Google Cloud, or this computer's clock is wrong." };
  if (g.status === null) return /DECODER|PEM|asn1|private key/i.test(g.message) ? { state: 'refused', detail: 'The private key inside the file is damaged. Download a new key file.' } : UNREACHED('Google');
  if (/SERVICE_DISABLED|accessNotConfigured/i.test(r) || /has not been used in project|is disabled/i.test(g.message)) return { state: 'refused', detail: `"${api}" isn't turned on in the Google Cloud project this key file belongs to. Turn it on there, then check again.` };
  if (g.status === 401 || g.status === 403) return { state: 'refused', detail: `${name} says ${email} has no permission.` };
  return { state: 'unknown', detail: `Google gave an answer that couldn't be read (${g.status}).` };
};

export interface CheckDeps { env?: NodeJS.ProcessEnv; fetcher?: Fetcher; google?: Google | null; merchant?: Google | null }
const CHECKS: Record<KeyId, (d: { env: NodeJS.ProcessEnv; f: Fetcher; google: Google | null; merchant: Google | null }) => Promise<KeyResult>> = {
  searchConsole: async ({ google }) => {
    if (!google) return { state: 'refused', detail: 'The key file can\'t be read.' };
    let r: any; try { r = await google.call('https://www.googleapis.com/webmasters/v3/sites', { scope: 'https://www.googleapis.com/auth/webmasters.readonly' }); } catch (e) { return accountFault(e, 'Search Console', 'Google Search Console API', google.email); }
    const n = (r?.siteEntry ?? []).filter((s: any) => s.permissionLevel !== 'siteUnverifiedUser').length;
    return n ? { state: 'working', detail: `${plural(n, 'property', 'properties')} it can read.` } : { state: 'empty', detail: `The key works, but it can't see any property yet. In Search Console, open Settings, Users and permissions, and add ${google.email}.` };
  },
  dataforseo: async ({ env, f }) => {
    const a = await ask(f, 'https://api.dataforseo.com/v3/appendix/user_data', { headers: { Authorization: `Basic ${Buffer.from(`${env.DATAFORSEO_USERNAME!.trim()}:${env.DATAFORSEO_PASSWORD!.trim()}`).toString('base64')}` } });
    const t = a?.body?.tasks?.[0], code = Number(t?.status_code ?? 0) >= 40000 ? Number(t.status_code) : Number(a?.body?.status_code ?? 0);
    if (!a || a.status >= 500 || code >= 50000) return UNREACHED('DataForSEO');
    if (a.status === 429 || code === 40202) return BUSY('DataForSEO');
    if (a.status === 401 || (code >= 40100 && code < 40104)) return { state: 'refused', detail: 'DataForSEO refused this login. It needs the API login and API password from the API Access page, not the ones you sign in with.' };
    if (code >= 40100 && code < 40200) return { state: 'refused', detail: 'DataForSEO has not verified or has paused this account. Sign in there to see why.' };
    if (a.status === 402 || code === 40200 || code === 40210) return { state: 'refused', detail: 'The login works, but the account has no credit left.' };
    const r = t?.result?.[0], left = r?.money?.balance; if (typeof left !== 'number') return { state: 'unknown', detail: `DataForSEO gave an answer that couldn't be read (${a.status}).` };
    const until = r.backlinks_subscription_expiry_date, on = until ? Date.parse(String(until)) > Date.now() : null;
    const links = until === undefined ? '' : on ? ` Backlinks access until ${String(until).slice(0, 10)}.` : ' No Backlinks access: that is a separate plan.';
    return left > 0 ? { state: 'working', detail: `$${left.toFixed(2)} of credit left.${links}` } : { state: 'refused', detail: `The login works, but the account has no credit left.${links}` };
  },
  majestic: async ({ env, f }) => {
    const host = (env.MAJESTIC_API_HOST || 'https://api.majestic.com').replace(/\/+$/, '');
    const a = await ask(f, `${host}/api/json`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ app_api_key: env.MAJESTIC_API_KEY!.trim(), cmd: 'GetSubscriptionInfo' }).toString() });
    if (!a || a.status >= 500) return UNREACHED('Majestic'); if (a.status === 429) return BUSY('Majestic');
    if (a.body?.Code === 'OK') return Number(a.body.SubscriptionIsActive) === 0 ? { state: 'refused', detail: 'The key works, but the Majestic plan isn\'t active.' }
      : { state: 'working', detail: Number.isFinite(Number(a.body.TotalIndexItemInfoResUnits)) && a.body.TotalIndexItemInfoResUnits != null ? `${plural(Number(a.body.TotalIndexItemInfoResUnits), 'lookup unit')} left.` : 'Majestic accepted it.' };
    // Read for its meaning only: this text holds the key.
    if (/key|auth|permission|denied/i.test(`${a.body?.Code} ${String(a.body?.ErrorMessage ?? '').split(':')[0]}`.replace('FailedRequestViaAPI', ''))) return REFUSED('Majestic');
    return { state: 'unknown', detail: 'Majestic gave an answer that couldn\'t be read.' };
  },
  crux: async ({ env, f }) => {
    const a = await ask(f, 'https://chromeuxreport.googleapis.com/v1/records:queryRecord', { method: 'POST', headers: { 'x-goog-api-key': env.CRUX_API_KEY!.trim(), 'content-type': 'application/json' }, body: JSON.stringify({ origin: 'https://web.dev' }) });
    // "No data for this site" is an answer: the key was accepted.
    if (a?.status === 404 && a.body?.error?.status === 'NOT_FOUND') return { state: 'working', detail: 'Google accepted it.' };
    return googleKeyFault(a, 'Google', 'Chrome UX Report API') ?? { state: 'working', detail: 'Google accepted it.' };
  },
  gemini: async ({ env, f }) => {
    const a = await ask(f, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': env.GEMINI_API_KEY!.trim() } }), fault = googleKeyFault(a, 'Google', 'Generative Language API');
    if (fault) return fault;
    const names: string[] = (a!.body.models ?? []).map((m: any) => String(m.name)); if (!names.length) return { state: 'unknown', detail: 'Google accepted the key but listed no models.' };
    return names.includes(`models/${GEMINI_MODEL}`) ? { state: 'working', detail: 'Google accepted it, and the model used here is available.' } : { state: 'refused', detail: `The key works, but it can't use the model the fact check needs (${GEMINI_MODEL}).` };
  },
  merchant: async ({ merchant }) => {
    if (!merchant) return { state: 'refused', detail: 'The key file can\'t be read.' };
    try {
      const r = await merchant.call('https://merchantapi.googleapis.com/accounts/v1/accounts?pageSize=500', { scope: 'https://www.googleapis.com/auth/content' }), n = (r?.accounts ?? []).length;
      return n ? { state: 'working', detail: `${plural(n, 'account')} it can read${r.nextPageToken ? ', and more' : ''}.` } : { state: 'empty', detail: `The key works, but it can't see any account yet. In Merchant Center, open Settings, Access and services, and add ${merchant.email}.` };
    } catch (e) {
      if (stepFor(e) === 'register') return { state: 'refused', detail: 'Google wants this project registered with Merchant Center once first. The Merchant Center page in Research does it with you.' };
      return accountFault(e, 'Merchant Center', 'Merchant API', merchant.email);
    }
  },
};

// ── What is remembered ──

/** The setting's value, or the key file's contents, as a mark that can't be turned back. Kept to notice a changed key. */
function markOf(k: KeyDef, env: NodeJS.ProcessEnv, salt: string): string {
  const h = createHmac('sha256', salt);
  for (const n of k.settings) { const v = env[n]?.trim() ?? ''; h.update(`${n}\0${v}\0`); if (/CREDENTIALS/.test(n)) try { h.update(readFileSync(v)); } catch { h.update('none'); } }
  return h.digest('hex').slice(0, 24);
}
const used = (k: KeyDef, env: NodeJS.ProcessEnv): KeyDef => (k.fallback && !isSet(k, env) ? keyDef(k.fallback) : k);

function withStore<T>(dir: string, fn: (s: ResearchStore, salt: string) => T): T {
  const s = new ResearchStore(dir);
  try {
    s.db.prepare("INSERT OR IGNORE INTO key_check (id, mark, state, detail, checked_at) VALUES ('salt', ?, '', '', '')").run(randomBytes(16).toString('hex'));
    return fn(s, s.db.prepare("SELECT mark FROM key_check WHERE id = 'salt'").pluck().get() as string);
  } finally { s.close(); }
}

/** Every key with its last result. Nothing is asked of anyone: a result for a key that has since changed is dropped. */
export function keyRows(dataDir: string, env: NodeJS.ProcessEnv = process.env): KeyRow[] {
  return withStore(dataDir, (s, salt) => KEYS.map((k): KeyRow => {
    const u = used(k, env), shared = u === k ? null : u.name;
    const base = { id: k.id, name: k.name, use: k.use, cost: k.cost, settings: k.settings, required: !!k.required, get: k.get, getLabel: k.getLabel, hint: k.hint ?? null, example: k.example, shared };
    if (!isSet(u, env)) {
      const part = u.settings.filter(n => placeholderReason(env[n]) !== null), stand = part.some(n => ['placeholder', 'template'].includes(placeholderReason(env[n])!));
      const detail = shared ? `Uses the ${shared} key file, which is missing.` : part.length < u.settings.length ? `${part.join(' and ')} is missing.` : stand ? `${part.join(' and ')} still holds example text.` : 'Not set.';
      return { ...base, state: 'missing', detail, checkedAt: null, canCheck: false };
    }
    const fault = /CREDENTIALS/.test(u.settings[0]) ? fileFault(u.settings[0], env) : null;
    if (fault) return { ...base, state: 'refused', detail: fault, checkedAt: null, canCheck: false };
    const r = s.db.prepare('SELECT mark, state, detail, checked_at FROM key_check WHERE id = ?').get(k.id) as { mark: string; state: KeyState; detail: string; checked_at: string } | undefined;
    if (!r || r.mark !== markOf(u, env, salt)) return { ...base, state: 'unchecked', detail: 'Set, not checked yet.', checkedAt: null, canCheck: true };
    return { ...base, state: r.state, detail: r.detail, checkedAt: r.checked_at, canCheck: true };
  }));
}

const checking = new Map<string, Promise<void>>();
/** Asks one service, with one free call, whether the key works. Pressing twice asks once. */
export async function checkKey(dataDir: string, id: KeyId, d: CheckDeps = {}): Promise<KeyRow[]> {
  const env = d.env ?? process.env, k = KEYS.find(x => x.id === id); if (!k) throw new Error('No such key.');
  if (keyRows(dataDir, env).find(r => r.id === id)!.canCheck) {
    const at = `${dataDir}\0${id}`;
    if (!checking.has(at)) checking.set(at, (async () => {
      const mark = withStore(dataDir, (_, salt) => markOf(used(k, env), env, salt));
      let r: KeyResult;
      try { r = await CHECKS[id]({ env, f: d.fetcher ?? fetch, google: d.google === undefined ? googleFromEnv(env) : d.google, merchant: d.merchant === undefined ? merchantGoogle(env) : d.merchant }); } catch { r = { state: 'unknown', detail: 'The check itself went wrong.' }; }
      withStore(dataDir, s => s.db.prepare('INSERT OR REPLACE INTO key_check (id, mark, state, detail, checked_at) VALUES (?,?,?,?,?)').run(id, mark, r.state, r.detail, new Date().toISOString()));
    })().finally(() => checking.delete(at)));
    await checking.get(at);
  }
  return keyRows(dataDir, env);
}
