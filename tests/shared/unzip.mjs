import { inflateRawSync } from 'node:zlib';

/** The files in a zip (an .xlsx is one), by name. Reads the directory at the end, as Excel does. */
export function unzip(b) {
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])); if (end < 0) throw new Error('not a zip file');
  const out = new Map(); let at = b.readUInt32LE(end + 16);
  for (let n = b.readUInt16LE(end + 10); n > 0; n--) {
    const method = b.readUInt16LE(at + 10), size = b.readUInt32LE(at + 20), len = b.readUInt16LE(at + 28), start = b.readUInt32LE(at + 42), name = b.subarray(at + 46, at + 46 + len).toString();
    const from = start + 30 + b.readUInt16LE(start + 26) + b.readUInt16LE(start + 28), raw = b.subarray(from, from + size);
    out.set(name, (method === 8 ? inflateRawSync(raw) : raw).toString('utf8'));
    at += 46 + len + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return out;
}
/** The number of rows on each tab of a workbook, headings included. */
export function rowsByTab(b) {
  const files = unzip(b), names = [...(files.get('xl/workbook.xml') ?? '').matchAll(/<sheet [^>]*name="([^"]*)"/g)].map(m => m[1]);
  return Object.fromEntries(names.map((n, i) => [n, (files.get(`xl/worksheets/sheet${i + 1}.xml`)?.match(/<row[\s>]/g) ?? []).length]));
}
