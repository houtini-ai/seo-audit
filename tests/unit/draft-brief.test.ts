/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { expect, it } from 'vitest';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { buildDraftBrief } from '../../src/core/draftBrief.js';
import { dbPathFor } from '../../src/core/paths.js';
import { tmpDir } from './tmp.js';

// No search is stored for these pages, so nothing is scored and no model is needed.
const dir = tmpDir('brief'), site = 'sc-domain:shop.test', at = 'https://shop.test/returns';
const brief = async (text: string): Promise<string> => {
  const a = new AuditDatabase(dbPathFor(dir, site)); try { a.db.pragma('foreign_keys = OFF'); a.db.prepare('INSERT OR REPLACE INTO pages (crawl_id, url, url_key, status_code, body_chunks) VALUES (?,?,?,200,?)').run('c', at, at, JSON.stringify([{ heading: 'Returns', text }])); } finally { a.close(); }
  const r = await buildDraftBrief(dir, site, at); if ('error' in r) throw new Error(r.error); return r.brief;
};
it('a brief for a shop asks for the shop\'s own voice, and never for experience it does not claim', async () => {
  const b = await brief('Customers may return unworn items within thirty days of delivery. The color and size tags should still be attached, and a refund is issued once the parcel has been checked.');
  expect(b).toMatch(/match the voice samples/); expect(b).toMatch(/never say or suggest that the writer or the business has used, owned, tested/); expect(b).not.toMatch(/first-person|owns and uses|British/i);
});
it('says how to write when the page has nothing to copy from', async () => expect(await brief('Items may be returned within thirty days of delivery.')).toMatch(/write plainly, in the third person/));
