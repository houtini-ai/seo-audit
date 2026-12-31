/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { fetch as ufetch } from 'undici';
import { publicOnlyAgent } from '../netGuard.js';
import { SOURCE_USER_AGENT, sourcesFor } from '../sources/SourceClient.js';
import { embed } from '../embeddings.js';
import { politeReader } from '../politeReader.js';
import { localScorer } from './coverage.js';
import type { Ask, RunCtx } from './base.js';
import { forgetWriters } from './outreach.js';
import { stories } from './stories.js';
import { ResearchStore } from './store.js';
import type { Payload } from './types.js';

/**
 * Story alerts: a saved "Stories to react to" search, run again every day or week, whose new stories go
 * to a web address the user gives (Slack, Discord, Teams or their own). Off until the user makes one.
 * Free sources only: an alert can never spend.
 */
export const EVERY = { day: 1, week: 7 } as const;
const DAY = 86400000, TICK_MS = 15 * 60_000, KEEP_SEEN = 500, IN_DIGEST = 10;
export interface Alert { id: number; title: string; every: keyof typeof EVERY; host: string; nextAt: string; lastAt: string | null; lastResult: string | null }
type Row = { id: number; title: string; ask: string; every: keyof typeof EVERY; webhook: string; next_at: string; last_at: string | null; last_result: string | null; seen: string };

export const alerts = (s: ResearchStore): Alert[] => (s.db.prepare('SELECT * FROM story_alert ORDER BY id').all() as Row[]).map(r => ({ id: r.id, title: r.title, every: r.every, host: new URL(r.webhook).hostname, nextAt: r.next_at, lastAt: r.last_at, lastResult: r.last_result }));
export function webhookArg(v: unknown): string {
  let u: URL; try { u = new URL(String(v ?? '').trim()); } catch { throw new Error('Paste the full web address your chat app gave you. It starts with https://.'); }
  if (u.protocol !== 'https:' || u.username || u.password) throw new Error('The address must start with https://.');
  return u.href;
}
/** Made from a result the user has seen, so they know what it will send. The stories already in it are not sent again. */
export function saveAlert(s: ResearchStore, o: { resultId: number; every: string; webhook: unknown }, now = new Date()): number {
  const r = s.result(o.resultId);
  if (!r || r.view !== 'stories') throw new Error('Open a "Stories to react to" result first.');
  if (!(o.every in EVERY)) throw new Error('Choose every day or every week.');
  const ask: Ask = { ...(r.input as Ask), news: false };
  if (!(ask.feeds as string[] | null)?.length && !ask.official && !ask.world) throw new Error('Google News is only asked when you search, so an alert needs a feed or the official newsrooms. Add one and build the result again.');
  const every = o.every as keyof typeof EVERY, hook = webhookArg(o.webhook);
  return Number(s.db.prepare('INSERT INTO story_alert (title, ask, every, webhook, next_at, seen) VALUES (?,?,?,?,?,?)').run(r.title, JSON.stringify(ask), every, hook, new Date(now.getTime() + EVERY[every] * DAY).toISOString(), JSON.stringify(rowsOf(r.payload as Payload).map(x => x.url))).lastInsertRowid);
}
export const deleteAlert = (s: ResearchStore, id: number): boolean => s.db.prepare('DELETE FROM story_alert WHERE id = ?').run(id).changes > 0;

