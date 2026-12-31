/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Schema.org microdata (itemscope / itemprop) read into the shape JSON-LD has, so one set of rules
 * checks both. Addresses come out absolute, as a browser resolves them, and a `content` attribute wins
 * over the visible text, as Google reads it. RDFa is only counted (extract.ts hasRdfa).
 */
import type { CheerioAPI } from '../vendor/cheerio.js';

/** Items kept per page: a page listing more is a list, and its first items show the same template. */
const MAX_ITEMS = 300;
const MAX_VALUE = 500;
const VOCAB = /^https?:\/\/(?:www\.)?schema\.org\//i;

export function readMicrodata($: CheerioAPI, base: string): string[] {
  const abs = (raw: string | undefined): string | null => {
    const v = raw?.trim(); if (!v) return null;
    try { return new URL(v, base).toString(); } catch { return v; }
  };
  let items = 0, ids: Map<string, any> | null = null;
  const byId = (id: string): any => {
    if (!ids) { ids = new Map(); for (const x of $('[id]').toArray()) { const k = $(x).attr('id')!; if (!ids.has(k)) ids.set(k, x); } }
    return ids.get(id);
  };
  const text = (el: any): string => $(el).text().replace(/\s+/g, ' ').trim();
  const valueOf = (el: any): string | null => {
    const $e = $(el), content = $e.attr('content');
    if (content !== undefined) return content.trim();
    switch (el.name) {
      case 'a': case 'area': case 'link': return abs($e.attr('href'));
      case 'img': case 'audio': case 'embed': case 'iframe': case 'source': case 'track': case 'video': return abs($e.attr('src'));
      case 'object': return abs($e.attr('data'));
      case 'data': case 'meter': return $e.attr('value')?.trim() ?? text(el);
      case 'time': return $e.attr('datetime')?.trim() ?? text(el);
      default: return text(el);
    }
  };
  const read = (scope: any, path: Set<unknown>): Record<string, unknown> => {
    items++;
    const $s = $(scope), out: Record<string, unknown> = {};
    const types = ($s.attr('itemtype') ?? '').split(/\s+/).filter(t => VOCAB.test(t)).map(t => t.replace(VOCAB, ''));
    if (types.length) out['@type'] = types.length > 1 ? types : types[0];
    // Google takes a breadcrumb's link from itemid or from the href of the element that holds the item.
    const id = abs($s.attr('itemid') ?? $s.attr('href')); if (id) out['@id'] = id;
    const put = (names: string, v: unknown): void => {
      for (const k of names.split(/\s+/).filter(Boolean)) { const had = out[k]; if (Array.isArray(had)) had.push(v); else out[k] = had === undefined ? v : [had, v]; }
    };
    const walk = (el: any): void => {
      if (el.type !== 'tag') return;
      const prop = $(el).attr('itemprop'), nested = $(el).attr('itemscope') !== undefined;
      if (nested) { if (prop && items < MAX_ITEMS && !path.has(el)) put(prop, read(el, new Set([...path, el]))); return; }
      if (prop) { const v = valueOf(el); if (v !== null) put(prop, v.slice(0, MAX_VALUE)); }
      for (const c of el.children ?? []) walk(c);
    };
    for (const c of scope.children ?? []) walk(c);
    for (const ref of ($s.attr('itemref') ?? '').split(/\s+/).filter(Boolean)) {
      const el = byId(ref);
      if (el && !path.has(el)) walk(el);
    }
    return out;
  };
  const blocks: string[] = [];
  $('[itemscope][itemtype]').each((_, el) => {
    if (items >= MAX_ITEMS || $(el).attr('itemprop') !== undefined || !($(el).attr('itemtype') ?? '').split(/\s+/).some(t => VOCAB.test(t))) return;
    blocks.push(JSON.stringify({ '@context': 'https://schema.org', ...read(el, new Set([el])) }));
  });
  return blocks;
}
