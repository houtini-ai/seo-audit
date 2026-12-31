/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * The rest of the HTML a crawl export is expected to hold, beyond what extract.ts already took: every
 * image with its attributes, the heading outline, how many titles and descriptions the page has, head
 * tags that ended up in the body, HTTP-header canonicals, meta refresh, a content fingerprint,
 * readability, insecure forms and placeholder text. One parse, no extra requests.
 */
import { createHash } from 'node:crypto';
import type { CheerioAPI } from '../vendor/cheerio.js';
import { shownAmounts, type Shown } from './amounts.js';

export const MAX_IMAGES_PER_PAGE = 300;
const MAX_HEADINGS = 80;

export interface PageImage {
  url: string;
  kind: 'img' | 'background';
  /** NULL = no alt attribute; '' = empty (decorative). */
  alt: string | null;
  width: string | null;
  height: string | null;
  loading: string | null;
  srcset: boolean;
  inContent: boolean;
  linked: boolean;
  position: number;
}

export interface PageDetail {
  titleCount: number;
  metaDescriptionCount: number;
  metaKeywords: string | null;
  h1Second: string | null;
  h2First: string | null;
  headings: { level: number; text: string }[];
  /** The tag's content attribute: "5; url=/new". */
  metaRefresh: string | null;
  relNextUrl: string | null;
  relPrevUrl: string | null;
  canonicalHttp: string | null;
  /** Tags Google only reads in <head> that the parser found in <body>: title, description, canonical, hreflang. */
  headTagsInBody: string[];
  /** Visible text as a percentage of the HTML. */
  textRatio: number | null;
  /** Fingerprint of the main text, or null when there is too little to compare. */
  contentHash: string | null;
  sentenceCount: number;
  /** Flesch reading ease. English pages only: the formula means nothing in other languages. */
  readingEase: number | null;
  iframeCount: number;
  insecureForms: number;
  placeholderText: boolean;
  /** Numbers the whole page shows, its header and side columns included. Null: too many to keep. */
  shown: Shown | null;
  images: PageImage[];
}

const ws = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** With fewer words than this two pages match by accident (empty categories, thin stubs). */
const MIN_HASH_WORDS = 50;
const MIN_READING_WORDS = 100;

const syllables = (word: string): number => {
  const w = word.toLowerCase().replace(/[^a-z]/g, '').replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  return Math.max(1, (w.match(/[aeiouy]{1,2}/g) ?? []).length);
};

