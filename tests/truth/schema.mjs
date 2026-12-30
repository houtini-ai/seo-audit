/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Is our structured data verdict the one Google gives? Google's comes from URL Inspection, stored by inspect_urls.
// Reads only. A page we fault and Google passes is a likely false alarm, and fails the check. The other way round is
// listed with the date Google last looked: most are pages changed since. Merchant listing errors are left out: a
// check of their own covers them.   npm run test:truth:schema -- --only example.com
import { arg, open, properties } from './lib.mjs';
import { validateJsonLdColumn } from '../../dist/audit/schema-validate.js';

/** Google's inspection never mentions these, so its silence is not a pass. */
const UNSEEN = /^(?:SoftwareApplication|WebApplication|MobileApplication)$/;
const show = Number(arg('show') ?? 10), tally = { 'both fault it': 0, 'both pass it': 0, 'only Google faults it': 0, 'only we fault it': 0 };
const lines = { 'only Google faults it': [], 'only we fault it': [] };
for (const p of properties()) {
  const db = open(p.file);
  const micro = db.prepare('PRAGMA table_info(pages)').all().some(c => c.name === 'microdata') ? 'p.microdata' : 'NULL';
  const rows = db.prepare(`SELECT i.url_key u, i.rich_results r, i.last_crawl_time t, p.json_ld j, ${micro} m FROM url_inspection i JOIN pages p ON p.url_key = i.url_key WHERE p.status_code = 200 AND COALESCE(i.rich_results, '') != ''`).all();
  db.close();
  for (const r of rows) {
    const found = JSON.parse(r.r).detectedItems ?? [];
    const google = [...new Set(found.filter(d => d.richResultType !== 'Merchant listings').flatMap(d => (d.items ?? []).flatMap(i => (i.issues ?? []).filter(x => x.severity === 'ERROR').map(x => `${d.richResultType}: ${x.issueMessage}`))))];
    const ours = validateJsonLdColumn(r.j, r.m).filter(i => i.kind === 'required' && !UNSEEN.test(i.type ?? '')).map(i => i.detail);
    const k = google.length ? (ours.length ? 'both fault it' : 'only Google faults it') : ours.length ? 'only we fault it' : 'both pass it';
    tally[k]++; lines[k]?.push(`${(r.t ?? 'never').slice(0, 10)}  ${r.u}  ${(google.length ? google : ours).join('; ').slice(0, 160)}`);
  }
}
for (const [k, l] of Object.entries(lines)) if (l.length) console.log(`\n${k} (${l.length}), with the day Google last looked:\n  ${l.slice(0, show).join('\n  ')}${l.length > show ? `\n  and ${l.length - show} more: --show ${l.length}` : ''}`);
const n = Object.values(tally).reduce((a, b) => a + b, 0);
console.log(`\n${n} pages compared:`, tally);
if (!n) { console.log('Nothing to compare: inspect some URLs first.'); process.exit(1); }
process.exit(tally['only we fault it'] ? 1 : 0);