/** Titles and links only. Which of the user's own searches a story matches stays here: whoever has the address can read the post. */
interface Line { title: string; from: string; url: string }
function rowsOf(p: Payload): Line[] {
  const t = p.tables.find(x => x.id === 'stories'); if (!t) return [];
  const at = (k: string): number => t.columns.findIndex(c => c.key === k);
  return t.rows.map(r => ({ title: String(r[0]), from: String(r[at('from')] ?? ''), url: String(r[at('link')] ?? '') }));
}
export function digest(title: string, p: Payload, seen: ReadonlySet<string>): { text: string | null; urls: string[] } {
  const fresh = rowsOf(p).filter(x => !seen.has(x.url));
  if (!fresh.length) return { text: null, urls: [] };
  return { urls: fresh.slice(0, IN_DIGEST).map(x => x.url), text: [`${fresh.length} new ${fresh.length === 1 ? 'story' : 'stories'} close to "${title}":`, ...fresh.slice(0, IN_DIGEST).map(x => `- ${x.title} (${x.from})\n  ${x.url}`), ...(fresh.length > IN_DIGEST ? [`and ${fresh.length - IN_DIGEST} more. They come next time, if they are still in the news.`] : [])].join('\n') };
}
/** Discord reads "content", the others "text". Public addresses only, and never through a redirect. */
export async function send(webhook: string, text: string, fetchImpl: typeof ufetch = ufetch): Promise<void> {
  // Headlines are other people's words: neither app may read one as a call to everybody.
  const host = new URL(webhook).hostname, discord = /(^|\.)discord(app)?\.com$/.test(host), slack = /(^|\.)slack\.com$/.test(host);
  const r = await fetchImpl(webhook, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', 'user-agent': SOURCE_USER_AGENT }, body: JSON.stringify(discord ? { content: text.slice(0, 1900), allowed_mentions: { parse: [] } } : { text: slack ? text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : text }), dispatcher: publicOnlyAgent({ connections: 1 }), signal: AbortSignal.timeout(15000) });
  await r.body?.cancel();
  if (r.status >= 300) throw new Error(`It answered ${r.status}.`);
}

/** Takes one due alert, so that two programs ticking at once send it once. The next time counts from now: a computer that was off catches up once. */
export function claimAlert(s: ResearchStore, now = new Date()): Row | null {
  const r = s.db.prepare('SELECT * FROM story_alert WHERE next_at <= ? ORDER BY next_at LIMIT 1').get(now.toISOString()) as Row | undefined;
  if (!r) return null;
  return s.db.prepare('UPDATE story_alert SET next_at = ? WHERE id = ? AND next_at = ?').run(new Date(now.getTime() + EVERY[r.every] * DAY).toISOString(), r.id, r.next_at).changes === 1 ? r : null;
}
export async function runAlert(s: ResearchStore, r: Row, ctx: RunCtx, post: (url: string, text: string) => Promise<void> = send): Promise<string> {
  let result: string;
  try {
    const p = await stories.run(JSON.parse(r.ask) as Ask, ctx), seen = JSON.parse(r.seen) as string[], d = digest(r.title, p, new Set(seen));
    // Reading the feeds takes minutes, and the user may have pressed Stop meanwhile.
    if (d.text && !s.db.prepare('SELECT 1 FROM story_alert WHERE id = ?').get(r.id)) return 'Stopped, so nothing was sent.';
    if (d.text) { await post(r.webhook, d.text); s.db.prepare('UPDATE story_alert SET seen = ? WHERE id = ?').run(JSON.stringify([...d.urls, ...seen].slice(0, KEEP_SEEN)), r.id); }
    result = d.text ? `Sent ${d.urls.length} new.` : 'Nothing new, so nothing was sent.';
  } catch (e) { result = `Failed: ${e instanceof Error ? e.message : String(e)}`; }
  s.db.prepare('UPDATE story_alert SET last_at = ?, last_result = ? WHERE id = ?').run(new Date().toISOString(), result, r.id);
  return result;
}
/** Checks every 15 minutes while the dashboard or the console is running. */
export function startAlerts(dataDir: () => string): () => void {
  let busy = false;
  const tick = async (): Promise<void> => {
    if (busy || !ResearchStore.exists(dataDir())) return; busy = true;
    let s: ResearchStore | null = null;
    try {
      const store = s = new ResearchStore(dataDir()); forgetWriters(store);
      for (let r = claimAlert(store); r; r = claimAlert(store)) await runAlert(store, r, {
        dataDir: dataDir(), store, maxSerpAgeDays: 0, say: () => {}, score: localScorer, embed, reader: null, google: null, merchant: null, speed: () => Promise.reject(new Error('not used')), visit: politeReader(), visitOwn: politeReader(), fetchOwn: () => Promise.reject(new Error('not used')), botList: () => Promise.reject(new Error('not used')), sources: sourcesFor(dataDir()),
        readPage: () => Promise.reject(new Error('not used')), paid: () => Promise.reject(new Error('Alerts never make paid lookups.')),
      });
    } catch (e) { console.error(`[alerts] ${e instanceof Error ? e.message : String(e)}`); } finally { s?.close(); busy = false; }
  };
  const first = setTimeout(() => void tick(), 45_000), t = setInterval(() => void tick(), TICK_MS);
  first.unref?.(); t.unref?.();
  return () => { clearTimeout(first); clearInterval(t); };
}
