/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';
import { readSections, sectionMatcher, sectionsFromFolders, type Section } from './segments.js';

/** A site's sections: the user's own, else its biggest folders. */
export function siteSections(db: Database.Database): { sections: Section[]; own: boolean } {
  const mine = db.prepare('SELECT name, patterns FROM site_section ORDER BY rowid').all() as { name: string; patterns: string }[];
  if (mine.length) return { sections: mine.map(s => ({ name: s.name, patterns: JSON.parse(s.patterns) as string[] })), own: true };
  return { sections: sectionsFromFolders(db.prepare('SELECT url_key FROM pages WHERE is_internal IS NOT 0').pluck().all() as string[]), own: false };
}
/** No text: back to the site's folders. */
export function saveSections(db: Database.Database, text: string): number {
  const l = readSections(text), put = db.prepare('INSERT INTO site_section (name, patterns) VALUES (?, ?)');
  db.transaction(() => { db.prepare('DELETE FROM site_section').run(); for (const s of l) put.run(s.name, JSON.stringify(s.patterns)); })();
  return l.length;
}
/** Lets SQL on this connection ask "is this address in the section?", as in_section(url). */
export function useSection(db: Database.Database, name: string | null | undefined): boolean {
  if (!name) return false;
  const { sections } = siteSections(db);
  if (!sections.some(s => s.name === name)) throw new Error(`There is no section called "${String(name).slice(0, 60)}".`);
  const of = sectionMatcher(sections);
  db.function('in_section', { deterministic: true }, (u: unknown) => (typeof u === 'string' && of(u) === name ? 1 : 0));
  return true;
}
