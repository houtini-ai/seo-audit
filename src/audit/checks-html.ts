/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Checks over the page detail crawls record from 1.2.0 on (pageDetail.ts): more than one title or
 * description, head tags that ended up in the body, conflicting canonicals, meta refresh, identical
 * pages, insecure forms and placeholder text. All deterministic; a crawl from before 1.2.0 says so
 * through `collected` instead of passing.
 */
import type { CheckContext, CheckDef, RawFinding } from './checks.js';
import { HTML_CT } from '../core/sql.js';
import { urlKey } from '../core/url-key.js';
import { refreshTarget } from '../core/pageDetail.js';

const rows = (c: CheckContext, sql: string, ...args: unknown[]): any[] => c.db.prepare(sql).all(...args);
const collected = (c: CheckContext): string | null =>
  c.db.prepare('SELECT 1 FROM pages WHERE title_count IS NOT NULL LIMIT 1').get() ? null
    : 'Crawls record this from 1.2.0 on. Re-crawl the property to check it.';
const hostForm = (c: CheckContext): 'apex' | 'www' | 'asis' => rows(c, 'SELECT host_form h FROM property_meta LIMIT 1')[0]?.h ?? 'asis';
const HTML200 = `status_code = 200 AND ${HTML_CT}`;
const IDX = `${HTML200} AND indexable = 1`;
/** Identical pages listed per finding. */
const LIST_CAP = 10;
/** Head tags that do nothing in the body. A stray title is reported by multiple-title when there are two. */
const HEAD_ONLY = ['canonical', 'hreflang'];

export const HTML_CHECKS: CheckDef[] = [
  {
    id: 'multiple-title', category: 'onpage', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global', collected,
    title: 'More than one title tag',
    fix: 'Leave one <title> in the head. With two, Google picks for itself, and the one you wrote may not be the one shown. It usually means the theme and an SEO plugin both print a title.',
    run: (c) => rows(c, `SELECT url_key k, title, title_count n FROM pages WHERE ${IDX} AND title_count > 1`).map(r => ({ urlKey: r.k, evidence: { titleTags: r.n, title: r.title } })),
  },
  {
    id: 'multiple-meta-description', category: 'onpage', severity: 'low', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global', collected,
    title: 'More than one meta description',
    fix: 'Leave one meta description. It usually means the theme and an SEO plugin both print one.',
    run: (c) => rows(c, `SELECT url_key k, meta_description d, meta_description_count n FROM pages WHERE ${IDX} AND meta_description_count > 1`).map(r => ({ urlKey: r.k, evidence: { descriptionTags: r.n, metaDescription: r.d } })),
  },
  {
    id: 'head-tag-in-body', category: 'indexation', severity: 'high', labels: ['D'], certainty: 0.9, effortBase: 3, fixType: 'global', collected,
    title: 'Canonical or hreflang ended up outside the head',
    fix: 'Google only reads canonical and hreflang tags in the <head>. Something before them that is not allowed there (an <img>, a <div>, an iframe from a tag manager) closes the head early, and everything after it lands in the body. Move that element into the body, below the tags.',
    run: (c) => rows(c, `SELECT url_key k, head_tags_in_body t FROM pages WHERE ${HTML200} AND COALESCE(head_tags_in_body, '') <> ''`)
      .map(r => ({ k: r.k as string, tags: String(r.t).split(', ').filter(t => HEAD_ONLY.includes(t)) }))
      .filter(r => r.tags.length).map(r => ({ urlKey: r.k, evidence: { tagsInBody: r.tags.join(', ') } })),
  },
  {
    id: 'canonical-header-conflict', category: 'indexation', severity: 'high', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global', collected,
    title: 'The HTTP header and the page name different canonicals',
    fix: 'The Link header and the canonical tag point to different addresses, so Google may ignore both. Keep one of them, or make them match.',
    run: (c) => rows(c, `SELECT url_key k, canonical_key ck, canonical_url html, canonical_http http FROM pages WHERE ${HTML200} AND canonical_http IS NOT NULL AND canonical_key IS NOT NULL`)
      .filter(r => urlKey(r.http, { hostForm: hostForm(c) }) !== r.ck).map(r => ({ urlKey: r.k, evidence: { canonicalTag: r.html, canonicalHeader: r.http } })),
  },
  {
    id: 'meta-refresh-redirect', category: 'crawlability', severity: 'med', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'per-page', collected,
    title: 'Page redirects with a meta refresh',
    fix: 'Replace the meta refresh with a 301 redirect on the server. Google follows an instant meta refresh as a redirect, but it is slower for visitors, and a delayed one can leave the old page in the index.',
    run: (c) => rows(c, `SELECT url_key k, url, meta_refresh m FROM pages WHERE ${HTML200} AND meta_refresh IS NOT NULL`)
      .map(r => ({ k: r.k as string, m: r.m as string, to: refreshTarget(r.m, r.url) }))
      .filter(r => r.to && urlKey(r.to, { hostForm: hostForm(c) }) !== r.k).map(r => ({ urlKey: r.k, evidence: { redirectsTo: r.to, metaRefresh: r.m } })),
  },
  {
    id: 'exact-duplicate-content', category: 'content', severity: 'med', labels: ['D'], certainty: 0.9, effortBase: 3, fixType: 'per-page', collected,
    title: 'Pages with identical main text',
    fix: 'These pages carry the same main text word for word and each asks to be indexed. Keep the one that earns the clicks: redirect the others to it, or point their canonical at it. If they are meant to differ, write what makes them different.',
    // One finding per group, on the page with the most internal links; the rest are in the evidence.
    run: (c) => {
      const groups = new Map<string, string[]>();
      for (const r of rows(c, `SELECT content_hash h, url_key k FROM pages WHERE ${IDX} AND content_hash IS NOT NULL ORDER BY COALESCE(inlink_count, 0) DESC, url_key`)) {
        const g = groups.get(r.h); if (g) g.push(r.k); else groups.set(r.h, [r.k]);
      }
      const out: RawFinding[] = [];
      for (const [first, ...rest] of groups.values()) if (rest.length) out.push({ urlKey: first, evidence: { identicalPages: rest.length + 1, others: rest.slice(0, LIST_CAP), ...(rest.length > LIST_CAP ? { othersNotListed: rest.length - LIST_CAP } : {}), example: rest[0] } });
      return out;
    },
  },
  {
    id: 'insecure-form', category: 'security', severity: 'high', labels: ['D'], certainty: 1, effortBase: 1, fixType: 'global', collected,
    title: 'Form sends data over http',
    fix: 'Change the form action to https. Browsers warn visitors before they submit it, and what they type travels unencrypted.',
    run: (c) => rows(c, `SELECT url_key k, insecure_forms n FROM pages WHERE ${HTML200} AND insecure_forms > 0`).map(r => ({ urlKey: r.k, evidence: { insecureForms: r.n } })),
  },
  {
    id: 'placeholder-text', category: 'content', severity: 'med', labels: ['D'], certainty: 0.9, effortBase: 1, fixType: 'per-page', collected,
    title: 'Placeholder text left on the page',
    fix: 'The page still contains "lorem ipsum" filler. Replace it, or take the page out of the index until it is finished.',
    run: (c) => rows(c, `SELECT url_key k, word_count w FROM pages WHERE ${IDX} AND placeholder_text = 1`).map(r => ({ urlKey: r.k, evidence: { words: r.w } })),
  },
];
