/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { scanTypedNodes, typesOf, ORGANIZATION_TYPES } from '../../audit/schemaTypes.js';
import type { AuditDatabase } from '../AuditDatabase.js';
import { gscFreshness } from '../gscFreshness.js';
import { queryRowsFor } from '../gscQueryTotals.js';
import { hasGscRows } from '../gscRows.js';
import { each, NotRead } from '../politeReader.js';
import { normaliseDomain } from '../portfolioTarget.js';
import { notes, round, short, type RunCtx, type View } from './base.js';
import { cleanKeyword, withSite, words } from './lists.js';
import { reread } from './reread.js';

/** Whether machines can tell who is behind the site: its own markup, the profiles that name it, and Wikidata. */
export type Verdict = 'Yes' | 'No' | 'Partly' | 'Not measured';
export interface Check { what: string; result: Verdict; detail: string; todo: string | null; url: string | null }
/** Wikidata's properties for the profiles a business links to. */
const PROFILES: [RegExp, string, string][] = [
  [/(?:^|\.)(?:twitter|x)\.com$/, 'P2002', 'X'], [/(?:^|\.)facebook\.com$/, 'P2013', 'Facebook'], [/(?:^|\.)instagram\.com$/, 'P2003', 'Instagram'],
  [/(?:^|\.)linkedin\.com$/, 'P4264', 'LinkedIn'], [/(?:^|\.)youtube\.com$/, 'P2397', 'YouTube'], [/(?:^|\.)github\.com$/, 'P2037', 'GitHub'],
];
const lastPart = (u: string): string => { try { return new URL(u).pathname.split('/').filter(Boolean).pop()?.replace(/^@/, '').toLowerCase() ?? ''; } catch { return ''; } };
const hostOf = (u: string): string => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const same = (a: string, b: string): boolean => { const n = (s: string): string => s.toLowerCase().replace(/\b(?:ltd|limited|inc|llc|plc|gmbh|corp|co|pty)\b\.?/g, '').replace(/[^\p{L}\p{N}]/gu, ''); return !!n(a) && n(a) === n(b); };

export interface Item { id: string; label: string | null; about: string | null; claims: Record<string, string[]>; wikipedia: string | null }
export function itemOf(e: any, lang: string): Item {
  const claims: Record<string, string[]> = {};
  for (const [p, l] of Object.entries(e?.claims ?? {}) as [string, any[]][]) claims[p] = l.map(c => c?.mainsnak?.datavalue?.value).filter(v => typeof v === 'string');
  return { id: e?.id, label: e?.labels?.[lang]?.value ?? null, about: e?.descriptions?.[lang]?.value ?? null, claims, wikipedia: e?.sitelinks?.[`${lang}wiki`]?.title ?? null };
}
/** The item whose official website is this site. A shared name alone proves nothing. */
export async function findItem(ctx: Pick<RunCtx, 'sources'>, name: string | null, domain: string, declared: string | null): Promise<Item | null> {
  const get = (q: Record<string, string>): Promise<any> => ctx.sources.json('wikidata', `https://www.wikidata.org/w/api.php?${new URLSearchParams({ ...q, format: 'json' })}`);
  const ids = new Set<string>(declared ? [declared] : []);
  if (name) for (const s of (await get({ action: 'wbsearchentities', type: 'item', language: 'en', limit: '7', search: name })).search ?? []) ids.add(s.id);
  for (const s of (await get({ action: 'query', list: 'search', srnamespace: '0', srlimit: '5', srsearch: `"${domain}"` })).query?.search ?? []) if (/^Q\d+$/.test(s.title)) ids.add(s.title);
  if (!ids.size) return null;
  const r = await get({ action: 'wbgetentities', ids: [...ids].slice(0, 13).join('|'), props: 'labels|descriptions|claims|sitelinks', languages: 'en', sitefilter: 'enwiki' });
  return (Object.values(r.entities ?? {}) as any[]).map(e => itemOf(e, 'en')).find(i => (i.claims.P856 ?? []).some(u => hostOf(u) === domain)) ?? null;
}