/** Flesch reading ease, 0-100 (higher = easier); null when there is too little text to score. */
export function readingEase(passages: string[]): { sentences: number; score: number | null } {
  let sentences = 0, words = 0, syl = 0;
  for (const p of passages) {
    // One mark at a time: with "+", a long row of them that ends in a letter took hours to read.
    for (const s of p.split(/[.!?](?=\s|$)/)) {
      const tokens = s.match(/[A-Za-z][A-Za-z'’-]*/g);
      if (!tokens || tokens.length < 3) continue; // a label or a list crumb, not a sentence
      sentences++;
      words += tokens.length;
      for (const t of tokens) syl += syllables(t);
    }
  }
  if (words < MIN_READING_WORDS || !sentences) return { sentences, score: null };
  const score = 206.835 - 1.015 * (words / sentences) - 84.6 * (syl / words);
  return { sentences, score: Math.round(Math.min(100, Math.max(0, score))) };
}

/** The rel=canonical target of an HTTP Link header: `<https://x.com/a>; rel="canonical"`. */
export function canonicalFromLinkHeader(header: string | null | undefined, base: string): string | null {
  for (const part of (header ?? '').split(/,(?=\s*<)/)) {
    const m = /^\s*<([^>]*)>(.*)$/s.exec(part);
    if (!m || !/;\s*rel\s*=\s*(?:"[^"]*\bcanonical\b[^"]*"|canonical\b)/i.test(m[2])) continue;
    try { return new URL(m[1].trim(), base).toString(); } catch { return null; }
  }
  return null;
}

/** The URL a meta refresh sends visitors to, or null when it only reloads the page. */
export function refreshTarget(content: string | null | undefined, base: string): string | null {
  const m = /^\s*(?:[\d.]+\s*)?(?:[;,]\s*)?url\s*=\s*['"]?([^'"]+)/i.exec(content ?? '');
  if (!m) return null;
  try { return new URL(m[1].trim(), base).toString(); } catch { return null; }
}

/** Where lazy-loading scripts park the real address, leaving a data: placeholder in src. */
const LAZY_ATTRS = ['data-src', 'data-lazy-src', 'data-original', 'data-lazy'];

export function extractDetail(
  $: CheerioAPI,
  o: { html: string; pageUrl: string; docBase: string; lang: string | null; bodyText: string; mainText: string; passages: string[]; linkHeader?: string | null },
): PageDetail {
  const abs = (raw: string | undefined | null): string | null => {
    const v = (raw ?? '').trim();
    if (!v || /^(data|blob|javascript|about):/i.test(v)) return null;
    try { const u = new URL(v, o.docBase); return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null; } catch { return null; }
  };

  const images: PageImage[] = [];
  const inContent = (el: any): boolean => $(el).closest('main, article, figure').length > 0 && !$(el).closest('nav, footer').length;
  const linked = (el: any): boolean => $(el).closest('a[href]').length > 0;
  $('img').each((i, el) => {
    if (images.length >= MAX_IMAGES_PER_PAGE) return;
    const $e = $(el);
    // Lazy loaders leave a data: placeholder in src, in srcset or in both, so take the first real address.
    const sources = $e.closest('picture').find('source').toArray();
    const srcsets = [el, ...sources].flatMap(x => [$(x).attr('srcset'), $(x).attr('data-srcset')]).filter((x): x is string => !!x);
    const url = [$e.attr('src'), ...LAZY_ATTRS.map(a => $e.attr(a)), ...srcsets.map(x => x.trim().split(/\s+/)[0])].map(abs).find(Boolean);
    if (!url) return;
    const alt = $e.attr('alt');
    images.push({
      url, kind: 'img', alt: alt === undefined ? null : ws(alt).slice(0, 500),
      width: $e.attr('width')?.trim() || null, height: $e.attr('height')?.trim() || null,
      loading: $e.attr('loading')?.trim().toLowerCase() || null,
      srcset: srcsets.length > 0,
      inContent: inContent(el), linked: linked(el), position: i + 1,
    });
  });
  $('[style*="url("]').each((_, el) => {
    if (images.length >= MAX_IMAGES_PER_PAGE) return;
    const m = /background(?:-image)?\s*:(?:(?!background(?:-image)?\s*:)[^;])*url\(\s*['"]?([^'")]+)/i.exec($(el).attr('style') ?? '');
    const url = m ? abs(m[1]) : null;
    if (url) images.push({ url, kind: 'background', alt: null, width: null, height: null, loading: null, srcset: false, inContent: inContent(el), linked: linked(el), position: images.length + 1 });
  });

  const headings: PageDetail['headings'] = [];
  const byLevel: Record<number, string[]> = {};
  $('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const level = Number((el as { name?: string }).name?.[1]);
    const text = ws($(el).text()).slice(0, 300);
    (byLevel[level] ??= []).push(text);
    if (headings.length < MAX_HEADINGS) headings.push({ level, text });
  });

  // A <title> inside an inline SVG is the drawing's label, not the page's title.
  const titles = $('title').filter((_, el) => !$(el).closest('svg').length);
  const headTagsInBody: string[] = [];
  if (titles.filter((_, el) => $(el).closest('body').length > 0).length) headTagsInBody.push('title');
  if ($('body meta[name="description" i]').length) headTagsInBody.push('meta description');
  if ($('body link[rel="canonical" i]').length) headTagsInBody.push('canonical');
  if ($('body link[rel="alternate" i][hreflang]').length) headTagsInBody.push('hreflang');

  const reading = readingEase(o.passages);
  let insecureForms = 0;
  if (/^https:/i.test(o.pageUrl)) $('form[action]').each((_, el) => { if (/^http:\/\//i.test(($(el).attr('action') ?? '').trim())) insecureForms++; });

  return {
    titleCount: titles.length,
    metaDescriptionCount: $('meta[name="description" i]').length,
    metaKeywords: ws($('meta[name="keywords" i]').first().attr('content') ?? '').slice(0, 1000) || null,
    h1Second: byLevel[1]?.[1] || null,
    h2First: byLevel[2]?.[0] || null,
    headings,
    metaRefresh: $('meta[http-equiv="refresh" i]').first().attr('content')?.trim() || null,
    relNextUrl: abs($('link[rel="next" i]').first().attr('href')),
    relPrevUrl: abs($('link[rel="prev" i]').first().attr('href')),
    canonicalHttp: canonicalFromLinkHeader(o.linkHeader, o.docBase),
    headTagsInBody,
    textRatio: o.html.length ? Math.round((o.bodyText.length / o.html.length) * 1000) / 10 : null,
    contentHash: o.mainText.split(' ').length >= MIN_HASH_WORDS ? createHash('sha1').update(o.mainText.toLowerCase()).digest('hex') : null,
    sentenceCount: reading.sentences,
    readingEase: /^en\b/i.test(o.lang ?? '') ? reading.score : null,
    iframeCount: $('iframe').length,
    insecureForms,
    // Passages too: with no space between tags, the page's text joins a heading to the next word.
    placeholderText: /\blorem ipsum\b/i.test(o.bodyText) || o.passages.some(t => /\blorem ipsum\b/i.test(t)),
    shown: shownAmounts(o.bodyText),
    images,
  };
}
