/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import Database from 'better-sqlite3';
import { useWal } from '../wal.js';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { SerpPage } from './serp.js';

/**
 * Research data, in `_research.db`: saved results, the Google results pages behind them, and keyword
 * lists. One file for the console, not one per property: research covers sites the user doesn't own.
 */
export const RESEARCH_DB = '_research.db';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS research_result (
    id INTEGER PRIMARY KEY, view TEXT NOT NULL, input_key TEXT NOT NULL, title TEXT NOT NULL,
    input TEXT NOT NULL, payload TEXT NOT NULL, cost_usd REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
    UNIQUE (view, input_key)
  );
  CREATE TABLE IF NOT EXISTS research_serp (
    keyword TEXT NOT NULL, location_code INTEGER NOT NULL, language_code TEXT NOT NULL, depth INTEGER NOT NULL,
    complete INTEGER NOT NULL,       -- 1 = AI Overview loaded; altered pages are always repaired
    fetched_at TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (keyword, location_code, language_code, depth, complete)
  );
  CREATE TABLE IF NOT EXISTS research_list (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, site_url TEXT, location_code INTEGER NOT NULL, language_code TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    grouped_by TEXT, grouped_at TEXT  -- 'words' | 'google-3' | 'google-4'; NULL = never grouped
  );
  CREATE TABLE IF NOT EXISTS research_cluster (
    id INTEGER PRIMARY KEY, list_id INTEGER NOT NULL REFERENCES research_list(id) ON DELETE CASCADE, name TEXT NOT NULL,
    page TEXT,                        -- the page that should answer it; NULL = a new page
    page_basis TEXT NOT NULL          -- 'ranking' | 'closest' | 'new' | 'yours' (the user's choice)
  );
  CREATE TABLE IF NOT EXISTS research_keyword (
    list_id INTEGER NOT NULL REFERENCES research_list(id) ON DELETE CASCADE, keyword TEXT NOT NULL,
    cluster_id INTEGER REFERENCES research_cluster(id) ON DELETE SET NULL,
    volume INTEGER, difficulty INTEGER, cpc REAL, intent TEXT, measured_at TEXT,
    tags TEXT NOT NULL DEFAULT '[]', added_at TEXT NOT NULL,
    PRIMARY KEY (list_id, keyword)
  );
  CREATE TABLE IF NOT EXISTS research_gap (  -- what a paid look at AI answers left to act on; read by the queue
    id INTEGER PRIMARY KEY, site_url TEXT NOT NULL, view TEXT NOT NULL, ask TEXT NOT NULL, query TEXT NOT NULL,
    data TEXT NOT NULL, found_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS research_gap_site ON research_gap (site_url);
  CREATE TABLE IF NOT EXISTS research_baseline (location_code INTEGER PRIMARY KEY, read_at TEXT NOT NULL, searches INTEGER NOT NULL, sites TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS outreach_list (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS outreach_contact (
    id INTEGER PRIMARY KEY, list_id INTEGER NOT NULL REFERENCES outreach_list(id) ON DELETE CASCADE, key TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
    link TEXT, contact TEXT, why TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'To contact', note TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL,
    UNIQUE (list_id, key)
  );
  CREATE TABLE IF NOT EXISTS outreach_never (key TEXT PRIMARY KEY, name TEXT NOT NULL, added_at TEXT NOT NULL);  -- people who must not be contacted, whatever list they turn up in
  CREATE TABLE IF NOT EXISTS indexnow_key (site_url TEXT PRIMARY KEY, key TEXT NOT NULL);  -- public by design: the site serves it as a file
  CREATE TABLE IF NOT EXISTS key_check (id TEXT PRIMARY KEY, mark TEXT NOT NULL, state TEXT NOT NULL, detail TEXT NOT NULL, checked_at TEXT NOT NULL);  -- the last check of each key. mark is a salted hash, never the key
  CREATE TABLE IF NOT EXISTS passage_score (key BLOB PRIMARY KEY, score REAL NOT NULL, used_day INTEGER NOT NULL) WITHOUT ROWID;  -- what the small model made of a passage: the same every time
  CREATE TABLE IF NOT EXISTS text_vector (key BLOB PRIMARY KEY, vector BLOB NOT NULL, used_day INTEGER NOT NULL) WITHOUT ROWID;  -- and what it made of a whole text
  CREATE TABLE IF NOT EXISTS indexnow_sent (site_url TEXT NOT NULL, url TEXT NOT NULL, sent_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS indexing_sent (url TEXT NOT NULL, type TEXT NOT NULL, sent_at TEXT NOT NULL, day TEXT NOT NULL);  -- job pages Google was told about; day is California's, which is how Google counts
  CREATE TABLE IF NOT EXISTS google_links (id INTEGER PRIMARY KEY, site_url TEXT NOT NULL, kind TEXT NOT NULL, taken_at TEXT NOT NULL);  -- links exports the user added from Search Console
  CREATE TABLE IF NOT EXISTS google_link (import_id INTEGER NOT NULL REFERENCES google_links(id) ON DELETE CASCADE, at TEXT NOT NULL, date TEXT, a INTEGER, b INTEGER, PRIMARY KEY (import_id, at)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS chart_note (id INTEGER PRIMARY KEY, site_url TEXT NOT NULL, date TEXT NOT NULL, text TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS story_alert (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, ask TEXT NOT NULL, every TEXT NOT NULL, webhook TEXT NOT NULL,
    next_at TEXT NOT NULL, last_at TEXT, last_result TEXT, seen TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS site_schedule (  -- sites refreshed by themselves; job_id is set while one is running
    site_url TEXT PRIMARY KEY, every TEXT NOT NULL, day INTEGER NOT NULL, webhook TEXT, next_at TEXT NOT NULL, last_at TEXT, last_result TEXT, job_id TEXT, tries INTEGER NOT NULL DEFAULT 0
  );`;

export interface SavedResult { id: number; view: string; title: string; createdAt: string; costUsd: number }
export interface KeywordMetrics { volume: number | null; difficulty: number | null; cpc: number | null; intent: string | null }
export interface ListRow { id: number; name: string; siteUrl: string | null; locationCode: number; languageCode: string; createdAt: string; updatedAt: string; groupedBy: string | null; groupedAt: string | null }

export class ResearchStore {
  readonly db: Database.Database;
  constructor(dataDir: string) {
    this.db = new Database(path.join(dataDir, RESEARCH_DB));
    useWal(this.db);
    this.db.pragma('busy_timeout = 5000');
    this.db.pragma('foreign_keys = ON');
    this.db.exec(SCHEMA);
    if (!(this.db.pragma('table_info(outreach_contact)') as { name: string }[]).some(c => c.name === 'contacted_at')) try { this.db.exec('ALTER TABLE outreach_contact ADD COLUMN contacted_at TEXT'); } catch { /* another program just added it */ }
  }
  static exists = (dataDir: string): boolean => existsSync(path.join(dataDir, RESEARCH_DB));
  close(): void { this.db.close(); }

  // ── Results ──
  /** One saved result per question: asking again replaces it. */
  saveResult(view: string, inputKey: string, title: string, input: unknown, payload: unknown, costUsd: number): number {
    return (this.db.prepare(`INSERT INTO research_result (view, input_key, title, input, payload, cost_usd, created_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(view, input_key) DO UPDATE SET title=excluded.title, input=excluded.input, payload=excluded.payload, cost_usd=excluded.cost_usd, created_at=excluded.created_at RETURNING id`)
      .get(view, inputKey, title, JSON.stringify(input), JSON.stringify(payload), costUsd, new Date().toISOString()) as { id: number }).id;
  }
  findResult(view: string, inputKey: string): SavedResult | null {
    return (this.db.prepare(`SELECT id, view, title, created_at createdAt, cost_usd costUsd FROM research_result WHERE view = ? AND input_key = ?`).get(view, inputKey) as SavedResult | undefined) ?? null;
  }
  result(id: number): (SavedResult & { input: any; payload: any }) | null {
    const r = this.db.prepare(`SELECT id, view, title, created_at createdAt, cost_usd costUsd, input, payload FROM research_result WHERE id = ?`).get(id) as (SavedResult & { input: string; payload: string }) | undefined;
    return r ? { ...r, input: JSON.parse(r.input), payload: JSON.parse(r.payload) } : null;
  }
  recent(limit = 30): SavedResult[] {
    return this.db.prepare(`SELECT id, view, title, created_at createdAt, cost_usd costUsd FROM research_result ORDER BY created_at DESC LIMIT ?`).all(limit) as SavedResult[];
  }
  deleteResult(id: number): boolean { return this.db.prepare('DELETE FROM research_result WHERE id = ?').run(id).changes > 0; }

  // ── Passage scores ──
  /** Worked out before, in any report. Kept for 90 days after they were last wanted. */
  private remembered<T>(table: 'passage_score' | 'text_vector', col: 'score' | 'vector', keys: Buffer[]): (T | null)[] {
    const day = Math.floor(Date.now() / 86400000), get = this.db.prepare(`SELECT ${col} v, used_day d FROM ${table} WHERE key = ?`), used = this.db.prepare(`UPDATE ${table} SET used_day = ? WHERE key = ?`);
    const old: Buffer[] = [], out = keys.map(k => { const r = get.get(k) as { v: T; d: number } | undefined; if (r && r.d < day - 7) old.push(k); return r?.v ?? null; });
    if (old.length) this.db.transaction(() => { for (const k of old) used.run(day, k); })();
    return out;
  }
  scores = (keys: Buffer[]): (number | null)[] => this.remembered<number>('passage_score', 'score', keys);
  vectors = (keys: Buffer[]): (Float32Array | null)[] => this.remembered<Buffer>('text_vector', 'vector', keys).map(b => (b ? new Float32Array(new Uint8Array(b).buffer) : null));
  private remember(table: 'passage_score' | 'text_vector', list: [Buffer, number | Buffer][]): void {
    const day = Math.floor(Date.now() / 86400000), put = this.db.prepare(`INSERT OR REPLACE INTO ${table} VALUES (?,?,?)`);
    this.db.transaction(() => { for (const [k, v] of list) put.run(k, v, day); })();
  }
  saveScores(list: [Buffer, number][]): void { this.remember('passage_score', list); }
  saveVectors(list: [Buffer, Float32Array][]): void { this.remember('text_vector', list.map(([k, v]) => [k, Buffer.from(v.buffer, v.byteOffset, v.byteLength)])); }
  forgetOldScores(): void { for (const t of ['passage_score', 'text_vector']) this.db.prepare(`DELETE FROM ${t} WHERE used_day < ?`).run(Math.floor(Date.now() / 86400000) - 90); }

  // ── Google results pages ──
  /** `at`: when Google was read. An older reading never replaces a newer one. */
  saveSerp(k: SerpKey, data: unknown, at = new Date().toISOString()): void {
    this.db.prepare(`INSERT INTO research_serp (keyword, location_code, language_code, depth, complete, fetched_at, data) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(keyword, location_code, language_code, depth, complete) DO UPDATE SET fetched_at = excluded.fetched_at, data = excluded.data WHERE excluded.fetched_at >= fetched_at`)
      .run(k.keyword, k.locationCode, k.languageCode, k.depth, k.complete ? 1 : 0, at, JSON.stringify(data));
  }
  /** The newest stored page at least this deep and this complete, no older than maxAgeDays. */
  serp<T>(k: SerpKey, maxAgeDays: number): { fetchedAt: string; data: T } | null {
    const r = this.db.prepare(`SELECT fetched_at, data FROM research_serp WHERE keyword = ? AND location_code = ? AND language_code = ? AND depth >= ? AND complete >= ? AND fetched_at >= ? ORDER BY fetched_at DESC LIMIT 1`)
      .get(k.keyword, k.locationCode, k.languageCode, k.depth, k.complete ? 1 : 0, new Date(Date.now() - maxAgeDays * 86400000).toISOString()) as { fetched_at: string; data: string } | undefined;
    return r ? { fetchedAt: r.fetched_at, data: JSON.parse(r.data) as T } : null;
  }

  /** What ordinary searches show in a country, by site: how many of them each site came up in. */
  /** Sites named in the AI Overviews held here, by how many answers name them. */
  aiSources(): { answers: number; hosts: Map<string, number> } {
    const hosts = new Map<string, number>(), seen = new Set<string>(); let answers = 0;
    for (const r of this.db.prepare('SELECT keyword k, location_code l, data FROM research_serp WHERE complete = 1 ORDER BY fetched_at DESC').iterate() as Iterable<{ k: string; l: number; data: string }>) {
      if (seen.has(`${r.k}|${r.l}`)) continue; // one search counts once, by its latest answer
      seen.add(`${r.k}|${r.l}`);
      const named = new Set(((JSON.parse(r.data) as SerpPage).ai?.sources ?? []).map(c => c.host?.replace(/^www\./, '')).filter((x): x is string => !!x));
      if (!named.size) continue; // no answer, or its sources did not come back
      answers++;
      for (const h of named) hosts.set(h, (hosts.get(h) ?? 0) + 1);
    }
    return { answers, hosts };
  }
  baseline(locationCode: number, maxAgeDays: number): { at: string; searches: number; sites: Record<string, number> } | null {
    const r = this.db.prepare('SELECT read_at at, searches, sites FROM research_baseline WHERE location_code = ? AND read_at >= ?').get(locationCode, new Date(Date.now() - maxAgeDays * 86400000).toISOString()) as { at: string; searches: number; sites: string } | undefined;
    return r ? { ...r, sites: JSON.parse(r.sites) as Record<string, number> } : null;
  }
  saveBaseline(locationCode: number, searches: number, sites: Record<string, number>): void {
    this.db.prepare('INSERT OR REPLACE INTO research_baseline (location_code, read_at, searches, sites) VALUES (?,?,?,?)').run(locationCode, new Date().toISOString(), searches, JSON.stringify(sites));
  }
  ofView(view: string): SavedResult[] {
    return this.db.prepare('SELECT id, view, title, created_at createdAt, cost_usd costUsd FROM research_result WHERE view = ? ORDER BY created_at DESC LIMIT 100').all(view) as SavedResult[];
  }

  // ── Gaps found in AI answers ──
  /** Asking the same thing again replaces what it found before, also when it now finds nothing. */
  saveGaps(siteUrl: string, view: string, ask: string, gaps: (object & { query: string })[]): void {
    const put = this.db.prepare('INSERT INTO research_gap (site_url, view, ask, query, data, found_at) VALUES (?,?,?,?,?,?)'), now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM research_gap WHERE site_url = ? AND view = ? AND ask = ?').run(siteUrl, view, ask);
      for (const g of gaps) put.run(siteUrl, view, ask, g.query, JSON.stringify(g), now);
    })();
  }
  gaps<T>(siteUrl: string): (T & { foundAt: string; view: string })[] {
    return (this.db.prepare('SELECT view, data, found_at FROM research_gap WHERE site_url = ? ORDER BY found_at DESC, id').all(siteUrl) as { view: string; data: string; found_at: string }[]).map(r => ({ ...JSON.parse(r.data) as T, foundAt: r.found_at, view: r.view }));
  }

  // ── Lists ──
  lists(): (ListRow & { keywords: number; clusters: number })[] {
    return this.db.prepare(`SELECT ${LIST_COLS}, (SELECT COUNT(*) FROM research_keyword k WHERE k.list_id = l.id) keywords, (SELECT COUNT(*) FROM research_cluster c WHERE c.list_id = l.id) clusters FROM research_list l ORDER BY updated_at DESC`).all() as (ListRow & { keywords: number; clusters: number })[];
  }
  list(id: number): ListRow {
    const r = this.db.prepare(`SELECT ${LIST_COLS} FROM research_list l WHERE id = ?`).get(id) as ListRow | undefined;
    if (!r) throw new Error('That list no longer exists.');
    return r;
  }
  createList(name: string, o: { siteUrl: string | null; locationCode: number; languageCode: string }): number {
    const now = new Date().toISOString();
    return Number(this.db.prepare(`INSERT INTO research_list (name, site_url, location_code, language_code, created_at, updated_at) VALUES (?,?,?,?,?,?)`)
      .run(name, o.siteUrl, o.locationCode, o.languageCode, now, now).lastInsertRowid);
  }
  touch(id: number): void { this.db.prepare('UPDATE research_list SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), id); }
}
export interface SerpKey { keyword: string; locationCode: number; languageCode: string; depth: number; complete: boolean }
const LIST_COLS = 'l.id, l.name, l.site_url siteUrl, l.location_code locationCode, l.language_code languageCode, l.created_at createdAt, l.updated_at updatedAt, l.grouped_by groupedBy, l.grouped_at groupedAt';
