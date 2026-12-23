/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { existsSync } from 'node:fs';
import { AuditDatabase } from '../AuditDatabase.js';
import { dbPathFor } from '../paths.js';
import { gscFreshness } from '../gscFreshness.js';
import { hasGscRows } from '../gscRows.js';
import type { KeywordMetrics, ListRow, ResearchStore } from './store.js';

/** Keyword lists: grouping keywords that one page can answer, and giving each group its page. */

export const MAX_LIST = 2000;
export const cleanKeyword = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 80);
const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'for', 'to', 'in', 'on', 'with', 'is', 'are', 'my', 'your', 'i', 'it']);
/** Words that carry meaning; a plural counts as its singular. */
export const words = (s: string): Set<string> => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w && !STOP.has(w)).map(w => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w)));
export function wordOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0; for (const w of a) if (b.has(w)) n++;
  return n / (a.size + b.size - n);
}

/**
 * Groups where EVERY pair is alike, never a chain (A like B, B like C, so A with C). Keywords come in
 * order of importance: the first of a group names it. Each joins the group it is most like.
 */
export function groupBy<T>(items: T[], alike: (a: T, b: T) => number): T[][] {
  const groups: T[][] = [];
  for (const it of items) {
    let best: T[] | null = null, score = 0;
    for (const g of groups) {
      let sum = 0;
      for (const m of g) { const s = alike(it, m); if (s <= 0) { sum = -1; break; } sum += s; }
      if (sum > 0 && sum / g.length > score) { best = g; score = sum / g.length; }
    }
    if (best) best.push(it); else groups.push([it]);
  }
  return groups;
}

// ── What the user's own site already does for a keyword ──

export interface OwnRank { page: string; position: number; impressions: number; clicks: number }
export const OWN_DAYS = 90;

export function withSite<T>(dataDir: string, siteUrl: string | null, fn: (adb: AuditDatabase) => T): T | null {
  if (!siteUrl) return null;
  const file = dbPathFor(dataDir, siteUrl);
  if (!existsSync(file)) return null;
  const adb = new AuditDatabase(file);
  try { return fn(adb); } finally { adb.close(); }
}

/** The same for work that waits on something: the database stays open until it is done. */
export async function withSiteAsync<T>(dataDir: string, siteUrl: string | null, fn: (adb: AuditDatabase) => Promise<T>): Promise<T | null> {
  if (!siteUrl) return null;
  const file = dbPathFor(dataDir, siteUrl);
  if (!existsSync(file)) return null;
  const adb = new AuditDatabase(file);
  try { return await fn(adb); } finally { adb.close(); }
}

/** Every page of the site shown for each search, most shown first. Null = no Search Console data. */
export function ownPages(adb: AuditDatabase, keywords: string[]): Map<string, OwnRank[]> | null {
  if (!hasGscRows(adb.db)) return null;
  const end = gscFreshness(adb.db).effectiveMax;
  if (!end) return null;
  const q = adb.db.prepare(`SELECT page_key page, SUM(impressions) impressions, SUM(clicks) clicks, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) position
    FROM gsc_rows WHERE query = ? AND page_key IS NOT NULL AND date > date(?, '-${OWN_DAYS} days') AND date <= ? GROUP BY page_key HAVING SUM(impressions) > 0 ORDER BY 2 DESC LIMIT 10`);
  const out = new Map<string, OwnRank[]>();
  for (const k of keywords) { const r = q.all(k, end, end) as OwnRank[]; if (r.length) out.set(k, r.map(x => ({ ...x, position: Math.round(x.position * 10) / 10 }))); }
  return out;
}

export interface PageChoice { page: string; basis: 'ranking' | 'closest'; note: string }
/** The pages that could answer a group: those Google already shows for its searches, then those whose title or main heading says it. */
export function pageChoices(adb: AuditDatabase, groups: { name: string; keywords: string[] }[]): PageChoice[][] {
  const own = ownPages(adb, [...new Set(groups.flatMap(g => g.keywords))]) ?? new Map<string, OwnRank[]>();
  const pages = (adb.db.prepare(`SELECT url_key page, title, h1 FROM pages WHERE indexable = 1 AND is_internal IS NOT 0 LIMIT 20000`).all() as { page: string; title: string | null; h1: string | null }[])
    .map(p => ({ page: p.page, title: words((p.title ?? '').split(/\s[|–-]\s/)[0]), h1: words(p.h1 ?? '') }));
  const live = new Set(pages.map(p => p.page));
  return groups.map(g => {
    const shown = new Map<string, number>();
    for (const k of g.keywords) for (const r of own.get(k) ?? []) shown.set(r.page, (shown.get(r.page) ?? 0) + r.impressions);
    // A page the crawl no longer finds can't be given a job.
    const ranking = [...shown].filter(([p]) => !live.size || live.has(p)).sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([page, n]): PageChoice => ({ page, basis: 'ranking', note: `shown ${n === 1 ? 'once' : `${n.toLocaleString('en-GB')} times`} in Google for these searches` }));
    const w = words(g.name);
    const closest = pages.map(p => ({ page: p.page, s: Math.max(wordOverlap(w, p.title), wordOverlap(w, p.h1)) }))
      .filter(p => p.s >= 0.5 && !shown.has(p.page)).sort((a, b) => b.s - a.s || a.page.length - b.page.length).slice(0, 3)
      .map((p): PageChoice => ({ page: p.page, basis: 'closest', note: 'its title or heading matches' }));
    return [...ranking, ...closest];
  });
}

