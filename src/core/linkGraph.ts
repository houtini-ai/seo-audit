/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';

/**
 * Post-crawl link-graph metrics, computed in-process from the `links` table (no new infra):
 *  - **iPR** — internal PageRank (weighted: nav/footer links count ×0.2, body ×1), log-
 *    normalised to 0–100. Surfaces where internal authority concentrates (research/14 §1).
 *  - **click_depth** — shortest path from the homepage following BODY links only (the
 *    "honest" depth; nav/footer would make everything depth-1). null = unreachable via body.
 *  - **depth** — shortest path from the homepage over ALL links, null = no link path. The crawler stores
 *    how it found each page, and one found in the sitemap or Search Console was never "1 click away".
 * Writes them to pages.ipr / ipr_share / click_depth / depth for the crawl.
 */
/**
 * Full post-crawl link-graph finalization for a crawl: in-degree (inlink_count) from the
 * `links` table, then iPR + click_depth. Idempotent — safe to re-run. Used by the crawler at
 * the end of a crawl AND by the audit as a self-heal when a crawl's link-graph was left
 * unpopulated (e.g. the crawl process was killed before it could finalize). When seedKey is
 * null the crawl's own start page is used (depth 0): the most-linked page was the wrong one on 5 sites of 5.
 */
export function finalizeLinkGraph(db: Database.Database, crawlId: string, seedKey: string | null): void {
  // Counted in one pass. As a count per page, SQLite read every internal link for each page: over ten
  // minutes on a site with 10,000 pages and 1.2 million links.
  const into = new Map((db.prepare('SELECT target_key k, COUNT(*) n FROM links WHERE crawl_id = ? AND +is_internal = 1 AND source_key != target_key GROUP BY target_key').all(crawlId) as { k: string; n: number }[]).map(r => [r.k, r.n]));
  const setIn = db.prepare('UPDATE pages SET inlink_count = ? WHERE crawl_id = ? AND url_key = ?');
  db.transaction(() => { for (const { k } of db.prepare('SELECT url_key k FROM pages WHERE crawl_id = ?').all(crawlId) as { k: string }[]) setIn.run(into.get(k) ?? 0, crawlId, k); })();
  // Links that reach a page through a redirect or a canonicalised duplicate count for the page they end at.
  const alias = linkAliases(db, crawlId);
  const count = db.prepare('SELECT source_key s FROM links WHERE crawl_id = ? AND target_key = ? AND +is_internal = 1');
  const via = new Map<string, number>();
  for (const [from, to] of alias) {
    const n = (count.all(crawlId, from) as { s: string }[]).filter(l => l.s !== to && alias.get(l.s) !== to).length;
    if (n) via.set(to, (via.get(to) ?? 0) + n);
  }
  const add = db.prepare('UPDATE pages SET inlink_count = inlink_count + ? WHERE crawl_id = ? AND url_key = ?');
  db.transaction(() => { for (const [to, n] of via) add.run(n, crawlId, to); })();
  // The page the crawl started on, as it was typed or as it is keyed.
  const from = (): string | null => (db.prepare(`SELECT p.url_key k FROM crawl_metadata m JOIN pages p ON p.crawl_id = m.crawl_id AND (p.url = m.base_url OR p.url_key = m.base_url) WHERE m.crawl_id = ? LIMIT 1`).get(crawlId) as { k: string } | undefined)?.k ?? null;
  computeLinkGraph(db, crawlId, seedKey ?? from());
}

/** Addresses that stand for another crawled page: a redirect's source, and a page canonicalised to another. */
function linkAliases(db: Database.Database, crawlId: string): Map<string, string> {
  const canon = new Map((db.prepare('SELECT url_key k, canonical_key c, indexable_reason r FROM pages WHERE crawl_id = ?').all(crawlId) as { k: string; c: string | null; r: string | null }[])
    .map(p => [p.k, p.r === 'canonicalised' ? p.c : null]));
  const out = new Map<string, string>();
  for (const [k, c] of canon) if (c && c !== k && canon.has(c)) out.set(k, c);
  let redirects: { k: string; f: string | null }[] = [];
  try { redirects = db.prepare('SELECT url_key k, final_key f FROM redirect_sources').all() as typeof redirects; } catch { /* no redirects recorded */ }
  for (const { k, f } of redirects) if (f && f !== k && !canon.has(k) && canon.has(f)) out.set(k, out.get(f) ?? f);
  return out;
}

