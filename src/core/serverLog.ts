/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { BlockList, isIP } from 'node:net';
import type { Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

/**
 * Reads a web server's log for what search and AI crawlers really asked for. A crawler's name proves
 * nothing, so its address is checked against the list its owner publishes. Visitors are skipped, and no
 * address is kept.
 */
export type BotUse = 'Search' | 'AI answers' | 'AI training' | 'SEO tool';
export interface Bot { name: string; token: RegExp; use: BotUse; list: string | null }
const OPENAI = 'https://openai.com', PPLX = 'https://www.perplexity.com', CLAUDE = 'https://claude.com/crawling/bots.json', DUCK = 'https://duckduckgo.com';
/** The more exact name first: the first match wins. */
export const BOTS: readonly Bot[] = [
  { name: 'Googlebot', token: /Googlebot(?!-)|Googlebot-(?:Image|News|Video)/i, use: 'Search', list: 'https://developers.google.com/static/crawling/ipranges/common-crawlers.json' },
  { name: 'Bingbot', token: /bingbot/i, use: 'Search', list: 'https://www.bing.com/toolbox/bingbot.json' },
  { name: 'OAI-SearchBot', token: /OAI-SearchBot/i, use: 'AI answers', list: `${OPENAI}/searchbot.json` },
  { name: 'ChatGPT-User', token: /ChatGPT-User/i, use: 'AI answers', list: `${OPENAI}/chatgpt-user.json` },
  { name: 'GPTBot', token: /GPTBot/i, use: 'AI training', list: `${OPENAI}/gptbot.json` },
  { name: 'PerplexityBot', token: /PerplexityBot/i, use: 'AI answers', list: `${PPLX}/perplexitybot.json` },
  { name: 'Perplexity-User', token: /Perplexity-User/i, use: 'AI answers', list: `${PPLX}/perplexity-user.json` },
  { name: 'Claude-SearchBot', token: /Claude-SearchBot/i, use: 'AI answers', list: CLAUDE },
  { name: 'Claude-User', token: /Claude-User/i, use: 'AI answers', list: CLAUDE },
  { name: 'ClaudeBot', token: /ClaudeBot/i, use: 'AI training', list: CLAUDE },
  { name: 'DuckAssistBot', token: /DuckAssistBot/i, use: 'AI answers', list: `${DUCK}/duckassistbot.json` },
  { name: 'DuckDuckBot', token: /DuckDuckBot/i, use: 'Search', list: `${DUCK}/duckduckbot.json` },
  { name: 'Applebot', token: /Applebot/i, use: 'Search', list: 'https://search.developer.apple.com/applebot.json' },
  { name: 'CCBot', token: /CCBot/i, use: 'AI training', list: 'https://index.commoncrawl.org/ccbot.json' },
  { name: 'Meta-ExternalAgent', token: /Meta-ExternalAgent/i, use: 'AI training', list: null },
  { name: 'Bytespider', token: /Bytespider/i, use: 'AI training', list: null },
  { name: 'Amazonbot', token: /Amazonbot/i, use: 'AI answers', list: null },
  { name: 'YandexBot', token: /YandexBot/i, use: 'Search', list: null },
  { name: 'Baiduspider', token: /Baiduspider/i, use: 'Search', list: null },
  { name: 'AhrefsBot', token: /AhrefsBot/i, use: 'SEO tool', list: null },
  { name: 'SemrushBot', token: /SemrushBot/i, use: 'SEO tool', list: null },
  { name: 'MJ12bot', token: /MJ12bot/i, use: 'SEO tool', list: null },
  { name: 'DotBot', token: /DotBot/i, use: 'SEO tool', list: null },
];

/** The lists above as one check each. A list that can't be read is left out: its crawlers are then "not checked", never "fake". */
export async function botLists(names: Iterable<string>, get: (url: string) => Promise<unknown>): Promise<{ has: Map<string, (ip: string) => boolean>; failed: string[] }> {
  const want = new Set(names), has = new Map<string, (ip: string) => boolean>(), failed: string[] = [], byUrl = new Map<string, Promise<((ip: string) => boolean) | null>>();
  for (const b of BOTS) {
    if (!b.list || !want.has(b.name)) continue;
    if (!byUrl.has(b.list)) byUrl.set(b.list, get(b.list).then(rangesOf).catch(() => null));
    const f = await byUrl.get(b.list)!; if (f) has.set(b.name, f); else failed.push(b.name);
  }
  return { has, failed };
}
export function rangesOf(json: unknown): (ip: string) => boolean {
  const list = new BlockList(); let n = 0;
  for (const p of (json as { prefixes?: Record<string, string>[] })?.prefixes ?? []) {
    const [addr, bits] = String(p.ipv4Prefix ?? p.ipv6Prefix ?? '').split('/'), v = isIP(addr); if (!v) continue;
    try { list.addSubnet(addr, bits == null ? (v === 4 ? 32 : 128) : Number(bits), v === 4 ? 'ipv4' : 'ipv6'); n++; } catch { /* not a range */ }
  }
  if (!n) throw new Error('no ranges');
  const seen = new Map<string, boolean>();
  return ip => {
    let r = seen.get(ip); if (r !== undefined) return r;
    const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1] ?? ip, v = isIP(v4);
    r = !!v && list.check(v4, v === 4 ? 'ipv4' : 'ipv6'); if (seen.size > 20000) seen.clear(); seen.set(ip, r); return r;
  };
}

