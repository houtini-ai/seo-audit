/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Writes tables to one Excel workbook (a tab each) or one zip of CSV files, straight to disk and a
 * megabyte at a time, so a 200,000-row sheet never sits in memory. No dependency: an .xlsx file is a
 * zip of XML, and Node has deflate.
 */
import { closeSync, openSync, writeSync } from 'node:fs';
import { deflateRawSync, constants } from 'node:zlib';
import { csvCell } from './csv.js';

export type Cell = string | number | null | undefined;
export interface SheetColumn { label: string; kind?: 'text' | 'num' | 'date' | 'url' | /** The name of another tab: opens it. */ 'tab'; width?: number }
/** Rows given as a function are written after every other sheet and receive their row counts (a contents page). */
export interface Sheet { name: string; columns: SheetColumn[]; rows: Iterable<Cell[]> | ((counts: Record<string, number>) => Iterable<Cell[]>) }

const CHUNK = 1 << 20;
/** Excel's own limits. */
export const MAX_ROWS = 1_048_576;
const MAX_CELL = 32_767;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc = (buf: Buffer, seed: number): number => {
  let c = ~seed >>> 0;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
};

/** A zip archive written front to back. Sizes follow each file's data (the "data descriptor" form). */
class ZipFile {
  private offset = 0;
  private readonly central: Buffer[] = [];
  private readonly time: number;
  private readonly date: number;
  constructor(private readonly fd: number) {
    const d = new Date();
    this.time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    this.date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  }
  private put(b: Buffer): void { let at = 0; while (at < b.length) at += writeSync(this.fd, b, at); this.offset += b.length; }

  add(name: string, parts: Iterable<string>): void {
    const file = Buffer.from(name, 'utf8');
    const start = this.offset;
    // Flag bits 3 (sizes come after the data) and 11 (the name is UTF-8); method 8 = deflate.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0808, 2); common.writeUInt16LE(8, 4);
    common.writeUInt16LE(this.time, 6); common.writeUInt16LE(this.date, 8); common.writeUInt16LE(file.length, 22);
    this.put(Buffer.concat([Buffer.from('504b0304', 'hex'), common, file]));
    let sum = 0, raw = 0, packed = 0;
    const pack = (text: string, last: boolean): void => {
      const b = Buffer.from(text, 'utf8');
      sum = crc(b, sum); raw += b.length;
      // Each chunk ends on a byte boundary, so the compressed pieces join into one valid stream.
      const z = deflateRawSync(b, { finishFlush: last ? constants.Z_FINISH : constants.Z_SYNC_FLUSH });
      packed += z.length; this.put(z);
    };
    let buf: string[] = [], size = 0;
    for (const p of parts) { buf.push(p); size += p.length; if (size >= CHUNK) { pack(buf.join(''), false); buf = []; size = 0; } }
    pack(buf.join(''), true);
    // Without zip64 (which some readers refuse) sizes and offsets are 32-bit.
    if (raw > 0xffffffff || this.offset > 0xffffffff) throw new Error('The export is over 4 GB, more than one file can hold.');
    const sizes = Buffer.alloc(12); sizes.writeUInt32LE(sum, 0); sizes.writeUInt32LE(packed, 4); sizes.writeUInt32LE(raw, 8);
    this.put(Buffer.concat([Buffer.from('504b0708', 'hex'), sizes]));
    sizes.copy(common, 10);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(start, 10);
    this.central.push(Buffer.concat([Buffer.from('504b01021400', 'hex'), common, tail, file]));
  }
  end(): void {
    const start = this.offset;
    for (const c of this.central) this.put(c);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.central.length, 8); end.writeUInt16LE(this.central.length, 10);
    end.writeUInt32LE(this.offset - start, 12); end.writeUInt32LE(start, 16);
    this.put(end);
  }
}