// ── Editing lists ──

export function addKeywords(store: ResearchStore, listId: number, items: ({ keyword: string } & Partial<KeywordMetrics>)[]): { added: number; already: number; over: number } {
  store.list(listId);
  const has = store.db.prepare('SELECT 1 FROM research_keyword WHERE list_id = ? AND keyword = ?');
  const put = store.db.prepare(`INSERT INTO research_keyword (list_id, keyword, volume, difficulty, cpc, intent, measured_at, added_at) VALUES (?,?,?,?,?,?,?,?)`);
  const now = new Date().toISOString();
  let added = 0, already = 0, over = 0;
  store.db.transaction(() => {
    let n = (store.db.prepare('SELECT COUNT(*) c FROM research_keyword WHERE list_id = ?').get(listId) as { c: number }).c;
    for (const it of items) {
      const k = cleanKeyword(it.keyword);
      if (!k) continue;
      if (has.get(listId, k)) { already++; continue; }
      if (n >= MAX_LIST) { over++; continue; }
      const measured = it.volume != null || it.difficulty != null || it.cpc != null || it.intent != null;
      put.run(listId, k, it.volume ?? null, it.difficulty ?? null, it.cpc ?? null, it.intent ?? null, measured ? now : null, now);
      added++; n++;
    }
    store.touch(listId);
  })();
  return { added, already, over };
}

export const listKeywords = (store: ResearchStore, listId: number): (KeywordMetrics & { keyword: string; clusterId: number | null; measuredAt: string | null; addedAt: string; tags: string[] })[] =>
  (store.db.prepare(`SELECT keyword, cluster_id clusterId, volume, difficulty, cpc, intent, measured_at measuredAt, added_at addedAt, tags FROM research_keyword WHERE list_id = ? ORDER BY volume IS NULL, volume DESC, keyword`).all(listId) as any[])
    .map(k => ({ ...k, tags: JSON.parse(k.tags) as string[] }));

/** Replace a list's groups. A page the user chose stays with the group that keeps its first keyword. */
export function saveGroups(store: ResearchStore, dataDir: string, list: ListRow, groups: string[][], by: string): void {
  const named = groups.map(g => ({ name: g[0], keywords: g }));
  const choices = withSite(dataDir, list.siteUrl, adb => pageChoices(adb, named));
  store.db.transaction(() => {
    const chosen = new Map((store.db.prepare(`SELECT name, page FROM research_cluster WHERE list_id = ? AND page_basis = 'yours'`).all(list.id) as { name: string; page: string | null }[]).map(c => [c.name, c.page]));
    store.db.prepare('DELETE FROM research_cluster WHERE list_id = ?').run(list.id);
    const add = store.db.prepare('INSERT INTO research_cluster (list_id, name, page, page_basis) VALUES (?,?,?,?)');
    const put = store.db.prepare('UPDATE research_keyword SET cluster_id = ? WHERE list_id = ? AND keyword = ?');
    named.forEach((g, i) => {
      const first = choices?.[i][0];
      const [page, basis] = chosen.has(g.name) ? [chosen.get(g.name) ?? null, 'yours'] : first ? [first.page, first.basis] : [null, 'new'];
      const id = add.run(list.id, g.name, page, basis).lastInsertRowid;
      for (const k of g.keywords) put.run(id, list.id, k);
    });
    store.db.prepare('UPDATE research_list SET grouped_by = ?, grouped_at = ? WHERE id = ?').run(by, new Date().toISOString(), list.id);
    store.touch(list.id);
  })();
}

/** Free grouping: searches the site already answers with one page, or that share most of their words. */
export function groupByWords(store: ResearchStore, dataDir: string, list: ListRow): number {
  const own = withSite(dataDir, list.siteUrl, adb => ownPages(adb, listKeywords(store, list.id).map(k => k.keyword))) ?? new Map<string, OwnRank[]>();
  const items = listKeywords(store, list.id).map(k => ({ k: k.keyword, w: words(k.keyword), page: own.get(k.keyword)?.[0]?.page ?? null }));
  const groups = groupBy(items, (a, b) => {
    const o = wordOverlap(a.w, b.w);
    return o >= 0.5 ? o : a.page && a.page === b.page && o > 0 ? 0.5 : 0;
  });
  saveGroups(store, dataDir, list, groups.map(g => g.map(x => x.k)), 'words');
  return groups.length;
}

