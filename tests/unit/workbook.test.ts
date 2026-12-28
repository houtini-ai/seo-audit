import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { csvCell, toCsv } from '../../src/core/csv.js';
import { writeCsvZip, writeWorkbook } from '../../src/core/workbook.js';
import { rowsByTab, unzip } from '../shared/unzip.mjs';
import { tmpDir } from './tmp.js';

const dir = tmpDir('book'), file = (n: string): string => path.join(dir, n);
const book = (n: string, ...a: Parameters<typeof writeWorkbook>[1]): { counts: Record<string, number>; bytes: Buffer } => { const counts = writeWorkbook(file(n), a); return { counts, bytes: readFileSync(file(n)) }; };
const sheet = (b: Buffer, i = 1): string => unzip(b).get(`xl/worksheets/sheet${i}.xml`)!;

describe('an Excel workbook', () => {
  it('holds every row under its headings, and counts them', () => {
    const { counts, bytes } = book('a.xlsx', { name: 'Pages', columns: [{ label: 'Page' }, { label: 'Clicks', kind: 'num' }], rows: Array.from({ length: 2500 }, (_, i) => [`p${i}`, i]) }, { name: 'None', columns: [{ label: 'X' }], rows: [] });
    expect(counts).toEqual({ Pages: 2500, None: 0 }); expect(rowsByTab(bytes)).toEqual({ Pages: 2501, None: 1 });
  });
  it('keeps numbers as numbers and text as text', () => { const x = sheet(book('b.xlsx', { name: 'S', columns: [{ label: 'T' }, { label: 'N', kind: 'num' }, { label: 'E', kind: 'num' }], rows: [['007', 7, null]] }).bytes); expect(x).toContain('<v>7</v>'); expect(x).toMatch(/<t[^>]*>007<\/t>/); expect(x).not.toMatch(/<v>0<\/v>|null|NaN/); });
  it('is still a valid file with awkward text in it, and runs none of it', () => {
    const { bytes } = book('c.xlsx', { name: 'A & <B> / long name that goes on and on', columns: [{ label: 'T' }], rows: [['a & b < c > "d" \u0000\u0008 é 日本 😀'], ['=1+1'], ['x'.repeat(40000)]] }), x = sheet(bytes);
    expect(x).toContain('a &amp; b &lt; c &gt;'); expect(x).toContain('日本 😀'); expect(x).not.toMatch(/[\u0000-\u0008]/); expect(x).not.toContain('<f>');
    expect(Math.max(...[...x.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(m => m[1].length))).toBeLessThanOrEqual(32767); // the most Excel opens in one cell
    const name = /<sheet [^>]*name="([^"]*)"/.exec(unzip(bytes).get('xl/workbook.xml')!)![1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'); expect(name.length).toBeLessThanOrEqual(31); expect(name).not.toMatch(/[\\/?*[\]:]/);
  });
  it('comes as CSV files too, with the same rows', () => { writeCsvZip(file('d.zip'), [{ name: 'Pages', columns: [{ label: 'Page' }], rows: [['a'], ['b']] }]); const [[name, text]] = [...unzip(readFileSync(file('d.zip')))]; expect(name).toMatch(/\.csv$/); expect(text.trim().split(/\r?\n/)).toHaveLength(3); });
});
describe('a CSV cell', () => {
  it('that starts like a formula is made harmless, and a number is left alone', () => { for (const s of ['=cmd()', '+1+1', '-x', '@a', '  =1']) expect(csvCell(s)).toBe(`"'${s}"`); expect(['-5', '+3.2%', -5, 'plain'].map(csvCell)).toEqual(['"-5"', '"+3.2%"', '"-5"', '"plain"']); });
  it('may hold quotes, commas and new lines', () => expect(toCsv([['a"b', 'c,d'], ['e\nf', null]])).toBe('"a""b","c,d"\r\n"e\nf",""'));
});