/** Escaped for XML, with the characters XML can't carry (control codes, lone surrogates) removed. */
const xml = (s: string): string => s.slice(0, MAX_CELL)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
/** Days since 1899-12-30: how Excel stores a date. */
const serial = (iso: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86_400_000) + 25_569 : null;
};
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Excel opens no more than this many links on a tab; the rest stay as text. */
export const MAX_LINKS = 65_530;
/** An address Excel can open as a link. One it can't read makes it "repair" the whole file, so the doubtful stay as text. */
const linkable = (v: string): boolean => v.length <= 2000 && /^https?:\/\/[^\s"<>\\^`{|}[\]]+$/.test(v) && !/%(?![0-9a-f]{2})/i.test(v) && v.split('#').length < 3 && URL.canParse(v);

function* sheetXml(s: Sheet, rows: Iterable<Cell[]>, tabs: ReadonlySet<string>, links: string[], done: (rows: number) => void): Generator<string> {
  const widths = s.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? (c.kind === 'url' ? 60 : c.kind === 'num' || c.kind === 'date' ? 14 : 32)}" customWidth="1"/>`).join('');
  yield `${XML}<worksheet ${MAIN} xmlns:r="${REL}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData>`;
  const text = (v: string, style = ''): string => `<c${style} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  yield `<row>${s.columns.map(c => text(c.label, ' s="1"')).join('')}</row>`;
  let n = 0;
  const cells: string[] = [], jumps: string[] = [];
  for (const r of rows) {
    if (n + 1 >= MAX_ROWS) break;
    n++;
    yield `<row>${s.columns.map((c, i) => {
      const v = r[i];
      if (v == null || v === '') return '<c/>';
      if (typeof v === 'number') return Number.isFinite(v) ? `<c><v>${v}</v></c>` : '<c/>';
      const d = c.kind === 'date' ? serial(v) : null;
      if (d != null) return `<c s="2"><v>${d}</v></c>`;
      const at = `${colName(i)}${n + 1}`, linked = `<c r="${at}" s="3" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
      if (c.kind === 'tab' && tabs.has(v)) { jumps.push(`<hyperlink ref="${at}" location="${xml(`'${v.replace(/'/g, "''")}'!A1`)}"/>`); return linked; }
      if (c.kind !== 'url' || links.length >= MAX_LINKS || !linkable(v)) return text(v);
      links.push(v); cells.push(at);
      return linked;
    }).join('')}</row>`;
  }
  yield `</sheetData>${n ? `<autoFilter ref="A1:${colName(s.columns.length - 1)}${n + 1}"/>` : ''}${cells.length + jumps.length ? `<hyperlinks>${jumps.join('')}${cells.map((ref, i) => `<hyperlink ref="${ref}" r:id="rId${i + 1}"/>`).join('')}</hyperlinks>` : ''}</worksheet>`;
  done(n);
}

/** A tab name Excel accepts: 31 characters, none of []:*?/\, unique whatever the case. */
function tabNames(sheets: Sheet[]): string[] {
  const used = new Set<string>();
  return sheets.map(s => {
    const base = s.name.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sheet';
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 28)} ${i}`;
    used.add(name.toLowerCase());
    return name;
  });
}

/** Writes every sheet, those that need the others' counts last. The name's place in the workbook is kept. */
function writeSheets(sheets: Sheet[], write: (s: Sheet, i: number, rows: Iterable<Cell[]>) => void, counts: Record<string, number>): void {
  sheets.forEach((s, i) => { if (typeof s.rows !== 'function') write(s, i, s.rows); });
  sheets.forEach((s, i) => { if (typeof s.rows === 'function') write(s, i, s.rows(counts)); });
}

function writeTo(file: string, fill: (zip: ZipFile) => void): void {
  const fd = openSync(file, 'w');
  try { const zip = new ZipFile(fd); fill(zip); zip.end(); } finally { closeSync(fd); }
}

/** One workbook, one tab per sheet. Text is stored as text, so no cell can run as a formula. */
export function writeWorkbook(file: string, sheets: Sheet[]): Record<string, number> {
  const names = tabNames(sheets);
  const counts: Record<string, number> = {};
  writeTo(file, zip => {
    zip.add('[Content_Types].xml', [`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`]);
    zip.add('_rels/.rels', [`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`]);
    zip.add('xl/workbook.xml', [`${XML}<workbook ${MAIN} xmlns:r="${REL}"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`]);
    zip.add('xl/_rels/workbook.xml.rels', [`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`]);
    // Styles: 0 plain, 1 bold header, 2 date, 3 link.
    zip.add('xl/styles.xml', [`${XML}<styleSheet ${MAIN}><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf fontId="2" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`]);
    writeSheets(sheets, (s, i, rows) => {
      const links: string[] = [];
      zip.add(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s, rows, new Set(names), links, n => { counts[s.name] = n; }));
      if (links.length) zip.add(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, (function* () {
        yield `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`;
        for (const [k, u] of links.entries()) yield `<Relationship Id="rId${k + 1}" Type="${REL}/hyperlink" Target="${xml(u)}" TargetMode="External"/>`;
        yield '</Relationships>';
      })());
    }, counts);
  });
  return counts;
}

/** The same tables as a zip of CSV files, numbered in tab order. */
export function writeCsvZip(file: string, sheets: Sheet[]): Record<string, number> {
  const counts: Record<string, number> = {};
  writeTo(file, zip => {
    const names = tabNames(sheets);
    writeSheets(sheets, (s, i, rows) => {
      zip.add(`${String(i + 1).padStart(2, '0')} ${names[i]}.csv`, (function* () {
        yield '\ufeff' + s.columns.map(c => csvCell(c.label)).join(',') + '\r\n'; // the mark makes Excel read UTF-8
        let n = 0;
        for (const r of rows) { n++; yield s.columns.map((_, k) => csvCell(r[k])).join(',') + '\r\n'; }
        counts[s.name] = n;
      })());
    }, counts);
  });
  return counts;
}