export interface ListView {
  list: ListRow;
  ownData: boolean;
  keywords: (ReturnType<typeof listKeywords>[number] & { position: number | null; page: string | null })[];
  clusters: { id: number; name: string; page: string | null; basis: string; choices: PageChoice[] }[];
}
export function listView(store: ResearchStore, dataDir: string, id: number): ListView {
  const list = store.list(id), keywords = listKeywords(store, id);
  const clusters = store.db.prepare('SELECT id, name, page, page_basis basis FROM research_cluster WHERE list_id = ? ORDER BY id').all(id) as { id: number; name: string; page: string | null; basis: string }[];
  const inGroup = new Map<number, string[]>();
  for (const k of keywords) if (k.clusterId != null) inGroup.set(k.clusterId, [...(inGroup.get(k.clusterId) ?? []), k.keyword]);
  const site = withSite(dataDir, list.siteUrl, adb => ({ own: ownPages(adb, keywords.map(k => k.keyword)), choices: pageChoices(adb, clusters.map(c => ({ name: c.name, keywords: inGroup.get(c.id) ?? [] }))) }));
  return {
    list, ownData: !!site?.own,
    keywords: keywords.map(k => { const o = site?.own?.get(k.keyword)?.[0]; return { ...k, position: o?.position ?? null, page: o?.page ?? null }; }),
    clusters: clusters.map((c, i) => ({ ...c, choices: site?.choices[i] ?? [] })),
  };
}

export interface ListEdit { rename?: string; siteUrl?: string | null; remove?: string[]; tag?: { keywords: string[]; tag: string; on: boolean }; assign?: { clusterId: number; page: string | null }; move?: { keywords: string[]; clusterId: number | null } }
export function editList(store: ResearchStore, id: number, e: ListEdit): void {
  const list = store.list(id), db = store.db;
  const names = (v: unknown): string[] => (Array.isArray(v) ? v.map(cleanKeyword) : []);
  const cluster = (cid: number): void => { if (!db.prepare('SELECT 1 FROM research_cluster WHERE id = ? AND list_id = ?').get(cid, id)) throw new Error('That group no longer exists.'); };
  db.transaction(() => {
    if (e.rename !== undefined) {
      const name = String(e.rename).trim().slice(0, 100);
      if (!name) throw new Error('Give the list a name.');
      db.prepare('UPDATE research_list SET name = ? WHERE id = ?').run(name, id);
    }
    if (e.siteUrl !== undefined) db.prepare('UPDATE research_list SET site_url = ? WHERE id = ?').run(e.siteUrl || null, id);
    for (const k of names(e.remove)) db.prepare('DELETE FROM research_keyword WHERE list_id = ? AND keyword = ?').run(id, k);
    if (e.tag) {
      const tag = String(e.tag.tag ?? '').trim().slice(0, 40);
      if (!tag) throw new Error('Type a tag first.');
      for (const k of names(e.tag.keywords)) {
        const r = db.prepare('SELECT tags FROM research_keyword WHERE list_id = ? AND keyword = ?').get(id, k) as { tags: string } | undefined;
        if (!r) continue;
        const rest = (JSON.parse(r.tags) as string[]).filter(t => t.toLowerCase() !== tag.toLowerCase());
        db.prepare('UPDATE research_keyword SET tags = ? WHERE list_id = ? AND keyword = ?').run(JSON.stringify(e.tag.on === false ? rest : [...rest, tag]), id, k);
      }
    }
    if (e.move) {
      if (e.move.clusterId != null) cluster(e.move.clusterId);
      for (const k of names(e.move.keywords)) db.prepare('UPDATE research_keyword SET cluster_id = ? WHERE list_id = ? AND keyword = ?').run(e.move.clusterId, id, k);
    }
    if (e.assign) {
      cluster(e.assign.clusterId);
      const page = e.assign.page ? String(e.assign.page).trim() : null;
      if (page && !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(page)) throw new Error('Enter a full page address, starting with https://');
      db.prepare(`UPDATE research_cluster SET page = ?, page_basis = 'yours' WHERE id = ?`).run(page, e.assign.clusterId);
    }
    // A group with nothing left in it is gone, with its page.
    db.prepare('DELETE FROM research_cluster WHERE list_id = ? AND id NOT IN (SELECT cluster_id FROM research_keyword WHERE list_id = ? AND cluster_id IS NOT NULL)').run(id, id);
    store.touch(list.id);
  })();
}
