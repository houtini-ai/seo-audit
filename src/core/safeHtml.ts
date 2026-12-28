/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Every page is parsed through loadHtml. Reading a tree takes time that grows with the square of its depth and
// overflows the stack a few thousand levels down, so one page of nested tags could hold up a crawl for minutes.
// Chrome stops at 512 levels and puts what is deeper side by side; so do we. A page within the limits, which is
// every ordinary page, is parsed exactly as it came.
import * as cheerio from '../vendor/cheerio.js';

export const MAX_DEPTH = 512;
export const MAX_ATTRIBUTES = 1000;
/** No content, or closed by the next one of its kind: a list of ten thousand items with no end tags is not deep. */
const FLAT = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'a', 'button', 'nobr', 'p', 'li', 'dt', 'dd', 'option', 'optgroup', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'colgroup', 'caption', 'rt', 'rp', 'html', 'head', 'body', '!doctype', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
/** Tags that end a drawing left open around them, as the HTML rules have it. */
const LEAVES_DRAWING = /^(?:b|big|blockquote|body|br|center|code|dd|div|dl|dt|em|embed|h[1-6]|head|hr|i|img|li|listing|menu|meta|nobr|ol|p|pre|ruby|s|small|span|strong|strike|sub|sup|table|tt|u|ul|var|font|select)$/;
const COMMENT_END = /--!?>/g;
const isSpace = (c: number): boolean => c === 32 || (c >= 9 && c <= 13);

export function withinLimits(html: string): string {
  const out: string[] = [], n = html.length;
  let from = 0, at = 0, depth = 0, over = 0, drawing = false, odd = false; // from: the first character not yet copied; over: tags left out and still open; odd: script and style may not be plain text from here on
  const leave = (start: number, end: number): void => { out.push(html.slice(from, start)); from = end; };
  while ((at = html.indexOf('<', at)) !== -1) {
    const start = at;
    if (html.startsWith('<!--', at)) { COMMENT_END.lastIndex = at + 4; const short = /^-?>/.exec(html.slice(at + 4, at + 6)); if (short) { at += 4 + short[0].length; continue; } const e = COMMENT_END.exec(html); if (!e) break; at = COMMENT_END.lastIndex; continue; }
    const closing = html.charCodeAt(at + 1) === 47, c = html.charCodeAt(at + (closing ? 2 : 1)) | 32;
    if (c < 97 || c > 122) { at++; continue; }
    let i = at + (closing ? 2 : 1); const nameAt = i;
    while (i < n) { const k = html.charCodeAt(i); if (isSpace(k) || k === 47 || k === 62) break; i++; }
    const name = i - nameAt > 40 ? '?' : html.slice(nameAt, i).toLowerCase();
    // To the end of the tag, past any '>' in quotes, counting attributes on the way.
    let quote = 0, gap = false, count = 0, extra = -1, before = 0;
    for (; i < n; i++) {
      const k = html.charCodeAt(i);
      if (quote) { if (k === quote) { quote = 0; gap = true; } continue; }
      if (k === 62) break;
      if ((k === 34 || k === 39) && before === 61) { quote = k; before = 0; continue; }
      if (isSpace(k) || k === 47) { gap = true; continue; }
      if (gap && k !== 61 && before !== 61 && ++count > MAX_ATTRIBUTES && extra === -1) extra = i;
      gap = false; before = k;
    }
    const end = Math.min(i + 1, n), selfClosed = html.charCodeAt(i - 1) === 47;
    at = end;
    if (extra !== -1) leave(extra, i);
    if (!closing && !odd && (name === 'script' || name === 'style')) { // an unfinished one runs to the end of the page
      const close = name === 'script' ? /<\/script[\s/>]/gi : /<\/style[\s/>]/gi; close.lastIndex = end; const m = close.exec(html);
      if (!m) break; at = m.index; continue;
    }
    if (name === 'svg' || name === 'math') { odd = true; drawing = !closing && !selfClosed; } else if (name === 'select') { odd = true; drawing = false; } else if (LEAVES_DRAWING.test(name)) drawing = false;
    if (FLAT.has(name) || name === 'script' || name === 'style') continue;
    if (closing) { if (over) { over--; leave(start, end); } else if (depth) depth--; }
    else if (selfClosed && (drawing || name === 'svg' || name === 'math')) continue; // elsewhere <div/> opens a div like any other
    else if (depth < MAX_DEPTH) depth++;
    else { over++; leave(start, end); }
  }
  return out.length ? out.join('') + html.slice(from) : html;
}

export function loadHtml(html: string): cheerio.CheerioAPI {
  const $ = cheerio.load(withinLimits(html));
  // In case a page finds a way past the count above: refused, not read for minutes.
  let level: unknown[] = [$.root()[0]], depth = 0;
  while (level.length) {
    if (++depth > MAX_DEPTH * 8) throw new Error('This page nests its tags too deeply to be read.');
    const next: unknown[] = []; for (const x of level) for (const c of (x as { children?: { children?: unknown[] }[] }).children ?? []) if (c.children) next.push(c);
    level = next;
  }
  return $;
}
