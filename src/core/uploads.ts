/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { createHash, randomBytes } from 'node:crypto';
import { closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

/**
 * Files the user gives a Research page: an export from Search Console or Bing, or a server log. Each is
 * kept under a name made from its contents, read once, and deleted. One nobody used goes after a day.
 */
const FOLDER = '_uploads', DAY = 86400000;
export const MOST_UPLOAD = 1024 * 1024 * 1024, MOST_TABLE = 60 * 1024 * 1024;
const folder = (dataDir: string): string => path.join(dataDir, FOLDER);

/** Deletes files nobody used within a day: a server log holds the addresses of visitors. */
export function sweepUploads(dataDir: string): void {
  let names: string[] = []; try { names = readdirSync(folder(dataDir)); } catch { return; } // none was ever given
  for (const f of names) { const p = path.join(folder(dataDir), f); try { if (Date.now() - statSync(p).mtimeMs > DAY) rmSync(p, { force: true }); } catch { /* another program has it */ } }
}
export async function saveUpload(dataDir: string, from: Readable, most = MOST_UPLOAD): Promise<string> {
  const dir = folder(dataDir); mkdirSync(dir, { recursive: true });
  sweepUploads(dataDir);
  const part = path.join(dir, `${randomBytes(8).toString('hex')}.part`), hash = createHash('sha256'); let size = 0;
  try {
    await pipeline(from, new Transform({ transform(c: Buffer, _e, done) { size += c.length; if (size > most) return done(new Error(`That file is over ${Math.round(most / 1048576)} MB.`)); hash.update(c); done(null, c); } }), createWriteStream(part));
    if (!size) throw new Error('That file is empty.');
    const id = hash.digest('hex').slice(0, 32);
    renameSync(part, path.join(dir, id));
    return id;
  } catch (e) { rmSync(part, { force: true }); throw e; }
}
/** Only a name we made ourselves: nothing a request says can point outside the folder. */
export function uploadPath(dataDir: string, id: unknown): string {
  const p = /^[0-9a-f]{32}$/.test(String(id)) ? path.join(folder(dataDir), String(id)) : null;
  if (!p || !existsSync(p)) throw new Error('Choose the file again. Files are deleted once they have been read.');
  return p;
}
export const dropUpload = (dataDir: string, id: string): void => { try { rmSync(uploadPath(dataDir, id), { force: true }); } catch { /* gone already */ } };

const startOf = (file: string): Buffer => { const fd = openSync(file, 'r'), b = Buffer.alloc(4); try { readSync(fd, b, 0, 4, 0); } finally { closeSync(fd); } return b; };
/** The file as text, a piece at a time, unpacked when it is a .gz. */
export function textOf(file: string): Readable {
  const b = startOf(file), raw = createReadStream(file);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return raw;
  const out = createGunzip(); raw.on('error', e => out.destroy(e)); return raw.pipe(out);
}

/** A CSV export as rows of text: commas, semicolons or tabs, in UTF-8 or the UTF-16 some Microsoft tools write. */
export function readTable(file: string): string[][] {
  if (statSync(file).size > MOST_TABLE) throw new Error('That file is too big to be one of these exports.');
  const buf = readFileSync(file);
  if (buf[0] === 0x50 && buf[1] === 0x4b) throw new Error('That is a zip or Excel file. Export it as CSV, or open the zip and choose the CSV inside.');
  return parseTable(buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('utf8'));
}
export function parseTable(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, ''), first = t.slice(0, t.search(/[\r\n]|$/)), sep = [',', ';', '\t'].map(s => ({ s, n: first.split(s).length })).sort((a, b) => b.n - a.n)[0].s;
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  const end = (): void => { row.push(cell); cell = ''; }, line = (): void => { end(); if (row.some(c => c.trim())) rows.push(row.map(c => c.trim())); row = []; };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) { if (c !== '"') cell += c; else if (t[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true; else if (c === sep) end(); else if (c === '\n') line(); else if (c !== '\r') cell += c;
  }
  if (cell || row.length) line();
  return rows;
}
/** A number as an export writes it: "1,234", "12.5%". Null when it is not one. */
export const figure = (s: string | undefined): number | null => { const v = (s ?? '').replace(/[,\s%]/g, ''); return v !== '' && Number.isFinite(Number(v)) ? Number(v) : null; };
