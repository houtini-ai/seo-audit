/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Sections of a site: named groups of addresses, such as "Guides" for /guides/*. Matched on the path, so
 * the same rule works here, in SQL and in the browser. An address counts in the first section it fits.
 */
export interface Section { name: string; patterns: string[] }
export const MOST_SECTIONS = 40;
const esc = (s: string): string => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const tidy = (p: string): string => { try { p = decodeURI(p); } catch { /* a stray % */ } return p.length > 1 ? p.replace(/\/+$/, '') : p; };
/** "/guides/*" is the folder and all in it; "/one" is that page; "blog.example.com/*" is a host. A * can stand anywhere. */
function rule(pattern: string): (host: string, path: string) => boolean {
  const p = pattern.trim().replace(/^https?:\/\//i, ''), cut = p.indexOf('/'), host = p.startsWith('/') || p.startsWith('*') ? '' : (cut < 0 ? p : p.slice(0, cut)).replace(/^www\./i, '').toLowerCase();
  const path = host ? (cut < 0 ? '/*' : p.slice(cut)) : p, folder = path.endsWith('/*') ? tidy(path.slice(0, -1)) : null;
  const re = new RegExp(`^${tidy(path).split(/\*+/).map(esc).join('.*')}$`);
  return (h, x) => (!host || h === host) && (re.test(x) || (folder != null && x === folder));
}
export function sectionMatcher(sections: Section[]): (url: string) => string | null {
  const l = sections.map(s => ({ name: s.name, rules: s.patterns.map(rule) })), held = new Map<string, string | null>();
  return url => {
    let r = held.get(url); if (r !== undefined) return r;
    let u: URL | null = null; try { u = new URL(url); } catch { /* not an address */ }
    const host = u?.hostname.replace(/^www\./, '') ?? '', path = tidy(u?.pathname ?? '');
    r = u ? l.find(s => s.rules.some(f => f(host, path)))?.name ?? null : null;
    if (held.size > 50000) held.clear();
    held.set(url, r); return r;
  };
}
/** One a line: "Guides = /guides/*, /how-to/*". */
export function readSections(text: string): Section[] {
  const out: Section[] = [];
  for (const line of text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    const cut = line.indexOf('='), name = line.slice(0, cut).trim(), patterns = line.slice(cut + 1).split(',').map(p => p.trim()).filter(Boolean);
    if (cut < 1 || !name || !patterns.length) throw new Error(`Write each section like this: Guides = /guides/*. This line is different: ${line.slice(0, 80)}`);
    if (name.length > 60) throw new Error(`"${name.slice(0, 40)}..." is too long for a name.`);
    const odd = patterns.find(p => !/^(\/|\*|https?:\/\/|[\w-]+(\.[\w-]+)+(\/|$))/i.test(p)); if (odd) throw new Error(`"${odd.slice(0, 60)}" should start with a /, like /guides/*.`);
    if (out.some(s => s.name.toLowerCase() === name.toLowerCase())) throw new Error(`"${name}" is there twice. Put its addresses on one line, with commas.`);
    out.push({ name, patterns });
  }
  if (out.length > MOST_SECTIONS) throw new Error(`Up to ${MOST_SECTIONS} sections.`);
  return out;
}
export const writeSections = (l: Section[]): string => l.map(s => `${s.name} = ${s.patterns.join(', ')}`).join('\n');
/** The site's biggest folders, when the user has not named any. Where nearly all sits in one folder, the folders in it. */
export function sectionsFromFolders(urls: string[], least = 5, most = 12): Section[] {
  const paths = urls.map(u => { try { return tidy(new URL(u).pathname).split('/').filter(Boolean); } catch { return []; } });
  const count = (inside: string[]): [string, number][] => { const m = new Map<string, number>(); for (const p of paths) if (p.length > inside.length + 1 && inside.every((x, i) => p[i] === x)) { const k = p[inside.length]; m.set(k, (m.get(k) ?? 0) + 1); } return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
  let inside: string[] = [], l = count(inside);
  if (l[0] && l[0][1] > paths.length * 0.8) { const deeper = count([l[0][0]]); if (deeper.filter(x => x[1] >= least).length > 1) { inside = [l[0][0]]; l = deeper; } }
  return l.filter(x => x[1] >= least).slice(0, most).map(([k]) => ({ name: k.replace(/[-_]+/g, ' ').replace(/^./, c => c.toUpperCase()).slice(0, 60), patterns: [`/${[...inside, k].join('/')}/*`] }));
}
