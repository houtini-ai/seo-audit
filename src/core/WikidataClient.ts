/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { SourceClient } from './sources/SourceClient.js';

/**
 * Minimal Wikidata client over the PUBLIC API (no auth): entity search + claims. Used by the 6d
 * entity layer. The queue, the long cache and the User-Agent come from SourceClient.
 */
const API = 'https://www.wikidata.org/w/api.php';

export class WikidataClient {
  constructor(private readonly sources: SourceClient) {}

  private getJson(url: string): Promise<any> { return this.sources.json('wikidata', url); }

  /** Best entity match for free text (e.g. an H1). Returns null if nothing matches. */
  async searchEntity(query: string, language = 'en'): Promise<{ id: string; label: string; description?: string } | null> {
    const q = query.trim();
    if (!q) return null;
    const url = `${API}?action=wbsearchentities&format=json&type=item&limit=1&language=${encodeURIComponent(language)}&uselang=${encodeURIComponent(language)}&search=${encodeURIComponent(q)}`;
    const j = await this.getJson(url);
    const hit = j?.search?.[0];
    return hit?.id ? { id: hit.id, label: hit.label ?? q, description: hit.description } : null;
  }

  /** Parent/whole entities of a QID: P279 (subclass of) + P361 (part of). */
  async relatedEntities(qid: string): Promise<{ related: string; relation: string }[]> {
    const out: { related: string; relation: string }[] = [];
    for (const [prop, relation] of [['P279', 'subclass_of'], ['P361', 'part_of']] as const) {
      const url = `${API}?action=wbgetclaims&format=json&entity=${qid}&property=${prop}`;
      const j = await this.getJson(url);
      for (const cl of j?.claims?.[prop] ?? []) {
        const id = cl?.mainsnak?.datavalue?.value?.id;
        if (id) out.push({ related: id, relation });
      }
    }
    return out;
  }
}
