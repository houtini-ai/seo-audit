/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/** Amounts written in a text, whatever its separators: "1.299,00", "1,299.00" and "1 299" are 1299, "45k" is 45000. */
export function amounts(s: string): number[] {
  const out: number[] = [];
  for (const m of s.matchAll(/(?<![\d.,])\d+(?:[.,'\u00a0\u202f ]\d{3})*(?:[.,]\d{1,2})?(?!\d)(\s?k\b)?/gi)) {
    const t = m[1] ? m[0].slice(0, -m[1].length) : m[0], dec = /[.,](\d{1,2})$/.exec(t), whole = (dec ? t.slice(0, -dec[0].length) : t).replace(/\D/g, '');
    out.push(Math.round(Number(`${whole}.${dec?.[1] ?? 0}`) * (m[1] ? 1000 : 1) * 100) / 100);
  }
  return out;
}
export const MONEY = /(?:[$£€¥]|\b(?:USD|GBP|EUR|AUD|CAD|NZD|CHF|SEK|NOK|DKK|PLN)\b)\s?\d|\d\s?(?:[£€]|(?:USD|GBP|EUR|AUD|CAD|kr|zł)\b)/i;
const MONEYS = new RegExp(`(?:${MONEY.source})[\\d.,]*`, 'gi');

/** What a page shows: every number on it, and the first prices as written. */
export interface Shown { numbers: number[]; prices: string[] }
const MOST = 600;
/** Null when the page holds more numbers than are kept: then nothing can be called missing from it. */
export function shownAmounts(text: string): Shown | null {
  const numbers = [...new Set(amounts(text))].filter(n => n > 0);
  return numbers.length > MOST ? null : { numbers, prices: [...new Set((text.match(MONEYS) ?? []).map(x => x.trim().replace(/(?<![.,])[.,]+$/, '')))].slice(0, 10) };
}
/** The number as written, without its pence, or with the pence in a separate smaller box. */
export const isShown = (s: Shown, n: number): boolean => s.numbers.some(x => Math.abs(x - n) < 0.011 || x === Math.floor(n) || x === Math.round(n) || x === Math.round(n * 100));
