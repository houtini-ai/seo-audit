/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { SOURCE_USER_AGENT, type SourceClient } from './SourceClient.js';

/**
 * Wikipedia's monthly clickstream: how often readers went from one article to another. Public domain,
 * one file per language and month, several hundred MB. It is downloaded only when the user asks for it
 * and kept outside the data folder, newest month only.
 */
const ROOT = 'https://dumps.wikimedia.org/other/clickstream';
/** Languages the dataset is published in, of those the console asks Google in. */
export const CLICKSTREAM_LANGUAGES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'pl', 'pt'];
export const clickstreamDir = (): string => process.env.SAC_CACHE_DIR ? path.join(process.env.SAC_CACHE_DIR, 'clickstream') : path.join(os.homedir(), '.cache', 'seo-audit-console', 'clickstream');

export interface HeldFile { file: string; month: string; mb: number }
export function heldClickstream(lang: string, dir = clickstreamDir()): HeldFile | null {
  if (!existsSync(dir)) return null;
  const re = new RegExp(`^clickstream-${lang}wiki-(\\d{4}-\\d{2})\\.tsv\\.gz$`), f = readdirSync(dir).filter(x => re.test(x)).sort().pop();
  return f ? { file: path.join(dir, f), month: re.exec(f)![1], mb: Math.round(statSync(path.join(dir, f)).size / 1e6) } : null;
}

const monthsBack = (n: number, now: Date): string => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 1)).toISOString().slice(0, 7);
/** The newest month, downloaded when it isn't held. An older held file is replaced only once the new one is whole. */
export async function getClickstream(sources: SourceClient, lang: string, say: (s: string) => void, o: { dir?: string; fetchImpl?: typeof fetch; now?: Date } = {}): Promise<HeldFile> {
  const dir = o.dir ?? clickstreamDir(), get = o.fetchImpl ?? fetch, now = o.now ?? new Date(), held = heldClickstream(lang, dir);
  if (held && held.month >= monthsBack(2, now)) return held;
  sources.assertOn('wikipedia-clickstream');
  const headers = { 'user-agent': SOURCE_USER_AGENT };
  for (const month of [1, 2, 3].map(n => monthsBack(n, now))) {
    if (held && held.month >= month) return held;
    const name = `clickstream-${lang}wiki-${month}.tsv.gz`, res = await get(`${ROOT}/${month}/${name}`, { headers });
    if (res.status === 404) { await res.body?.cancel(); continue; }
    if (!res.ok || !res.body) { await res.body?.cancel(); sources.note('wikipedia-clickstream', null, `answered ${res.status}`); if (held) return held; throw new Error(`Wikipedia's download server answered ${res.status}.`); }
    mkdirSync(dir, { recursive: true });
    const part = path.join(dir, `${name}.part`), total = Number(res.headers.get('content-length')) || 0; let got = 0, said = 0;
    try {
      await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), new Transform({ transform(c: Buffer, _e, cb) { got += c.length; if (got - said > 5e6) { said = got; say(`Downloading Wikipedia's reader paths: ${Math.round(got / 1e6)}${total ? ` of ${Math.round(total / 1e6)}` : ''} MB`); } cb(null, c); } }), createWriteStream(part));
      if (total && got !== total) throw new Error('The download stopped early. Try again.');
    } catch (e) { rmSync(part, { force: true }); throw e; }
    renameSync(part, path.join(dir, name));
    if (held) rmSync(held.file, { force: true });
    sources.note('wikipedia-clickstream', new Date().toISOString(), null);
    return heldClickstream(lang, dir)!;
  }
  if (held) return held;
  throw new Error('Wikipedia has not published reader paths for this language lately.');
}

/** How many people came to each article in the month: from search engines, and in all. */
export type Visits = Map<string, { search: number; all: number }>;
export interface Hop { article: string; other: string; to: number; from: number }
/** Every move between the given articles and others, both ways. Streamed: the file is far larger than memory allows. */
export async function readerPaths(file: string, articles: string[], say: (s: string) => void, visits?: Visits): Promise<Hop[]> {
  const want = new Set(articles.map(a => a.replace(/ /g, '_'))), hops = new Map<string, Hop>();
  const add = (article: string, other: string, n: number, dir: 'to' | 'from'): void => { const k = `${article}\t${other}`, h = hops.get(k) ?? { article, other, to: 0, from: 0 }; h[dir] += n; hops.set(k, h); };
  const input = createReadStream(file), size = statSync(file).size;
  let rest = '', said = 0;
  const gunzip = createGunzip();
  input.on('error', e => gunzip.destroy(e));
  gunzip.setEncoding('utf8');
  for await (const chunk of input.pipe(gunzip) as AsyncIterable<string>) {
    const text = rest + chunk, end = text.lastIndexOf('\n');
    rest = text.slice(end + 1);
    for (const line of text.slice(0, Math.max(0, end)).split('\n')) {
      const a = line.indexOf('\t'), b = line.indexOf('\t', a + 1);
      if (a < 0 || b < 0) continue;
      const prev = line.slice(0, a), curr = line.slice(a + 1, b), p = want.has(prev), c = want.has(curr);
      if (!p && !c) continue;
      const [type, n] = line.slice(b + 1).split('\t');
      if (c && visits) { const name = curr.replace(/_/g, ' '), v = visits.get(name) ?? { search: 0, all: 0 }; v.all += Number(n) || 0; if (prev === 'other-search') v.search += Number(n) || 0; visits.set(name, v); }
      if (type === 'external' || prev.startsWith('other-') || curr === 'Main_Page' || prev === 'Main_Page') continue;
      if (p) add(prev, curr, Number(n) || 0, 'to');
      if (c) add(curr, prev, Number(n) || 0, 'from');
    }
    if (input.bytesRead - said > 2e7) { said = input.bytesRead; say(`Reading Wikipedia's reader paths: ${Math.round((input.bytesRead / size) * 100)}%`); }
  }
  const plain = (s: string): string => s.replace(/_/g, ' ');
  return [...hops.values()].map(h => ({ ...h, article: plain(h.article), other: plain(h.other) })).sort((x, y) => y.to + y.from - x.to - x.from);
}