export function computeLinkGraph(db: Database.Database, crawlId: string, seedKey: string | null): void {
  const nodes = (db.prepare('SELECT url_key FROM pages WHERE crawl_id=?').all(crawlId) as { url_key: string }[]).map(r => r.url_key);
  const N = nodes.length;
  if (N === 0) return;
  const idx = new Map(nodes.map((n, i) => [n, i]));

  const edges = db.prepare(
    'SELECT source_key s, target_key t, placement p FROM links WHERE crawl_id=? AND is_internal=1 AND source_key!=target_key',
  ).all(crawlId) as { s: string; t: string; p: string }[];

  const alias = linkAliases(db, crawlId);
  for (const e of edges) e.t = alias.get(e.t) ?? e.t;

  // ── iPR: weighted power iteration ──
  const outW = new Float64Array(N);
  const adj: { t: number; w: number }[][] = Array.from({ length: N }, () => []);
  for (const e of edges) {
    const si = idx.get(e.s), ti = idx.get(e.t);
    if (si === undefined || ti === undefined || si === ti) continue; // target not in this crawl
    const w = e.p === 'body' ? 1 : 0.2;
    adj[si].push({ t: ti, w });
    outW[si] += w;
  }
  const d = 0.85;
  let pr = new Float64Array(N).fill(1 / N);
  for (let iter = 0; iter < 30; iter++) {
    const next = new Float64Array(N).fill((1 - d) / N);
    let dangling = 0;
    for (let i = 0; i < N; i++) if (outW[i] === 0) dangling += pr[i];
    const danglingShare = (d * dangling) / N;
    for (let i = 0; i < N; i++) {
      if (outW[i] === 0) continue;
      const share = (d * pr[i]) / outW[i];
      for (const { t, w } of adj[i]) next[t] += share * w;
    }
    for (let i = 0; i < N; i++) next[i] += danglingShare;
    // L1-delta early exit — PageRank usually converges well before 30 iterations; stop once the
    // vector barely moves so we don't spend the back half of the iterations for no change.
    let delta = 0; for (let i = 0; i < N; i++) delta += Math.abs(next[i] - pr[i]);
    pr = next;
    if (delta < 1e-6) break;
  }
  // log-normalise to 0–100 (pr values are all > 0 thanks to the (1-d)/N base)
  let lo = Infinity, hi = -Infinity;
  const logpr = new Float64Array(N);
  for (let i = 0; i < N; i++) { const l = Math.log(pr[i]); logpr[i] = l; if (l < lo) lo = l; if (l > hi) hi = l; }
  const span = hi - lo || 1;
  const ipr = new Float64Array(N);
  for (let i = 0; i < N; i++) ipr[i] = Math.round(((logpr[i] - lo) / span) * 100);

  // ── click_depth: BFS from homepage over BODY links only ──
  const bodyAdj: number[][] = Array.from({ length: N }, () => []);
  for (const e of edges) {
    if (e.p !== 'body') continue;
    const si = idx.get(e.s), ti = idx.get(e.t);
    if (si !== undefined && ti !== undefined) bodyAdj[si].push(ti);
  }
  const depth = new Int32Array(N).fill(-1);
  // BFS root: the seed's key, but if the bare homepage redirected (final URL keyed
  // differently), fall back to the shallowest crawl-discovered page (depth 0 = seed).
  let start = seedKey != null ? idx.get(seedKey) : undefined;
  if (start === undefined) {
    const root = db.prepare('SELECT url_key FROM pages WHERE crawl_id=? ORDER BY depth ASC, inlink_count DESC LIMIT 1').get(crawlId) as { url_key: string } | undefined;
    if (root) start = idx.get(root.url_key);
  }
  const anyDepth = new Int32Array(N).fill(-1);
  const walk = (out: Int32Array, next: (u: number) => Iterable<number>): void => {
    if (start === undefined) return;
    out[start] = 0;
    const q = [start];
    for (let h = 0; h < q.length; h++) for (const v of next(q[h])) if (out[v] === -1) { out[v] = out[q[h]] + 1; q.push(v); }
  };
  walk(depth, u => bodyAdj[u]);
  walk(anyDepth, u => adj[u].map(e => e.t));

  const upd = db.prepare('UPDATE pages SET ipr=?, ipr_share=?, click_depth=?, depth=? WHERE crawl_id=? AND url_key=?');
  db.transaction(() => {
    for (let i = 0; i < N; i++) upd.run(ipr[i], pr[i], depth[i] < 0 ? null : depth[i], anyDepth[i] < 0 ? null : anyDepth[i], crawlId, nodes[i]);
  })();
}
