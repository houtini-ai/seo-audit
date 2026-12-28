/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { useWal } from '../wal.js';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { readCappedText, MAX_HTML_BYTES } from '../cappedBody.js';
import { optionalSecret } from '../secrets.js';
import { parseSqliteUtc } from '../sqliteTime.js';
import { PACKAGE_VERSION } from '../version.js';
import { SOURCES, sourceDef, type SourceDef, type SourceId } from './registry.js';

/** One honest name for every free service: the product, its version and a page that explains it. Never the user. */
export const SOURCE_USER_AGENT = `seo-audit-console/${PACKAGE_VERSION ?? '0'} (+https://github.com/houtini-ai/seo-audit)`;

const onHost = (def: SourceDef, url: string): boolean => { const h = new URL(url).hostname; return h === def.host || !!def.also?.test(h); };

export const SOURCES_DB = '_sources.db';
/** A wait this short is sat out inside the request; a longer one is reported instead. */
const MAX_WAIT_MS = 10_000;
/** First wait after "too many requests" with no time given, and after a server error; each doubles. */
const RATE_BACKOFF_MS = 60_000;
const DOWN_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 60 * 60_000;
/** Failures in a row before the source is left alone, and for how long at first. */
const STOP_AFTER = 3;
const STOP_MS = 5 * 60_000;
const REQUEST_MS = 15_000;
/** Longer than a request can last, so only a process that died loses its hold. */
const LEASE_MS = REQUEST_MS + 5_000;
const MAX_QUEUE_MS = 120_000;

export interface SourceReply { body: string; fetchedAt: string; cached: boolean; /** Older than its cache time: the service could not be asked. */ stale: boolean }

export class SourceUnavailable extends Error {
  constructor(message: string, readonly reason: 'off' | 'needs-key' | 'waiting' | 'http') { super(message); this.name = 'SourceUnavailable'; }
}

export interface SourceStatus {
  id: string; name: string; use: string; licence: string; attribution: string | null; docsUrl: string; note: string | null;
  state: 'on' | 'off' | 'needs-key';
  keyEnv: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  /** Set while the service has asked us to wait. */
  waitUntil: string | null;
  cachedAnswers: number;
  /** Its results are kept in each property's own database, not here. */
  ownStore: boolean;
}

export interface SourceClientOptions { fetchImpl?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void>; random?: () => number; env?: NodeJS.ProcessEnv }

/** Retry-After as milliseconds: seconds or an HTTP date. Null when absent or unreadable. */
function retryAfterMs(raw: string | null, now: number): number | null {
  if (!raw) return null;
  const s = Number(raw);
  if (Number.isFinite(s) && s >= 0) return s * 1000;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? Math.max(0, t - now) : null;
}

/**
 * The one way out to a free service. Requests to a host run one at a time and spaced out, across
 * every process that shares the data folder (the chat server, the dashboard and the job runner each
 * have one of these); a refusal is remembered, so nothing asks again until the time is up.
 */
export class SourceClient {
  private readonly db: Database.Database;
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly env: NodeJS.ProcessEnv;

