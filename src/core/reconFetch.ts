/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { guardedFetch } from './guardedFetch.js';
import { readCapped, MAX_HTML_BYTES } from './cappedBody.js';
import { decodeHtmlBody } from './extract.js';
import { extractSafely } from './extractSafely.js';

/**
 * Owned-page access path for content recon: fetch one of OUR pages live and run the
 * crawler's own extractor. Owned content goes through the crawler (this), never a
 * third-party scraper; competitor pages go through reconResearch's browser-profile fetch.
 */
export interface OwnPageView {
  url: string;
  status: number;
  title: string | null;
  h1: string | null;
  wordCount: number;
  headings: { level: number; heading: string; chars: number }[];
  fulltextLower: string;                 // headings + body joined, lowercased (for coverage probes)
  jsonLdTypes: string[];
  hasProductOrReview: boolean;
  dateModified: string | null;
  datePublished: string | null;
}

export async function fetchOwnPage(url: string, hostForm: 'apex' | 'www' | 'asis' = 'asis', timeoutMs = 20000): Promise<OwnPageView> {
  const host = new URL(url).hostname.replace(/^www\./, '');
  const { res } = await guardedFetch(url, {
    ownHost: host,
    headers: { 'user-agent': 'seo-audit-console recon (+https://github.com/houtini-ai/seo-audit)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const html = decodeHtmlBody((await readCapped(res, MAX_HTML_BYTES)).buf, res.headers.get('content-type'));
  const ex = await extractSafely(html, url, host, { hostForm }, res.headers.get('x-robots-tag'));

  const chunks = ex.bodyChunks ?? [];
  const fulltextLower = chunks.map(c => `${c.heading} ${c.text}`).join(' ').toLowerCase();

  // jsonLd is a JSON *string* (array of raw blocks) — parse ONCE, then each block (itself a
  // JSON string or object) may carry an @graph. (Build lesson: don't iterate the raw string.)
  const types = new Set<string>();
  let dateModified: string | null = null, datePublished: string | null = null;
  try {
    const blocks = ex.jsonLd ? JSON.parse(ex.jsonLd) : [];
    for (const block of blocks) {
      const obj = typeof block === 'string' ? JSON.parse(block) : block;
      for (const node of (obj['@graph'] ?? [obj])) {
        const t = node['@type'];
        (Array.isArray(t) ? t : [t]).forEach((x: string) => x && types.add(x));
        if (node.dateModified && !dateModified) dateModified = String(node.dateModified).slice(0, 10);
        if (node.datePublished && !datePublished) datePublished = String(node.datePublished).slice(0, 10);
      }
    }
  } catch { /* malformed JSON-LD — leave types empty rather than throw */ }

  return {
    url,
    status: res.status,
    title: ex.title,
    h1: ex.h1,
    wordCount: ex.wordCount ?? fulltextLower.split(/\s+/).length,
    headings: chunks.filter(c => c.heading).map(c => ({ level: c.level, heading: c.heading, chars: c.text.length })),
    fulltextLower,
    jsonLdTypes: [...types],
    hasProductOrReview: types.has('Product') || types.has('Review') || types.has('AggregateRating'),
    dateModified,
    datePublished,
  };
}

/** Which of these terms does the page text actually contain? Powers the coverage-gap probe. */
export function coverageProbe(fulltextLower: string, terms: string[]): { term: string; present: boolean }[] {
  return terms.map(t => ({ term: t, present: fulltextLower.includes(t.toLowerCase()) }));
}
