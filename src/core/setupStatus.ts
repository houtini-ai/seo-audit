/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// What is configured on this machine, read locally (no network): the Search Console key file, the
// optional keys, the data dir and its properties, the job-runner mode. It reaches the model two
// ways: one line in the server instructions (the only text a model sees before its first call), and
// a block at the top of seo_audit_help, which every credentials error points to. Before this, a
// missing or placeholder key surfaced only on stderr or as the error of whichever tool hit it first.
import { existsSync, readFileSync } from 'node:fs';
import { dataForSeoCredentials, optionalSecret, placeholderReason } from './secrets.js';
import { listLocalProperties } from './webServer.js';
import { jobRunnerModeFromEnv } from './JobManager.js';

export interface SourceStatus { ok: boolean; detail: string; fix?: string }
export interface SetupStatus {
  gsc: SourceStatus & { clientEmail?: string };
  dataforseo: SourceStatus;
  majestic: SourceStatus;
  crux: SourceStatus;
  gemini: SourceStatus;
  dataDir: string;
  /** Search Console properties synced into a local database (isOwnedGscProperty). */
  properties: number;
  /** Other local databases: crawls and backlink / keyword lookups of sites that are not your properties. */
  otherDomains: number;
  runner: 'in-process' | 'external';
}

const GSC_FIX = 'Set GOOGLE_APPLICATION_CREDENTIALS to the path of a Google Cloud service-account JSON key, then add that key\'s client_email as a user on the property in Search Console (manual/getting-started.md, step 2).';

function gscStatus(env: NodeJS.ProcessEnv): SetupStatus['gsc'] {
  const raw = env.GOOGLE_APPLICATION_CREDENTIALS;
  const reason = placeholderReason(raw);
  if (reason === 'unset' || reason === 'empty') return { ok: false, detail: 'GOOGLE_APPLICATION_CREDENTIALS is not set', fix: GSC_FIX };
  if (reason) return { ok: false, detail: `GOOGLE_APPLICATION_CREDENTIALS looks like a placeholder (${raw})`, fix: GSC_FIX };
  const file = raw!.trim();
  if (!existsSync(file)) return { ok: false, detail: `the key file ${file} does not exist`, fix: GSC_FIX };
  try {
    const key = JSON.parse(readFileSync(file, 'utf8')) as { type?: string; client_email?: string };
    if (key.type !== 'service_account' || !key.client_email) return { ok: false, detail: `${file} is not a service-account key (no type "service_account" / client_email)`, fix: GSC_FIX };
    return { ok: true, detail: `service account ${key.client_email} (access to a property is checked by list_properties)`, clientEmail: key.client_email };
  } catch {
    return { ok: false, detail: `${file} is not readable JSON`, fix: GSC_FIX };
  }
}

const optional = (on: boolean, names: string, what: string, fix: string): SourceStatus =>
  on ? { ok: true, detail: `${names} set` } : { ok: false, detail: `${names} not set (or a placeholder): ${what} off`, fix };

export function setupStatus(dataDir: string, env: NodeJS.ProcessEnv = process.env): SetupStatus {
  let properties = 0, otherDomains = 0;
  try {
    const all = listLocalProperties(dataDir);
    properties = all.filter(p => p.gsc).length;
    otherDomains = all.length - properties;
  } catch { /* unreadable data dir */ }
  return {
    gsc: gscStatus(env),
    dataforseo: optional(!!dataForSeoCredentials(env), 'DATAFORSEO_USERNAME / DATAFORSEO_PASSWORD', 'the paid keyword, SERP, competitor and backlink tools are', 'Optional, paid: a DataForSEO account (manual/dataforseo.md).'),
    majestic: optional(!!optionalSecret('MAJESTIC_API_KEY', env), 'MAJESTIC_API_KEY', 'Trust Flow enrichment is', 'Optional, paid (manual/majestic.md).'),
    crux: optional(!!optionalSecret('CRUX_API_KEY', env), 'CRUX_API_KEY', 'real-user Core Web Vitals (sync_crux) are', 'Optional, free: a Google Cloud API key with the Chrome UX Report API (manual/getting-started.md, "CrUX key").'),
    gemini: optional(!!optionalSecret('GEMINI_API_KEY', env), 'GEMINI_API_KEY', 'checking facts on your pages against sources is', 'Optional: your own Gemini API key. On the free tier Google may use what is sent to improve its products; only text from public pages is sent.'),
    dataDir,
    properties,
    otherDomains,
    runner: jobRunnerModeFromEnv(env) === 'external' ? 'external' : 'in-process',
  };
}

const mark = (s: SourceStatus): string => (s.ok ? 'on' : 'OFF');

/** One line for the server instructions. */
export function setupStatusLine(s: SetupStatus): string {
  return `SETUP AT START: Search Console ${mark(s.gsc)}${s.gsc.ok ? '' : ` (${s.gsc.detail})`}; DataForSEO ${mark(s.dataforseo)}; Majestic ${mark(s.majestic)}; CrUX ${mark(s.crux)}; ${s.properties} Search Console propert${s.properties === 1 ? 'y' : 'ies'} with local data${s.otherDomains ? ` (plus ${s.otherDomains} other domain${s.otherDomains === 1 ? '' : 's'} from crawls or backlink lookups, not properties)` : ''}.`;
}

/** The block at the top of seo_audit_help. */
export function setupStatusText(s: SetupStatus): string {
  const row = (name: string, x: SourceStatus): string => `- **${name}: ${x.ok ? 'on' : 'off'}** - ${x.detail}.${x.ok || !x.fix ? '' : ` ${x.fix}`}`;
  return [
    '## Setup on this machine',
    row('Search Console', s.gsc),
    row('DataForSEO', s.dataforseo),
    row('Majestic', s.majestic),
    row('CrUX', s.crux),
    row('Gemini', s.gemini),
    `- **Merchant Center:** ${s.gsc.ok ? `uses the same service account. The dashboard's Merchant Center page (Research, By industry) finds the first missing step and says how to fix it. It needs: "Merchant API" turned on in the Google Cloud project; ${s.gsc.clientEmail} added in Merchant Center under Settings, Access and services; and a one-time registration there` : 'off: it needs the Search Console service account first'}. Read only.`,
    `- **Data:** ${s.properties} Search Console propert${s.properties === 1 ? 'y' : 'ies'} with local data in ${s.dataDir}${s.otherDomains ? `, plus ${s.otherDomains} other domain${s.otherDomains === 1 ? '' : 's'} (crawls or backlink lookups of sites that are not your properties)` : ''}.${s.properties ? '' : ' Run refresh_property for a property list_properties shows.'}`,
    `- **Jobs:** ${s.runner === 'external' ? 'queued for a separate seo-audit-runner process (SAC_JOB_RUNNER=external)' : 'run inside this server'}.`,
    s.gsc.ok ? '- Next: `list_properties` (free) confirms the service account can see your properties; an empty list means its email is not yet a user on them.' : '- Search Console is required for most of this tool; everything that needs it fails until it is set.',
    '',
  ].join('\n');
}
