/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */
import type Database from 'better-sqlite3';

/**
 * Results that are measured again and again but whose own table holds only the newest one. Every reading
 * is also kept here, by triggers, so no writer can forget to. Personal details (a prospect's email) stay
 * out: they are looked up when needed, not archived.
 */
interface Kept { kind: string; table: string; key: string; at: string; fields: string[]; json?: string[] }
export const KEPT: Kept[] = [
  { kind: 'AI agent readiness', table: 'agent_readiness', key: 'origin', at: 'checked_at', fields: ['score', 'level'], json: ['by_category', 'checks', 'bots'] },
  { kind: 'Page speed test', table: 'page_cwv', key: "url_key || CASE for_mobile WHEN 0 THEN ' (desktop)' ELSE ' (phone)' END", at: 'fetched_at', fields: ['performance', 'lcp_ms', 'cls', 'tbt_ms'] },
  { kind: 'Links to a page', table: 'page_backlinks', key: 'url_key', at: 'fetched_at', fields: ['backlinks', 'referring_domains', 'dofollow', 'status_code'] },
  { kind: 'Link prospect', table: 'link_prospects', key: 'domain', at: 'fetched_at', fields: ['intersections', 'domain_trust', 'spam_score', 'dofollow', 'trust_flow'], json: ['linked_targets'] },
  { kind: 'Similar pages', table: 'near_duplicates', key: "url_key_a || ' + ' || url_key_b", at: 'computed_at', fields: ['similarity'] },
  { kind: 'Page after scripts ran', table: 'render_audit', key: 'url_key', at: 'rendered_at', fields: ['raw_word_count', 'rendered_word_count', 'raw_internal_links', 'rendered_internal_links', 'title_changed', 'canonical_changed'] },
  { kind: 'Content studied', table: 'recon_page', key: "url_key || ' for ' || COALESCE(query, '')", at: 'researched_at', fields: ['verdict', 'organic_rank', 'gsc_position', 'gsc_impressions', 'aio_present', 'aio_cites_us', 'video_present'] },
];
const NEWS = 'News lookup', LIVE = 'Live address check';
export const HISTORY_KINDS = [...KEPT.map(k => k.kind), NEWS, LIVE];

/** The table and its triggers. Only ever adds: what a table holds when this first runs is its first reading. */
export function ensureResultHistory(db: Database.Database): void {
  const made = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'result_history'`).get();
  if (!made) db.exec(`CREATE TABLE IF NOT EXISTS result_history (
    kind TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL,   -- what was measured, of what, and when
    data TEXT NOT NULL,                                        -- JSON of the reading
    PRIMARY KEY (kind, key, at)
  ) WITHOUT ROWID`);
  const have = new Set(db.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'keep_%'`).pluck().all() as string[]);
  for (const k of KEPT) {
    if (have.has(`keep_${k.table}_ins`) && have.has(`keep_${k.table}_upd`)) continue;
    const row = (p: string): { key: string; at: string; all: string } => {
      const col = (c: string): string => `${p}${c}`;
      const key = k.key.replace(/\b(url_key_a|url_key_b|url_key|for_mobile|origin|domain|query)\b/g, m => col(m));
      const data = [...k.fields.map(f => `'${f}', ${col(f)}`), ...(k.json ?? []).map(f => `'${f}', CASE WHEN json_valid(${col(f)}) THEN json(${col(f)}) END`)].join(', ');
      const at = `COALESCE(${col(k.at)}, datetime('now'))`;
      return { key, at, all: `'${k.kind}', ${key}, ${at}, json_object(${data})` };
    };
    const put = `INTO result_history (kind, key, at, data)`, now = row('NEW.');
    // Delete, then insert: inside a trigger the writer's own conflict rule replaces OR REPLACE, so a second
    // write in the same second would fail the write itself.
    const keep = `DELETE FROM result_history WHERE kind = '${k.kind}' AND key = ${now.key} AND at = ${now.at}; INSERT ${put} VALUES (${now.all});`;
    db.transaction(() => {
      for (const [n, when] of [['ins', 'INSERT'], ['upd', 'UPDATE']]) db.exec(`CREATE TRIGGER IF NOT EXISTS keep_${k.table}_${n} AFTER ${when} ON ${k.table} BEGIN ${keep} END`);
      db.exec(`INSERT OR REPLACE ${put} SELECT ${row('').all} FROM ${k.table}`);
    })();
  }
}

/** A lookup made on the dashboard that has no table of its own. Never fails the lookup it records. */
export function keepLookup(db: Database.Database, kind: typeof NEWS | typeof LIVE, key: string, data: unknown): void {
  try { db.prepare(`INSERT OR REPLACE INTO result_history (kind, key, at, data) VALUES (?, ?, datetime('now'), ?)`).run(kind, key, JSON.stringify(data)); }
  catch (e) { console.error(`[history] ${kind} not saved: ${e instanceof Error ? e.message : String(e)}`); }
}

export interface Reading<T> { at: string; data: T }
/** Newest first. */
export function readings<T>(db: Database.Database, kind: string, key?: string, limit = 50): Reading<T>[] {
  const l = db.prepare(`SELECT at, data FROM result_history WHERE kind = ? ${key == null ? '' : 'AND key = ?'} ORDER BY at DESC LIMIT ?`).all(...(key == null ? [kind, limit] : [kind, key, limit])) as { at: string; data: string }[];
  return l.map(r => ({ at: r.at, data: JSON.parse(r.data) as T }));
}