  constructor(dataDir: string, opts: SourceClientOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
    this.random = opts.random ?? Math.random;
    this.env = opts.env ?? process.env;
    mkdirSync(dataDir, { recursive: true });
    this.db = new Database(path.join(dataDir, SOURCES_DB));
    useWal(this.db);
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS source_cache (source TEXT NOT NULL, url TEXT NOT NULL, body TEXT NOT NULL, fetched_at TEXT NOT NULL, PRIMARY KEY (source, url)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS source_state (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1, last_ok_at TEXT, last_error TEXT);
      CREATE TABLE IF NOT EXISTS source_host (host TEXT PRIMARY KEY, next_at INTEGER NOT NULL DEFAULT 0, blocked_until INTEGER NOT NULL DEFAULT 0, refusals INTEGER NOT NULL DEFAULT 0);
    `);
    const have = new Set((this.db.prepare('PRAGMA table_info(source_host)').all() as { name: string }[]).map(c => c.name));
    for (const [c, type] of [['lease_until', 'INTEGER NOT NULL DEFAULT 0'], ['lease_token', 'TEXT'], ['blocked_why', 'TEXT']]) {
      // Two processes can start at once: the second finds the column already there.
      if (!have.has(c)) try { this.db.exec(`ALTER TABLE source_host ADD COLUMN ${c} ${type}`); } catch (e) { if (!/duplicate column/i.test(String(e))) throw e; }
    }
    this.importWikidataCache(path.join(dataDir, 'wikidata-cache.db'));
  }

  /** Answers fetched before the shared store existed are still good: copy them in once. */
  private importWikidataCache(file: string): void {
    if (this.db.pragma('user_version', { simple: true }) !== 0) return;
    try {
      if (existsSync(file)) {
        this.db.prepare('ATTACH DATABASE ? AS old').run(file);
        try { this.db.exec(`INSERT OR IGNORE INTO source_cache (source, url, body, fetched_at) SELECT 'wikidata', url, body, fetched_at FROM old.wd_cache`); }
        finally { this.db.exec('DETACH DATABASE old'); }
      }
    } catch { /* an unreadable old cache only means asking again */ }
    this.db.pragma('user_version = 1');
  }

  state(id: SourceId): SourceStatus['state'] {
    const def = sourceDef(id);
    const row = this.db.prepare('SELECT enabled FROM source_state WHERE id = ?').get(id) as { enabled: number } | undefined;
    if (row && !row.enabled) return 'off';
    return def.auth === 'key' && !optionalSecret(def.keyEnv!, this.env) ? 'needs-key' : 'on';
  }

  setEnabled(id: string, enabled: boolean): void {
    if (!SOURCES.some(s => s.id === id)) throw new Error(`unknown source ${id}`);
    this.db.prepare('INSERT INTO source_state (id, enabled) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled').run(id, enabled ? 1 : 0);
  }

  /** Throws unless the source may be asked. For clients that keep their own request code (CrUX). */
  assertOn(id: SourceId): void {
    const def = sourceDef(id), state = this.state(id);
    if (state === 'off') throw new SourceUnavailable(`${def.name} is switched off in Settings.`, 'off');
    if (state === 'needs-key') throw new SourceUnavailable(`${def.name} needs a free key (${def.keyEnv}).`, 'needs-key');
  }

  list(): SourceStatus[] {
    return SOURCES.map((s): SourceStatus => {
      const def = sourceDef(s.id);
      const row = this.db.prepare('SELECT last_ok_at, last_error FROM source_state WHERE id = ?').get(s.id) as { last_ok_at: string | null; last_error: string | null } | undefined;
      const host = this.db.prepare('SELECT blocked_until b FROM source_host WHERE host = ?').get(s.host) as { b: number } | undefined;
      const n = (this.db.prepare('SELECT COUNT(*) n FROM source_cache WHERE source = ?').get(s.id) as { n: number }).n;
      return {
        id: def.id, name: def.name, use: def.use, licence: def.licence, attribution: def.attribution, docsUrl: def.docsUrl, note: def.note,
        state: this.state(s.id), keyEnv: def.keyEnv ?? null, lastOkAt: row?.last_ok_at ?? null, lastError: row?.last_error ?? null,
        waitUntil: host && host.b > this.now() ? new Date(host.b).toISOString() : null, cachedAnswers: n, ownStore: def.ownStore ?? false,
      };
    });
  }

  async json<T = any>(id: SourceId, url: string): Promise<T> {
    return JSON.parse((await this.get(id, url, 'application/json')).body) as T;
  }

  /** A stored answer when it is fresh, else one spaced request. An old answer stands in when the service can't be asked. */
  async get(id: SourceId, url: string, accept = '*/*'): Promise<SourceReply> {
    const def = sourceDef(id);
    if (!onHost(def, url)) throw new Error(`${def.name} is only read from ${def.host}`);
    this.assertOn(id);
    const old = this.cached(id, url);
    if (old && this.now() - parseSqliteUtc(old.fetched_at) < def.cacheDays * 86400_000) return { body: old.body, fetchedAt: old.fetched_at, cached: true, stale: false };
    return this.inTurn(def.host, async () => {
      // Another caller may have fetched it while this one waited its turn.
      const again = this.cached(id, url);
      if (again && again.fetched_at !== old?.fetched_at) return { body: again.body, fetchedAt: again.fetched_at, cached: true, stale: false };
      try {
        const res = await this.request(def, url, { headers: { accept } }, this.fetchImpl);
        if (!res.ok) throw new SourceUnavailable(`${def.name} answered ${res.status}.`, 'http');
        const body = await res.text();
        const at = new Date(this.now()).toISOString();
        this.db.prepare('INSERT INTO source_cache (source, url, body, fetched_at) VALUES (?,?,?,?) ON CONFLICT(source, url) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at').run(id, url, body, at);
        this.note(id, at, null);
        return { body, fetchedAt: at, cached: false, stale: false };
      } catch (e) {
        this.note(id, null, e instanceof Error ? e.message : String(e));
        if (old) return { body: old.body, fetchedAt: old.fetched_at, cached: true, stale: true };
        throw e;
      }
    });
  }

  private cached(id: SourceId, url: string): { body: string; fetched_at: string } | undefined {
    return this.db.prepare('SELECT body, fetched_at FROM source_cache WHERE source = ? AND url = ?').get(id, url) as { body: string; fetched_at: string } | undefined;
  }

  /** Record how the last request went. */
  note(id: SourceId, okAt: string | null, error: string | null): void {
    this.db.prepare(`INSERT INTO source_state (id, last_ok_at, last_error) VALUES (?,?,?)
      ON CONFLICT(id) DO UPDATE SET last_ok_at = COALESCE(excluded.last_ok_at, last_ok_at), last_error = excluded.last_error`).run(id, okAt, error);
  }

  private inTurn<T>(host: string, run: () => Promise<T>): Promise<T> {
    const mine = (this.queues.get(host) ?? Promise.resolve()).then(run, run);
    this.queues.set(host, mine.catch(() => { /* the caller sees it */ }));
    return mine;
  }

  private host(host: string): { next_at: number; blocked_until: number; blocked_why: string | null; lease_until: number } {
    return this.db.prepare('SELECT next_at, blocked_until, blocked_why, lease_until FROM source_host WHERE host = ?').get(host) as ReturnType<SourceClient['host']>;
  }

  /**
   * Wait for the host to be free, then hold it. One statement claims it, so of all the processes that
   * share this folder only one has a request out at a time. A holder that dies is let go after LEASE_MS.
   */
  private async hold(def: SourceDef, token: string): Promise<void> {
    this.db.prepare('INSERT OR IGNORE INTO source_host (host) VALUES (?)').run(def.host);
    const claim = this.db.prepare('UPDATE source_host SET lease_until = @now + @lease, lease_token = @token, next_at = @now + @gap WHERE host = @host AND next_at <= @now AND blocked_until <= @now AND lease_until <= @now');
    const giveUp = this.now() + MAX_QUEUE_MS;
    for (;;) {
      const now = this.now();
      if (claim.run({ host: def.host, now, gap: def.minGapMs, lease: LEASE_MS, token }).changes) return;
      const h = this.host(def.host), blocked = h.blocked_until - now;
      if (blocked > MAX_WAIT_MS) throw this.waiting(def, h.blocked_until, h.blocked_why === 'down');
      if (now > giveUp) throw new SourceUnavailable(`${def.name} is busy with other lookups. Try again in a minute.`, 'waiting');
      await this.sleep(Math.max(blocked, h.next_at - now, 0) || 50 + this.random() * 100);
    }
  }

  private waiting(def: SourceDef, until: number, down: boolean): SourceUnavailable {
    const at = new Date(Math.ceil(until / 60_000) * 60_000).toISOString().slice(11, 16);
    return new SourceUnavailable(down ? `${def.name} is not answering. Try again after ${at} UTC.` : `Rate limited by ${def.name}. Try again after ${at} UTC.`, 'waiting');
  }

  /**
   * One request to a source, in its turn. "Too many requests", a server error or no answer slows every
   * process down: Retry-After is honoured in full, otherwise the wait doubles each time with some
   * jitter, and after STOP_AFTER failures in a row the source is left alone for minutes. Any other
   * reply is returned, whatever its status. `fetchImpl` is for a client that brings its own (tests).
   */
  async fetch(id: SourceId, url: string, init: RequestInit = {}, fetchImpl: typeof fetch = this.fetchImpl): Promise<Response> {
    const def = sourceDef(id);
    if (!onHost(def, url)) throw new Error(`${def.name} is only read from ${def.host}`);
    return this.inTurn(def.host, () => this.request(def, url, init, fetchImpl));
  }

  private async request(def: SourceDef, url: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const token = randomUUID();
      await this.hold(def, token);
      let status = 0, asked: number | null = null;
      try {
        const res = await fetchImpl(url, { ...init, headers: { ...init.headers, 'user-agent': SOURCE_USER_AGENT }, signal: AbortSignal.timeout(REQUEST_MS) });
        status = res.status;
        if (status !== 429 && status < 500) {
          // Read here, while the host is held: a slow download is still a request in progress.
          const { text, truncated } = await readCappedText(res, MAX_HTML_BYTES);
          this.db.prepare('UPDATE source_host SET refusals = 0, blocked_until = 0, blocked_why = NULL WHERE host = ?').run(def.host);
          if (truncated) throw new SourceUnavailable(`${def.name} sent more than 5 MB, which is not stored.`, 'http');
          return new Response(text, { status, headers: res.headers });
        }
        asked = retryAfterMs(res.headers.get('retry-after'), this.now());
        await res.body?.cancel().catch(() => { /* nothing to free */ });
      } catch (e) {
        if (e instanceof SourceUnavailable) throw e;
        status = 0; // no answer: the network, or the time limit
      } finally {
        this.db.prepare('UPDATE source_host SET lease_until = 0, lease_token = NULL WHERE host = ? AND lease_token = ?').run(def.host, token);
      }
      const down = status !== 429;
      const { refusals } = this.db.prepare('UPDATE source_host SET refusals = refusals + 1 WHERE host = ? RETURNING refusals').get(def.host) as { refusals: number };
      const first = !down ? RATE_BACKOFF_MS : refusals >= STOP_AFTER ? STOP_MS / 2 ** (STOP_AFTER - 1) : DOWN_BACKOFF_MS;
      // Jitter only ever adds, so a wait we were asked for is never cut short.
      const back = asked != null ? asked + this.random() * 1000 : Math.min(MAX_BACKOFF_MS, first * 2 ** (refusals - 1)) * (1 + this.random() * 0.25);
      const until = Math.ceil(this.now() + back);
      this.db.prepare('UPDATE source_host SET blocked_until = MAX(blocked_until, ?), blocked_why = ? WHERE host = ?').run(until, down ? 'down' : 'rate', def.host);
      if (back > MAX_WAIT_MS + 1000 || attempt >= STOP_AFTER - 1) throw this.waiting(def, until, down);
      await this.sleep(back);
    }
  }

  close(): void { this.db.close(); }
}

const open = new Map<string, SourceClient>();
/** One client per data folder in this process, so everything here shares a queue. */
export function sourcesFor(dataDir: string): SourceClient {
  let c = open.get(dataDir);
  if (!c) { c = new SourceClient(dataDir); open.set(dataDir, c); }
  return c;
}
