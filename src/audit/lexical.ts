/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Shared lexical primitives for the demand-clustering features (opportunities.ts,
 * contentArchitecture.ts). One copy so the stop-word list, tokenizer and the
 * Jaccard similarity used for greedy clustering can't drift between them.
 */
export const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'for', 'to', 'in', 'on', 'with', 'your', 'you', 'is', 'are', 'best', 'how', 'what', 'vs', 'why', 'can', 'my', 'i', 'it']);

/** Accents are ignored ("telefono" is "Teléfono"), and every script's letters count. */
export const fold = (s: string): string => (s || '').normalize('NFD').replace(/\p{M}+/gu, '').normalize('NFC').toLowerCase();
export const wordsOf = (s: string): string[] => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export const tokenize = (s: string): string[] => wordsOf(s).filter(t => t.length >= 2 && !STOP.has(t));

export const jaccard = (a: Set<string>, b: Set<string>): number => {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
};