interface Home { u: string; title: string | null; j: string | null; og: string | null }
export const brandCheck: View = {
  id: 'brand-check', group: 'Site plan', label: 'Brand check', question: 'Can search engines tell who we are?', free: true, needsSite: true, fields: [],
  title: a => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, ''),
  plan: () => [], seconds: () => 30,
  run: async (a, ctx) => {
    const domain = normaliseDomain(a.siteUrl!.replace(/^sc-domain:/, '')).replace(/^www\./, '');
    const homeOf = (adb: AuditDatabase): Home | null => (adb.db.prepare(`SELECT url_key u, title, json_ld j, og_tags og FROM pages WHERE status_code = 200 AND is_internal IS NOT 0`).all() as Home[]).find(p => { try { return new URL(p.u).pathname === '/' && !new URL(p.u).search; } catch { return false; } }) ?? null;
    const stored = withSite(ctx.dataDir, a.siteUrl, homeOf);
    if (!stored) throw new Error('Your home page is not in the last crawl. Crawl the site first: it is free.');
    // Profiles and Wikidata are read now, so your markup is too.
    const again = await reread(ctx, a.siteUrl!, [stored.u]), now = again.get(stored.u)?.page ?? null, home: Home = now ? { u: stored.u, title: now.title, j: now.jsonLd, og: now.ogTags } : stored;
    const d = withSite(ctx.dataDir, a.siteUrl, adb => {
      const end = hasGscRows(adb.db) ? gscFreshness(adb.db).effectiveMax : null;
      const rank = (q: string): { i: number; p: number | null; c: number } | null => end ? adb.db.prepare(`SELECT COALESCE(SUM(impressions), 0) i, COALESCE(SUM(clicks), 0) c, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) p FROM ${queryRowsFor(adb.db, end, 90).table} WHERE query = ? AND date > date(?, '-90 days') AND date <= ?`).get(q, end, end) as { i: number; p: number | null; c: number } : null;
      const scan = scanTypedNodes(home.j), org = scan.nodes.filter(n => typesOf(n).some(t => ORGANIZATION_TYPES.has(t))).sort((x, y) => Number(!!y.sameAs) - Number(!!x.sameAs))[0] ?? null;
      const name = typeof org?.name === 'string' ? org.name as string : null; let siteName: string | null = null;
      try { const og = JSON.parse(home.og ?? '{}'); siteName = og['og:site_name'] ?? og.site_name ?? null; } catch { /* none */ }
      return { home, org, cut: scan.truncated, name, siteName, rank: rank(cleanKeyword(name ?? siteName ?? domain.split('.')[0])) };
    });
    if (!d) throw new Error('This site has no data here yet. Crawl it first: it is free.');
    const name = d.name ?? d.siteName, sameAs = [...new Set([d.org?.sameAs ?? []].flat().filter((u: unknown): u is string => typeof u === 'string' && /^https?:\/\//.test(u)))], out: Check[] = [];
    const add = (what: string, result: Verdict, detail: string, todo: string | null = null, url: string | null = null): void => { out.push({ what, result, detail, todo, url }); };
    add('The home page names the organisation in its markup', d.org ? 'Yes' : d.cut ? 'Not measured' : 'No', d.org ? `As "${d.name ?? 'no name given'}"` : d.cut ? 'There was too much markup to read it all' : 'No Organization markup was found', d.org ? (d.name ? null : 'Add its name.') : d.cut ? null : 'Add Organization markup with your name, logo, address and profile links.', d.home.u);
    if (d.name && d.siteName) add('The name is the same in the markup and the page', same(d.name, d.siteName) ? 'Yes' : 'No', `"${d.name}" and "${d.siteName}"`, same(d.name, d.siteName) ? null : 'Use one name in both.', d.home.u);
    if (name) add('The home page title says the name', [...words(name)].every(w => words(d.home!.title ?? '').has(w)) || (d.home.title ?? '').toLowerCase().replace(/\W/g, '').includes(name.toLowerCase().replace(/\W/g, '')) ? 'Yes' : 'No', `"${d.home.title ?? ''}"`, null, d.home.u);
    add('Its markup links to your profiles elsewhere', sameAs.length ? 'Yes' : 'No', sameAs.length ? `${sameAs.length}: ${sameAs.map(hostOf).join(', ')}` : 'No profile links (sameAs) were found', sameAs.length ? null : 'List the profiles you run: LinkedIn, YouTube, GitHub, trade bodies.');
    ctx.say(`Opening ${sameAs.length} profiles`);
    await each(sameAs.slice(0, 15), 3, async u => {
      const at = hostOf(u);
      try {
        const p = await ctx.visit(u), back = p.text.toLowerCase().includes(domain), wall = /\/(?:login|authwall|checkpoint)/i.test(p.url);
        if (wall) add(`Your ${at} profile links back`, 'Not measured', 'It asks readers to sign in', null, u);
        else add(`Your ${at} profile links back`, back ? 'Yes' : 'No', back ? `It names ${domain}` : `${domain} was not found on it. It may be added by a script, which is not read here`, back ? null : 'Check that the profile gives your website.', u);
      } catch (e) {
        const gone = e instanceof NotRead && e.reason === 'http' && /\b(?:404|410)\b/.test(e.message);
        add(gone ? `Your ${at} profile exists` : `Your ${at} profile links back`, gone ? 'No' : 'Not measured', e instanceof Error ? e.message : String(e), gone ? 'Correct or remove this link in your markup.' : null, u);
      }
    });
    ctx.say('Looking for you on Wikidata');
    const declared = sameAs.map(u => /wikidata\.org\/(?:wiki|entity)\/(Q\d+)/.exec(u)?.[1]).find(Boolean) ?? null;
    let item: Item | null = null, failed: string | null = null;
    try { item = await findItem(ctx, name, domain, declared); } catch (e) { failed = e instanceof Error ? e.message : String(e); }
    const wd = item && `https://www.wikidata.org/wiki/${item.id}`;
    if (failed) add('Wikidata has an item for you', 'Not measured', failed);
    else if (!item) add('Wikidata has an item for you', 'No', declared ? `Your markup points at ${declared}, whose website is not ${domain}` : `No item gives ${domain} as its website. That is normal for a small business: an item with no independent sources is likely to be deleted`, declared ? 'Remove or correct the Wikidata link in your markup.' : null);
    else {
      add('Wikidata has an item for you', 'Yes', `${item.id}: ${item.label ?? 'no English name'}${item.about ? `, ${item.about}` : ''}`, null, wd);
      if (name) add('Wikidata uses the same name', item.label && same(item.label, name) ? 'Yes' : 'No', `"${item.label ?? ''}" there, "${name}" here`, null, wd);
      if (declared !== item.id) add('Your markup points at that item', 'No', 'It is not among your profile links', `Add ${wd} to sameAs.`, wd);
      for (const [re, prop, label] of PROFILES) {
        const here = sameAs.filter(u => re.test(hostOf(u))).map(lastPart), there = (item.claims[prop] ?? []).map(x => x.toLowerCase().replace(/^@/, ''));
        // Wikidata may hold the number of a channel or company where your link holds its name. That is no disagreement.
        const id = (x: string): boolean => (label === 'YouTube' ? /^uc[\w-]{22}$/.test(x) : /^\d+$/.test(x)), alike = here.filter(h => there.some(t => id(t) === id(h)));
        if (there.length && here.length && !alike.length) add(`Your ${label} profile agrees with Wikidata`, 'Not measured', `Wikidata has the ${id(there[0]) ? 'number' : 'name'} "${there[0]}", your link has "${here[0]}". Open both to compare them`, null, wd);
        else if (there.length) add(`Your ${label} profile agrees with Wikidata`, !here.length ? 'Partly' : here.some(h => there.includes(h)) ? 'Yes' : 'No', !here.length ? `Wikidata has "${there[0]}", your markup has none` : `"${here[0]}" here, "${there[0]}" there`, !here.length ? 'If it is yours, add it to your markup.' : here.some(h => there.includes(h)) ? null : 'Find out which is right.', wd);
      }
      add('Wikipedia has an article about you', item.wikipedia ? 'Yes' : 'No', item.wikipedia ?? 'None in English', null, item.wikipedia ? `https://en.wikipedia.org/wiki/${encodeURIComponent(item.wikipedia.replace(/ /g, '_'))}` : null);
    }
    const r = d.rank; if (name) add('You come first when people search your name', !r || !r.i || r.p == null ? 'Not measured' : r.p < 1.5 ? 'Yes' : r.p <= 3 ? 'Partly' : 'No', !r ? 'No Search Console data here' : !r.i ? `Nobody was shown you for "${cleanKeyword(name)}" in 90 days` : `Average place ${round(r.p, 1)}, shown ${short(r.i)} times in 90 days`, r?.p != null && r.p > 3 ? 'See who ranks above you. The name may belong to something better known.' : null);
    const bad = out.filter(c => c.result === 'No' && c.todo), yes = out.filter(c => c.result === 'Yes').length, known = out.filter(c => c.result !== 'Not measured').length, turn: Verdict[] = ['No', 'Partly', 'Not measured', 'Yes'];
    out.sort((x, y) => Number(!!y.todo) - Number(!!x.todo) || turn.indexOf(x.result) - turn.indexOf(y.result));
    return {
      verdict: `${name ? `"${name}": ` : ''}${yes} of ${known} checks pass.${bad.length ? ` First: ${bad[0].todo}` : ' Nothing needs fixing.'}`,
      facts: [{ label: 'Checks passed', value: yes, kind: 'num', note: `of ${known} that could be made` }, { label: 'Profiles linked', value: sameAs.length, kind: 'num' }, { label: 'On Wikidata', value: failed ? null : item ? 'Yes' : 'No', kind: 'text' }],
      charts: [],
      tables: [{ id: 'checks', label: 'Checks', read: true, facet: 'result', columns: [{ key: 'what', label: 'Check', kind: 'text' }, { key: 'result', label: 'Result', kind: 'text' }, { key: 'detail', label: 'What was found', kind: 'text' }, { key: 'todo', label: 'What to do', kind: 'text' }, { key: 'url', label: 'Where', kind: 'url' }], rows: out.map(c => [c.what, c.result, c.detail, c.todo, c.url]) }],
      notes: notes(now ? 'Your home page and your profiles were read just now, as a polite visitor.' : `Your home page could not be read just now${again.slowed ? ' because the site asked us to slow down' : ''}, so its markup is as it was at the last crawl. Profiles were opened now.`, 'Many social networks refuse automated readers, so their profiles often show "Not measured". That is not a fault.', 'These help Google match the facts about you. None of them promises a knowledge panel or a better ranking.', sameAs.length > 15 && `Opened the first 15 of ${sameAs.length} profiles.`),
    };
  },
};
