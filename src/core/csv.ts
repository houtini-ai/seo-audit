/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// CSV writing for every export button. Pure, so a probe can test it without a browser.

const NUMERIC = /^[+-]?\d[\d,.]*%?$/;

/**
 * One quoted cell. Search queries, titles and URLs come from other people, and a spreadsheet runs a
 * cell that starts with = + - or @ as a formula (quoting doesn't stop it), so such text gets a leading
 * apostrophe. A signed number is left alone.
 */
export function csvCell(v: unknown): string {
  const s = String(v ?? '');
  const safe = typeof v === 'string' && /^\s*[=+\-@]/.test(s) && !NUMERIC.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const toCsv = (rows: unknown[][]): string => rows.map(r => r.map(csvCell).join(',')).join('\r\n');