// ── One line ──
export interface Hit { ip: string; day: string; path: string; status: number; /** '' when the log does not say. */ agent: string; host: string | null }
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const COMMON = /^(?:(\S+?)(?::\d+)?\s+)??([0-9a-f.:]+)(?:,\s*[0-9a-f.:]+)*\s+\S+\s+.*?\[(\d\d)\/(\w{3})\/(\d{4}):[^\]]*\]\s+"(?:[A-Z]+)\s+(\S+)[^"]*"\s+(\d{3})\s(.*)$/i;
/** The crawler's name among the quoted fields after the answer. It is the second, after the page linked from, but some logs quote the visitor's real address after it and some leave the linking page out. */
function agentIn(rest: string): string {
  const q = [...rest.matchAll(/"((?:[^"\\]|\\.)*)(?:"|$)/g)].map(m => m[1]), name = (s: string): boolean => s !== '-' && !/^https?:\/\//i.test(s) && !/^[\da-f.:,\s]*$/i.test(s);
  return q[1] === '-' || (q[1] != null && name(q[1])) ? q[1] : q.filter(name).pop() ?? '';
}
const dayOf = (v: unknown): string | null => {
  if (v == null || v === '') return null;
  const n = Number(v), t = Number.isFinite(n) ? n * (n > 1e17 ? 1e-6 : n > 1e14 ? 1e-3 : n > 1e11 ? 1 : 1000) : Date.parse(String(v));
  return Number.isFinite(t) && t > 0 ? new Date(t).toISOString().slice(0, 10) : null;
};
const pick = (o: Record<string, any>, ...keys: string[]): any => { for (const k of keys) if (o[k] != null && o[k] !== '') return o[k]; return null; };
/** The common, combined, W3C (IIS, CloudFront) and JSON (Cloudflare, nginx, Caddy) forms. Null: not a request. */
export function lineReader(): (line: string) => Hit | null {
  let fields: string[] | null = null;
  return line => {
    if (line.startsWith('#')) { if (/^#Fields:/i.test(line)) fields = line.slice(8).trim().split(/\s+/).map(f => f.toLowerCase()); return null; }
    if (line.startsWith('{')) {
      let o: Record<string, any>; try { o = JSON.parse(line) as Record<string, any>; } catch { return null; }
      const r = (typeof o.request === 'object' && o.request) || (typeof o.httpRequest === 'object' && o.httpRequest) || {}, head = r.headers ?? {}, first = (x: unknown): unknown => (Array.isArray(x) ? x[0] : x);
      const agent = pick(o, 'ClientRequestUserAgent', 'http_user_agent', 'user_agent', 'userAgent', 'agent') ?? r.userAgent ?? first(head['User-Agent'] ?? head['user-agent']);
      const uri = pick(o, 'ClientRequestURI', 'request_uri', 'uri', 'path', 'url', 'ClientRequestPath') ?? r.uri ?? r.requestUrl ?? (typeof o.request === 'string' ? o.request.split(' ')[1] : null);
      const day = dayOf(pick(o, 'EdgeStartTimestamp', 'time_iso8601', 'timestamp', '@timestamp', 'time', 'ts', 'msec', 'datetime')), ip = pick(o, 'ClientIP', 'remote_addr', 'client_ip', 'remote_ip', 'ip', 'clientIp') ?? r.client_ip ?? r.remote_ip ?? r.remoteIp;
      const status = Number(pick(o, 'EdgeResponseStatus', 'status', 'status_code', 'response_status') ?? r.status);
      return uri && day && ip ? place(String(ip), day, String(uri), status, String(agent ?? ''), (pick(o, 'ClientRequestHost', 'host', 'http_host') ?? r.host ?? null) as string | null) : null;
    }
    if (fields) {
      const c = line.split(line.includes('\t') ? '\t' : ' '), at = (...n: string[]): string | null => { for (const k of n) { const i = fields!.indexOf(k), v = i >= 0 ? c[i] : undefined; if (v && v !== '-') return v; } return null; };
      const agent = at('cs(user-agent)'), stem = at('cs-uri-stem'), day = at('date'), ip = at('c-ip'), q = at('cs-uri-query');
      if (!stem || !day || !ip || !/^\d{4}-\d\d-\d\d$/.test(day)) return null;
      let a = (agent ?? '').replace(/\+/g, ' '); try { a = decodeURIComponent(a); } catch { /* as it is */ }
      return place(ip, day, stem + (q ? `?${q}` : ''), Number(at('sc-status')), a, at('x-host-header', 'cs(host)', 'cs-host'));
    }
    const m = COMMON.exec(line); if (!m) return null;
    const month = MONTHS.indexOf(m[4].toLowerCase()); if (month < 0) return null;
    return place(m[2], `${m[5]}-${String(month + 1).padStart(2, '0')}-${m[3]}`, m[6], Number(m[7]), agentIn(m[8]), m[1] && /[a-z]/i.test(m[1]) && m[1].includes('.') ? m[1] : null);
  };
}
function place(ip: string, day: string, uri: string, status: number, agent: string, host: string | null): Hit {
  let path = uri; if (/^https?:\/\//i.test(uri)) { try { const u = new URL(uri); host = host ?? u.hostname; path = u.pathname + u.search; } catch { /* as it is */ } }
  return { ip, day, path: path.startsWith('/') ? path : `/${path}`, status: Number.isFinite(status) ? status : 0, agent, host: host ? host.toLowerCase().replace(/:\d+$/, '') : null };
}

// ── The whole file ──
export type Proof = 'real' | 'fake' | 'unchecked';
export interface PageVisits { google: number; search: number; ai: number; last: string; status: number }
export interface LogRead {
  lines: number; read: number; elsewhere: number; from: string | null; to: string | null;
  bots: Map<string, { real: number; fake: number; unchecked: number; errors: number; paths: Set<string>; last: string }>;
  /** By path with its query. Real crawlers only, or those whose owner gives no list. */
  pages: Map<string, PageVisits>;
  days: Map<string, { google: number; search: number; ai: number }>;
  /** Paths past the limit: counted for each crawler, not listed. */
  cut: number;
}
export const MOST_PATHS = 300_000;
/** Line by line. Not node:readline, which throws at the end of a file that is read faster than its lines are used. */
async function* linesOf(from: Readable): AsyncGenerator<string> {
  const utf8 = new StringDecoder('utf8'); let rest = '';
  for await (const c of from) {
    const l = (rest + (typeof c === 'string' ? c : utf8.write(c as Buffer))).split(/\r?\n/); rest = l.pop()!;
    if (rest.length > 1_000_000) rest = ''; // one endless line is no log
    yield* l;
  }
  if (rest) yield rest;
}
export async function readLog(text: Readable, o: { ours: (host: string) => boolean; proof: (bot: string, ip: string) => Proof; say?: (lines: number) => void }): Promise<LogRead> {
  const out: LogRead = { lines: 0, read: 0, elsewhere: 0, from: null, to: null, bots: new Map(), pages: new Map(), days: new Map(), cut: 0 }, one = lineReader();
  let named = 0;
  for await (const line of linesOf(text)) {
    if (!line.trim() || line.length > 32768) continue;
    if (++out.lines % 200_000 === 0) o.say?.(out.lines);
    const h = one(line); if (!h) { if (out.lines > 2000 && !out.read) throw new Error(NOT_A_LOG); continue; }
    out.read++; if (h.agent && h.agent !== '-') named++; if (!out.from || h.day < out.from) out.from = h.day; if (!out.to || h.day > out.to) out.to = h.day;
    const b = BOTS.find(x => x.token.test(h.agent)); if (!b) continue;
    if (h.host && !o.ours(h.host)) { out.elsewhere++; continue; }
    const p = o.proof(b.name, h.ip); let s = out.bots.get(b.name); if (!s) out.bots.set(b.name, s = { real: 0, fake: 0, unchecked: 0, errors: 0, paths: new Set(), last: '' });
    s[p]++; if (p === 'fake') continue;
    if (h.status >= 400) s.errors++; if (h.day > s.last) s.last = h.day; if (s.paths.size < MOST_PATHS) s.paths.add(h.path);
    if (b.use === 'SEO tool') continue;
    const kind = b.name === 'Googlebot' ? 'google' : b.use === 'Search' ? 'search' : 'ai', d = out.days.get(h.day) ?? { google: 0, search: 0, ai: 0 }; d[kind]++; out.days.set(h.day, d);
    let v = out.pages.get(h.path); if (!v) { if (out.pages.size >= MOST_PATHS) { out.cut++; continue; } out.pages.set(h.path, v = { google: 0, search: 0, ai: 0, last: '', status: 0 }); }
    v[kind]++; if (h.day >= v.last) { v.last = h.day; v.status = h.status; }
  }
  if (!out.read) throw new Error(NOT_A_LOG);
  // Without names nothing can be said about crawlers, and "none came" would be a guess.
  if (named < out.read * 0.01) throw new Error(NO_NAMES);
  return out;
}
const NO_NAMES = 'This log does not say who asked for each page, so crawlers can\'t be told from visitors. Turn on the "User-Agent" field in your server\'s log format (Apache and nginx call it "combined"), then export a new log.';
const NOT_A_LOG = 'That does not look like a web server log. Export the access log as plain text or .gz: Apache, nginx, IIS, CloudFront and Cloudflare logs can be read.';
