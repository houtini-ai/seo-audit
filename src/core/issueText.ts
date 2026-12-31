/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { pagesFound } from './displayRules.js';

/** The words of a GitHub issue made from one audit issue. Pure, so that it can be tested. */
export interface IssueParts { site: string; title: string; fix: string; severity: string; section?: string; urls: string[]; total: number }
const LEVEL: Record<string, string> = { crit: 'critical', high: 'high', med: 'medium', low: 'low', info: 'for information' };
/** "owner/name", from that or from a github.com address. */
export function repoName(v: string): string | null {
  const m = /^(?:https?:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/.*)?$/.exec(v.trim());
  return m && !/^\.+$/.test(m[2]) ? `${m[1]}/${m[2]}` : null;
}
// GitHub notifies whoever an @name belongs to, and links #numbers to other issues: neither is meant here.
const quiet = (s: string): string => s.replace(/[@#]/g, c => `${c}\u200b`);
export function issueText(p: IssueParts): string {
  return [`**${quiet(p.title)}** on ${p.site}${p.section ? `, in ${quiet(p.section)}` : ''}. Severity: ${LEVEL[p.severity] ?? p.severity}.`, ...(p.fix ? ['', '### What to do', '', quiet(p.fix)] : []),
    ...(p.urls.length ? ['', `### Pages (${p.urls.length < p.total ? `the ${p.urls.length} most valuable of ${p.total}` : p.total})`, '', ...p.urls.map(u => `- [ ] <${u.replace(/[<>\s]/g, encodeURIComponent)}>`)] : []), '', 'Found by SEO Audit Console.'].join('\n');
}
/** GitHub refuses very long addresses, so a long text is cut at a line and said to be. */
export function issueLink(repo: string, title: string, text: string, most = 6000): { url: string; cut: boolean } {
  const make = (t: string): string => `https://github.com/${repo}/issues/new?${new URLSearchParams({ title, body: t })}`;
  let lines = text.split('\n'), url = make(text); if (url.length <= most) return { url, cut: false };
  while (lines.length > 1 && url.length > most) { lines = lines.slice(0, -1); url = make(`${lines.join('\n')}\n\nThe rest of the list did not fit.`); }
  return { url, cut: true };
}
/** What stands behind an issue, in words. Labels: D a fact from the crawl or a stored row, N a judgement, G uses Search Console. */
export function evidenceText(labels: string | null | undefined): string {
  let l: string[] = []; try { l = JSON.parse(labels || '[]') as string[]; } catch { /* none noted */ }
  if (!l.length) return '';
  const gsc = l.includes('G');
  return l.includes('N') ? `A judgement${gsc ? ', made from Search Console data' : ''}: check it before acting.` : `A measured fact, from ${gsc ? (l.includes('D') ? 'your crawl and Search Console' : 'Google\'s own data') : 'your crawl'}.`;
}
/** "3 pages", and the real number where only the first 500 are kept. */
export function pagesText(c: { urls?: number; capped?: { found: number | null } }, num: (n: number) => string): string {
  const n = pagesFound(c);
  return `${c.capped && c.capped.found == null ? 'at least ' : ''}${num(n)} page${n === 1 ? '' : 's'}`;
}

/** "https://site/long/file.css?ver=3 (12 pages)" made short: no domain of our own, no query string. */
export function shortAddress(text: string, siteUrl: string): string {
  const m = /^(https?:\/\/\S+)(.*)$/.exec(text); if (!m) return text;
  const bare = (h: string): string => h.toLowerCase().replace(/^www\./, ''), own = bare(siteUrl.replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/[/:].*$/, ''));
  try {
    const u = new URL(m[1]), family = /[?&]family=([^:&|]+)/.exec(u.search)?.[1];
    return `${bare(u.hostname) === own ? '' : u.hostname}${u.pathname}${family ? ` (font: ${family.replace(/\+/g, ' ')})` : ''}${m[2]}`;
  } catch { return text; }
}
