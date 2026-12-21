/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Set a PDF's document information (Creator, Title and the rest) without a PDF library.
 *
 * Chromium's page.pdf() ignores <meta> tags: Creator is always "Chromium". This appends a standard
 * PDF incremental update (ISO 32000-1, 7.5.6) to the bytes as they are: a new Info dictionary, a
 * small cross-reference section and a trailer whose /Prev points at the original one. Nothing
 * already in the file is rewritten, so the pages are untouched. Entries of the old Info dictionary
 * that aren't set here (Title, Producer, dates) are carried over byte for byte.
 *
 * Only a classic cross-reference table is handled, which is what Chromium (Skia) writes. Anything
 * else (a cross-reference stream, a hybrid file, encryption) returns null, and the caller keeps
 * the PDF as it was.
 */

export interface PdfInfo {
  Title?: string;
  Author?: string;
  Subject?: string;
  Keywords?: string;
  Creator?: string;
  Producer?: string;
}

/** A PDF text string as UTF-16BE hex with a byte-order mark: any text, nothing to escape. */
function pdfText(s: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  return `<${hex}>`;
}

/** The entries of a dictionary's inner text, values kept as their raw source text. Literal strings
 * may hold balanced parentheses and backslash escapes; anything else runs to whitespace, / or >. */
function dictEntries(src: string): Array<[string, string]> | null {
  const out: Array<[string, string]> = [];
  let i = 0;
  const ws = (): void => { while (i < src.length && /\s/.test(src[i])) i++; };
  for (ws(); i < src.length; ws()) {
    if (src[i] !== '/') return null;
    const k0 = ++i;
    while (i < src.length && /[^\s/<>()[\]{}%]/.test(src[i])) i++;
    const key = src.slice(k0, i);
    ws();
    const v0 = i;
    if (src[i] === '(') {
      let depth = 0;
      for (; i < src.length; i++) {
        if (src[i] === '\\') { i++; continue; }
        if (src[i] === '(') depth++;
        else if (src[i] === ')' && --depth === 0) { i++; break; }
      }
      if (depth !== 0) return null;
    } else if (src[i] === '<') {
      const end = src.indexOf('>', i);
      if (end < 0) return null;
      i = end + 1;
    } else {
      while (i < src.length && /[^\s/]/.test(src[i])) i++;
      // An indirect reference ("12 0 R") is three tokens.
      const ref = /^\s+\d+\s+R\b/.exec(src.slice(i));
      if (ref && /^\d+$/.test(src.slice(v0, i))) i += ref[0].length;
    }
    if (!key || i === v0) return null;
    out.push([key, src.slice(v0, i)]);
  }
  return out;
}

/** The PDF with its document information set as given, or null when the file isn't one this can update. */
export function stampPdfInfo(pdf: Buffer, info: PdfInfo): Buffer | null {
  const whole = pdf.toString('latin1'); // one char per byte, so offsets and re-encoding are exact
  const tail = whole.slice(-4096);
  const sx = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail);
  const trailerAt = tail.lastIndexOf('trailer');
  if (!sx || trailerAt < 0 || trailerAt > sx.index) return null;
  const trailer = tail.slice(trailerAt, sx.index);
  if (/\/(Encrypt|XRefStm)\b/.test(trailer)) return null;
  if (!whole.slice(Number(sx[1])).startsWith('xref')) return null;
  const size = /\/Size\s+(\d+)/.exec(trailer);
  const root = /\/Root\s+(\d+\s+\d+\s+R)/.exec(trailer);
  if (!size || !root) return null;
  const id = /\/ID\s*(\[[^\]]*\])/.exec(trailer);

  const entries = new Map<string, string>();
  const infoRef = /\/Info\s+(\d+)\s+(\d+)\s+R/.exec(trailer);
  if (infoRef) {
    const objRe = new RegExp(`(?:^|[\\r\\n])${infoRef[1]}\\s+${infoRef[2]}\\s+obj\\s*<<([\\s\\S]*?)>>\\s*endobj`, 'g');
    let last: RegExpExecArray | null = null;
    for (let m = objRe.exec(whole); m; m = objRe.exec(whole)) last = m;
    const old = last ? dictEntries(last[1]) : null;
    if (last && !old) return null; // an Info dictionary we can't read: don't risk losing it
    for (const [k, v] of old ?? []) entries.set(k, v);
  }
  for (const [k, v] of Object.entries(info)) if (typeof v === 'string' && v) entries.set(k, pdfText(v));

  const n = Number(size[1]);
  const obj = `${n} 0 obj\n<<${[...entries].map(([k, v]) => `/${k} ${v}`).join('\n')}>>\nendobj\n`;
  const lead = whole.endsWith('\n') ? '' : '\n';
  const objAt = pdf.length + lead.length;
  const xrefAt = objAt + obj.length;
  // The object-0 entry is optional in an update section, but some readers warn without it.
  const update = `${lead}${obj}xref\n0 1\n0000000000 65535 f \n${n} 1\n${String(objAt).padStart(10, '0')} 00000 n \ntrailer\n`
    + `<</Size ${n + 1}\n/Root ${root[1]}\n/Info ${n} 0 R${id ? `\n/ID ${id[1]}` : ''}\n/Prev ${sx[1]}>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.concat([pdf, Buffer.from(update, 'latin1')]);
}
