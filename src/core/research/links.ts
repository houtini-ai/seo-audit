/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { loadHtml } from '../safeHtml.js';
import type { DfsResponse } from '../DataForSeoClient.js';
import { baseDomain } from '../article.js';
import { itemsOf } from '../dfsTypes.js';
import { each, NotRead } from '../politeReader.js';
import { hostMatchesDomain } from '../serpHost.js';
import { hostFormForProperty, urlKey } from '../url-key.js';
import { domainArg, notes, num, short, type Ask, type View } from './base.js';
import { withSite } from './lists.js';
import { near, pathOf, sitePages } from './siteText.js';
import type { ResearchStore } from './store.js';
import { reread } from './reread.js';
import { AUTHORITY_NOTE, DASH_NOTE, type Cell, type Column } from './types.js';
import { figure, readTable, uploadPath } from '../uploads.js';

/** Links from other sites: won and lost, the pages that earn them, mentions that forgot theirs, and Google's own list. */
const DAY = 86400000, SPAM = 40;
/** Measured on live answers in October 2026: a base price, and a little for each row. */
export const linkPrice = (rows: number): number => 0.024 + rows * 0.000036;
const hostOf = (u: string | null | undefined): string => { try { return new URL(String(u)).hostname.replace(/^www\./, ''); } catch { return ''; } };
const dayOf = (s: unknown): string | null => (typeof s === 'string' && /^\d{4}-\d\d-\d\d/.test(s) ? s.slice(0, 10) : null);
const total = (r: DfsResponse): number | null => num((r as any).tasks?.[0]?.result?.[0]?.total_count);
const SITE: Column = { key: 'site', label: 'Site', kind: 'domain' }, RANK: Column = { key: 'rank', label: 'Site rank (0-100)', kind: 'num' };

// ── Links won and lost ───────────────────────────────────────────────────────────────────────
/** What another site's page says today: whether it links to the domain, and whether it names it. */
export function readMention(html: string, base: string, domain: string, name?: string, also?: string): { links: boolean; follow: boolean; names: boolean; also: boolean; quote: string | null } {
  const $ = loadHtml(html); let links = false, follow = false;
  $('a[href]').each((_, a) => { let h = ''; try { h = new URL($(a).attr('href')!, base).hostname; } catch { return; } if (!hostMatchesDomain(h, domain)) return; links = true; if (!/\b(?:nofollow|sponsored|ugc)\b/i.test($(a).attr('rel') ?? '')) follow = true; });
  $('script,style,noscript,template').remove(); $('p,li,td,h1,h2,h3,h4,div,br,section').append(' ');
  const text = $('body').text().replace(/\s+/g, ' '), at = name ? wordAt(text, name) : -1;
  const from = at < 0 ? 0 : Math.max(0, Math.max(...['. ', '! ', '? '].map(s => text.lastIndexOf(s, at))) + 2, at - 160);
  return { links, follow, names: at >= 0, also: !also || wordAt(text, also) >= 0, quote: at < 0 ? null : `${text.slice(from, at + 160).trim()}` };
}
/** The name as a word of its own: "Acme" is not in "Acmeology". */
export const wordAt = (text: string, name: string): number => { const m = new RegExp(`(?<![\\p{L}\\p{N}])${name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'iu').exec(text); return m ? m.index : -1; };

interface Backlink { site: string; from: string; to: string; anchor: string | null; follow: boolean; rank: number | null; spam: number | null; seen: string | null; title: string | null; broken: boolean; gone: boolean }
const backlink = (i: any): Backlink => ({
  site: String(i.domain_from ?? '').replace(/^www\./, ''), from: String(i.url_from ?? ''), to: String(i.url_to ?? ''), anchor: i.anchor || i.alt || null, follow: i.dofollow === true,
  rank: num(i.domain_from_rank), spam: num(i.backlink_spam_score), seen: null, title: i.page_from_title ?? null, broken: i.is_broken === true || Number(i.url_to_status_code) >= 400, gone: Number(i.page_from_status_code) >= 400,
});
const ROWS = 200, LOOK = 40;
export const linkChanges: View = {
  id: 'link-changes', group: 'Links', label: 'Links won and lost', question: 'Which sites started linking, and which stopped?',
  fields: [{ id: 'domain', kind: 'text', what: 'domain', label: 'Domain', example: 'example.com' }, { id: 'days', kind: 'choice', label: 'In the last', options: [{ value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '180', label: '6 months' }] }],
  title: a => `${domainArg(a.domain)}, ${a.days} days`,
  seconds: () => 60,
  plan: a => { const d = domainArg(a.domain); return [{ label: `Up to ${ROWS} sites that started linking to ${d}`, usd: linkPrice(ROWS) }, { label: `Up to ${ROWS} sites that stopped`, usd: linkPrice(ROWS) }]; },
  run: async (a, ctx) => {
    const d = domainArg(a.domain), since = `${new Date(Date.now() - Number(a.days) * DAY).toISOString().slice(0, 10)} 00:00:00 +00:00`;
    const ask = (status: 'live' | 'lost', field: string, step: string): Promise<DfsResponse> => ctx.paid(step, (dfs, o) => dfs.call('/v3/backlinks/backlinks/live', [{ target: d, mode: 'one_per_domain', limit: ROWS, backlinks_status_type: status, rank_scale: 'one_hundred', filters: [field, '>', since], order_by: ['domain_from_rank,desc'] }], o));
    const wonR = await ask('live', 'first_seen', 'Looking up new links'), lostR = await ask('lost', 'last_seen', 'Looking up lost links');
    const read = (r: DfsResponse, when: string): Backlink[] => (itemsOf(r) as any[]).map(i => ({ ...backlink(i), seen: dayOf(i[when]) }));
    const won = read(wonR, 'first_seen'), lost = read(lostR, 'last_seen'), poor = (b: Backlink): boolean => (b.spam ?? 0) >= SPAM;
    // The index says a link went; the page itself says whether it did.
    const look = lost.filter(b => !poor(b) && /^https?:/.test(b.from)).slice(0, LOOK); let done = 0;
    const now = new Map<Backlink, string>();
    await each(look, 6, async b => {
      try { const p = await ctx.visit(b.from), m = readMention(p.text, p.url, d); now.set(b, m.links ? 'The link is there' : hostOf(p.url) === hostOf(b.from) ? 'The page is up, the link is gone' : 'The page now goes to another site'); }
      catch (e) { now.set(b, e instanceof NotRead && (e.status === 404 || e.status === 410) ? 'The page is gone' : 'Could not be read'); }
      finally { ctx.say(`Looking at the pages that dropped a link: ${++done} of ${look.length}`); }
    });
    const act = (b: Backlink): string => { const n = now.get(b); return n === 'The link is there' ? 'Nothing: it is still linked' : b.broken ? 'Bring back or redirect your page' : n === 'The page is up, the link is gone' ? 'See why, and ask for it back if it was fair' : n === 'The page is gone' ? 'Nothing to ask for' : n ? 'Look yourself' : poor(b) ? 'Nothing: likely spam' : 'Look yourself'; };
    const really = lost.filter(b => now.get(b) !== 'The link is there'), ask4 = lost.filter(b => now.get(b) === 'The page is up, the link is gone').length, mine = [...lost, ...won].filter(b => b.broken && now.get(b) !== 'The page is gone').length, good = won.filter(b => b.follow && !poor(b));
    const cols = (when: string): Column[] => [SITE, { key: 'link', label: 'Linking page', kind: 'url' }, { key: 'to', label: 'Links to', kind: 'url' }, { key: 'anchor', label: 'Link text', kind: 'text' }, { key: 'follow', label: 'Followed', kind: 'text' }, RANK, { key: 'spam', label: 'Spam score (0-100)', kind: 'num' }, { key: 'seen', label: when, kind: 'text' }];
    const cells = (b: Backlink): Cell[] => [b.site, b.from, b.to, b.anchor, b.follow ? 'Yes' : 'No', b.rank, b.spam, b.seen];
    const wonN = total(wonR) ?? won.length, lostN = total(lostR) ?? lost.length;
    return {
      verdict: !won.length && !lost.length ? `Nothing changed in ${a.days} days that DataForSEO has seen.` : `${short(good.length)} ${good.length === 1 ? 'site' : 'sites'} worth having started linking to ${d} in ${a.days} days${ask4 ? `, and ${ask4} took a link off a page that is still up` : ''}.`,
      facts: [{ label: 'Sites with a new link', value: wonN, kind: 'num', note: `${short(good.length)}${won.length < wonN ? ` of the ${short(won.length)} shown` : ''} followed, with a low spam score` }, { label: 'Sites with a lost link', value: lostN, kind: 'num', note: lost.length > really.length ? `${lost.length - really.length} still there when we looked` : undefined }, { label: 'Took the link off', value: ask4, kind: 'num', note: `of ${short(look.length)} pages looked at` }, { label: 'Link to a broken page', value: mine, kind: 'num' }],
      charts: [],
      tables: [
        { id: 'lost', label: 'Lost', facet: 'now', contacts: 'site', columns: [...cols('Last seen'), { key: 'now', label: 'When we looked', kind: 'text' }, { key: 'do', label: 'What to do', kind: 'text' }], rows: lost.map(b => [...cells(b), now.get(b) ?? null, act(b)]), empty: 'No lost links were found.' },
        { id: 'won', label: 'New', facet: 'follow', columns: [...cols('First seen'), { key: 'do', label: 'What to do', kind: 'text' }], rows: won.map(b => [...cells(b), b.broken ? 'Bring back or redirect your page' : poor(b) ? 'Nothing: likely spam' : 'Nothing']), empty: 'No new links were found.' },
      ],
      notes: notes('One link is shown for each site.', (won.length === ROWS || lost.length === ROWS) && `Showing the ${ROWS} strongest of each.`, 'A site in "New" may have linked to you before from another page.', `Opened the ${short(look.length)} strongest pages that lost a link, one request a second to each site. A script can hide a link from us.`, 'Ask once, politely, and only where the link helped their readers. Never pay for one: that breaks Google\'s spam rules.', AUTHORITY_NOTE, DASH_NOTE),
    };
  },
};

// ── Pages with the most links, and the broken ones ───────────────────────────────────────────
interface Linked { domain: string; url: string; title: string | null; status: number | null; to: string | null; sites: number; followed: number | null; spam: number | null; rank: number | null }
const linkedPage = (domain: string) => (i: any): Linked => { const s = i.page_summary ?? {}; const n = num(s.referring_main_domains) ?? 0; return { domain, url: String(i.page ?? ''), title: i.meta?.title ?? null, status: num(i.status_code), to: i.location ?? null, sites: n, followed: s.referring_main_domains_nofollow == null ? null : Math.max(0, n - Number(s.referring_main_domains_nofollow)), spam: num(s.backlinks_spam_score), rank: num(s.rank) }; };
/** What an address says it is about, when its page is gone. */
export const slugWords = (u: string): string => pathOf(u).replace(/\.\w{2,5}$/, '').split('/').filter(Boolean).slice(-2).join(' ').replace(/[-_+%]|\d{5,}/g, ' ').replace(/\s+/g, ' ').trim();
const TOP = 100, CHECK = 60, ALIKE = 0.55, WHO = 5, WHO_ROWS = 50;
const domains = (a: Ask): string[] => { const l = [...new Set((a.rivals as string[] | null ?? []).map(domainArg))]; if (!l.length) throw new Error('Type at least one domain.'); if (l.length > 5) throw new Error('Up to 5 domains at a time.'); return l; };
export const linkedPages: View = {
  id: 'linked-pages', group: 'Links', label: 'Pages with the most links', question: 'What earns links here, and which linked pages of theirs are broken?',
  fields: [{ id: 'rivals', kind: 'lines', what: 'domain', label: 'Domains, one per line', example: 'example.com' }, { id: 'who', kind: 'tick', label: `List who links to the ${WHO} strongest broken pages`, on: false }],
  title: a => domains(a).join(', '), seconds: () => 90,
  plan: a => [...domains(a).flatMap(d => [{ label: `The ${TOP} pages of ${d} with the most links`, usd: linkPrice(TOP) }, { label: `Broken pages of ${d} that still have links`, usd: linkPrice(TOP) }]), ...(a.who ? [{ label: `Who links to the ${WHO} strongest broken pages`, usd: WHO * linkPrice(WHO_ROWS) }] : [])],
  run: async (a, ctx) => {
    const list = domains(a), best: Linked[] = [], broken: Linked[] = []; let more = 0;
    const get = (d: string, bad: boolean): Promise<DfsResponse> => ctx.paid(`${bad ? 'Broken pages with links' : 'Pages with the most links'}: ${d}`, (dfs, o) => dfs.call('/v3/backlinks/domain_pages/live', [{ target: d, limit: TOP, rank_scale: 'one_hundred', order_by: ['page_summary.referring_main_domains,desc'], ...(bad ? { filters: [['status_code', '>=', 400], 'and', ['page_summary.referring_main_domains', '>', 0]] } : {}) }], o));
    for (const d of list) {
      best.push(...(itemsOf(await get(d, false)) as any[]).map(linkedPage(d)).filter(p => p.sites > 0));
      const r = await get(d, true), l = (itemsOf(r) as any[]).map(linkedPage(d)); broken.push(...l); more += Math.max(0, (total(r) ?? l.length) - l.length);
    }
    broken.sort((x, y) => y.sites - x.sites || (x.spam ?? 0) - (y.spam ?? 0));
    const seen = new Map<Linked, string>(), look = broken.filter(p => /^https?:/.test(p.url) && slugWords(p.url)).slice(0, CHECK); let done = 0;
    await each(look, 5, async p => {
      try { const r = await ctx.visit(p.url); seen.set(p, pathOf(r.url) === '/' && pathOf(p.url) !== '/' ? 'Sent to the home page' : 'Works now'); }
      catch (e) { seen.set(p, e instanceof NotRead && (e.status === 404 || e.status === 410) ? 'Still broken' : 'Could not be checked'); }
      finally { ctx.say(`Checking broken pages: ${++done} of ${look.length}`); }
    });
    const dead = broken.filter(p => seen.get(p) === 'Still broken' || seen.get(p) === 'Sent to the home page'), ours = (d: string): boolean => !!a.siteUrl && hostMatchesDomain(d, hostOf(String(a.siteUrl).replace(/^sc-domain:/, 'https://')));
    const own = withSite(ctx.dataDir, a.siteUrl, adb => sitePages(adb).pages.filter(p => p.kind !== 'support')) ?? [], match = new Map<Linked, string>(), said = dead.filter(p => slugWords(p.url));
    if (own.length && said.length) {
      ctx.say('Comparing with your pages'); const v = await ctx.embed([...said.map(p => slugWords(p.url)), ...own.map(p => p.title)]);
      said.forEach((p, i) => { let k = -1, s = ALIKE; own.forEach((_, j) => { const n = near(v[i], v[said.length + j]); if (n > s) { s = n; k = j; } }); if (k >= 0) match.set(p, own[k].page); });
    }
    const who: Cell[][] = [];
    if (a.who) for (const p of dead.filter(x => (x.spam ?? 0) < SPAM).slice(0, WHO)) {
      const r = await ctx.paid(`Looking up who links to ${p.url}`, (dfs, o) => dfs.call('/v3/backlinks/backlinks/live', [{ target: p.url, mode: 'one_per_domain', limit: WHO_ROWS, backlinks_status_type: 'live', rank_scale: 'one_hundred', order_by: ['domain_from_rank,desc'] }], o));
      for (const b of (itemsOf(r) as any[]).map(backlink)) if ((b.spam ?? 0) < SPAM && !b.gone) who.push([b.from, b.site, p.url, b.anchor, b.follow ? 'Yes' : 'No', b.rank, match.get(p) ?? null]);
    }
    const act = (p: Linked): string => ours(p.domain) ? (match.has(p) ? 'Redirect it to your closest page' : 'Redirect it, or bring it back') : match.has(p) ? 'Offer your page to the sites that link to it' : own.length ? 'Consider making a page about this, then offer it' : 'Choose your site above to see what you could offer';
    const theirs = dead.filter(p => !ours(p.domain)), top = dead[0];
    return {
      verdict: top ? `${short(dead.length)} broken ${dead.length === 1 ? 'page still has' : 'pages still have'} links from other sites. The strongest, on ${top.domain}, is linked from ${short(top.sites)} ${top.sites === 1 ? 'site' : 'sites'}.` : 'No page that is broken today still has links worth going after.',
      facts: [{ label: 'Broken now, with links', value: dead.length, kind: 'num', note: `of ${short(look.length)} checked` }, { label: 'You have a page to offer', value: own.length ? theirs.filter(p => match.has(p)).length : null, kind: 'num' }, { label: 'Working again', value: [...seen.values()].filter(s => s === 'Works now').length, kind: 'num' }],
      charts: [],
      tables: [
        { id: 'broken', label: 'Broken, with links', facet: 'domain', columns: [{ key: 'page', label: 'Broken page', kind: 'url' }, { key: 'domain', label: 'Domain', kind: 'text' }, { key: 'sites', label: 'Sites linking to it', kind: 'num' }, { key: 'followed', label: 'Of those, followed', kind: 'num' }, { key: 'spam', label: 'Spam score (0-100)', kind: 'num' }, { key: 'now', label: 'When we looked', kind: 'text' }, { key: 'own', label: 'Your closest page', kind: 'url' }, { key: 'do', label: 'What to do', kind: 'text' }],
          rows: dead.map(p => [p.url, p.domain, p.sites, p.followed, p.spam, seen.get(p) ?? null, match.get(p) ?? null, act(p)]), empty: 'None found.' },
        ...(a.who ? [{ id: 'who', label: 'Who links to them', contacts: 'page' as const, facet: 'broken', columns: [{ key: 'link', label: 'Linking page', kind: 'url' }, SITE, { key: 'broken', label: 'Broken page it links to', kind: 'url' }, { key: 'anchor', label: 'Link text', kind: 'text' }, { key: 'follow', label: 'Followed', kind: 'text' }, RANK, { key: 'own', label: 'Your closest page', kind: 'url' }] as Column[], rows: who, empty: 'No links worth going after.' }] : []),
        { id: 'best', label: 'Most linked', facet: 'domain', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'title', label: 'Its title', kind: 'text' }, { key: 'domain', label: 'Domain', kind: 'text' }, { key: 'sites', label: 'Sites linking to it', kind: 'num' }, { key: 'followed', label: 'Of those, followed', kind: 'num' }, { key: 'spam', label: 'Spam score (0-100)', kind: 'num' }, { key: 'answer', label: 'Answers', kind: 'text' }],
          rows: best.sort((x, y) => y.sites - x.sites).map(p => [p.url, p.title, p.domain, p.sites, p.followed, p.spam, p.status == null ? null : p.status >= 400 ? `Broken (${p.status})` : p.status >= 300 ? 'Redirects' : 'Works']), empty: 'DataForSEO holds no links to these domains.' },
        { id: 'rest', label: 'Not claimed', about: 'Listed as broken by DataForSEO, but working today or not checked.', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'domain', label: 'Domain', kind: 'text' }, { key: 'sites', label: 'Sites linking to it', kind: 'num' }, { key: 'now', label: 'When we looked', kind: 'text' }], rows: broken.filter(p => !dead.includes(p)).map(p => [p.url, p.domain, p.sites, seen.get(p) ?? null]) },
      ],
      notes: notes(more > 0 && `${short(more)} more broken pages have links and are not shown: the ${TOP} with the most referring domains are, for each domain.`, broken.length > look.length && `Checked the ${short(look.length)} with the most links, one request a second to each site.`, !a.who && dead.length > 0 && 'Tick the box above to list who links to the strongest ones.', !!a.who && `Sites with a spam score of ${SPAM} or more are left out of "Who links to them".`,
        'The closest page is matched by meaning, from the words in the broken address. Open both before you offer it.', 'Sites linking are counted by DataForSEO, once for each domain.', DASH_NOTE),
    };
  },
};

// ── Mentions without a link ──────────────────────────────────────────────────────────────────
const FOUND = 100, OPEN = 60, FIT = 0.4;
const names = (a: Ask): string[] => { const l = [...new Set((a.names as string[] | null ?? []).map(n => n.replace(/["\\]/g, '').trim()).filter(n => n.length > 1))]; if (!l.length) throw new Error('Type the name people use for you.'); if (l.length > 3) throw new Error('Up to 3 names at a time.'); return l; };
export const mentions: View = {
  id: 'mentions', group: 'Links', label: 'Mentions without a link', question: 'Who writes about me but does not link?',
  fields: [{ id: 'names', kind: 'lines', what: 'keyword', label: 'Your name, or a product, one per line', example: 'Acme Tools' }, { id: 'domain', kind: 'text', what: 'domain', label: 'Domain they should link to', example: 'example.com' }, { id: 'also', kind: 'text', what: 'keyword', label: 'The page must also say (optional)', example: 'software' }],
  title: a => names(a).join(', '), seconds: () => 90,
  plan: a => { domainArg(a.domain); return names(a).map(n => ({ label: `Up to ${FOUND} sites that say "${n}"`, usd: linkPrice(FOUND) })); },
  run: async (a, ctx) => {
    const d = domainArg(a.domain), also = String(a.also ?? '').trim() || undefined, base = baseDomain(d), found = new Map<string, { url: string; site: string; name: string; title: string | null; rank: number | null; date: string | null }>(); let all = 0;
    for (const n of names(a)) {
      const r = await ctx.paid(`Looking for pages that say "${n}"`, (dfs, o) => dfs.call('/v3/content_analysis/search/live', [{ keyword: `"${n}"`, search_mode: 'one_per_domain', limit: FOUND, rank_scale: 'one_hundred', filters: ['main_domain', '<>', base], order_by: ['domain_rank,desc'] }], o));
      all += total(r) ?? 0;
      for (const i of itemsOf(r) as any[]) { const url = String(i.url ?? ''), site = hostOf(url); if (!site || hostMatchesDomain(site, base) || found.has(url)) continue; found.set(url, { url, site, name: n, title: i.content_info?.main_title ?? i.content_info?.title ?? null, rank: num(i.domain_rank), date: dayOf(i.content_info?.date_published) }); }
    }
    const list = [...found.values()].sort((x, y) => (y.rank ?? 0) - (x.rank ?? 0)), look = list.slice(0, OPEN), what = new Map<string, { state: string; quote: string | null }>(); let done = 0;
    await each(look, 6, async p => {
      try {
        const r = await ctx.visit(p.url), m = /html/.test(r.type) || !r.type ? readMention(r.text, r.url, d, p.name, also) : null;
        what.set(p.url, !m ? { state: 'Could not be read', quote: null } : m.links ? { state: 'Links to you', quote: m.quote } : !m.names ? { state: 'Does not say it now', quote: null } : !m.also ? { state: 'About something else', quote: m.quote } : { state: 'No link', quote: m.quote });
      } catch { what.set(p.url, { state: 'Could not be read', quote: null }); } finally { ctx.say(`Opening the pages: ${++done} of ${look.length}`); }
    });
    const of = (s: string): typeof look => look.filter(p => what.get(p.url)?.state === s), none = of('No link'), linked = of('Links to you');
    // The name can be a drink, a surname or another company: pages near what the user's own site is about come first.
    const own = withSite(ctx.dataDir, a.siteUrl, adb => sitePages(adb).pages.filter(p => p.kind !== 'support').slice(0, 300)) ?? [], fit = new Map<string, number>();
    if (own.length && none.length) {
      ctx.say('Comparing with what your site is about'); const v = await ctx.embed([...none.map(p => `${p.title ?? ''} ${what.get(p.url)!.quote ?? ''}`.slice(0, 500)), ...own.map(p => p.title)]);
      none.forEach((p, i) => fit.set(p.url, Math.max(...own.map((_, j) => near(v[i], v[none.length + j])))));
      const top = (p: { url: string }): number => Number((fit.get(p.url) ?? 0) >= FIT); none.sort((x, y) => top(y) - top(x) || (y.rank ?? 0) - (x.rank ?? 0));
    }
    const near1 = none.filter(p => (fit.get(p.url) ?? 0) >= FIT).length, said = names(a).map(n => `"${n}"`).join(' or ');
    return {
      verdict: none.length ? `${short(none.length)} ${none.length === 1 ? 'page says' : 'pages say'} ${said} and ${none.length === 1 ? 'does' : 'do'} not link to ${d}${own.length ? `. ${short(near1)} ${near1 === 1 ? 'is' : 'are'} on your subject` : ''}.` : list.length ? 'Every page that could be read and names you also links to you, or no longer names you.' : 'No other site was found saying that.',
      facts: [{ label: 'Say the name, no link', value: none.length, kind: 'num' }, { label: 'Of those, on your subject', value: own.length ? near1 : null, kind: 'num' }, { label: 'Already link', value: linked.length, kind: 'num' }, { label: 'Could not be read', value: of('Could not be read').length, kind: 'num', note: `of ${short(look.length)} opened` }],
      charts: [],
      tables: [
        { id: 'none', label: 'No link', read: true, facet: 'fit', contacts: 'page', columns: [{ key: 'page', label: 'Page', kind: 'url' }, SITE, { key: 'fit', label: 'On your subject', kind: 'text' }, { key: 'quote', label: 'What it says', kind: 'text' }, RANK, { key: 'date', label: 'Published', kind: 'text' }, { key: 'name', label: 'Name used', kind: 'text' }], rows: none.map(p => [p.url, p.site, !own.length ? null : (fit.get(p.url) ?? 0) >= FIT ? 'Yes' : 'Unlikely', what.get(p.url)!.quote, p.rank, p.date, p.name]), empty: 'None found.' },
        { id: 'rest', label: 'The others', facet: 'state', columns: [{ key: 'page', label: 'Page', kind: 'url' }, SITE, { key: 'state', label: 'When we looked', kind: 'text' }, RANK, { key: 'title', label: 'Its title', kind: 'text' }], rows: list.filter(p => what.get(p.url)?.state !== 'No link').map(p => [p.url, p.site, what.get(p.url)?.state ?? 'Not opened', p.rank, p.title]) },
      ],
      notes: notes(all > list.length && `DataForSEO holds about ${short(all)} mentions. This asked for the ${FOUND} strongest sites for each name, one page from each.`, list.length > look.length && `Opened the ${OPEN} on the strongest sites.`, own.length > 0 && '"On your subject" compares the page with your own page titles, by meaning. It is a guide: read what the page says.', !also && 'If the name means other things too, add a word the page must also say.',
        'Ask only where a link would help their reader. A mention without a link still counts for something, so never complain about one.', AUTHORITY_NOTE, DASH_NOTE),
    };
  },
};

// ── Google's own list ────────────────────────────────────────────────────────────────────────
export type LinkFile = { kind: 'links' | 'sites' | 'targets' | 'text'; rows: { at: string; date: string | null; a: number | null; b: number | null }[] };
const isUrl = (s: string): boolean => /^https?:\/\/\S+$/i.test(s), isHost = (s: string): boolean => /^(?:[a-z0-9-]+\.)+[a-z0-9-]{2,}$/i.test(s);
/** Which export this is, by what is in it: the headings come in the user's own language. */
export function readLinkFile(t: string[][], domain: string): LinkFile {
  const body = t.filter(r => r.some(c => isUrl(c) || isHost(c))), col = body[0]?.findIndex(c => isUrl(c) || isHost(c)) ?? -1;
  if (body.length && col >= 0) {
    const rows = body.filter(r => r[col]).map(r => { const rest = r.filter((_, i) => i !== col), n = rest.map(figure).filter((x): x is number => x != null); return { at: r[col], date: dayOf(rest.find(c => dayOf(c))), a: n[0] ?? null, b: n[1] ?? null }; });
    const mine = rows.filter(r => hostMatchesDomain(isUrl(r.at) ? hostOf(r.at) : r.at, domain)).length;
    if (rows.filter(r => isUrl(r.at)).length < rows.length / 2) return { kind: 'sites', rows };
    if (mine > rows.length / 2) { if (rows.every(r => r.a == null)) throw new Error('That is a list of your own pages with no link counts. Choose "Top linked pages", under External links.'); return { kind: 'targets', rows }; }
    return { kind: 'links', rows };
  }
  throw new Error('That does not look like a links export from Search Console. In the Links report, press "Export external links" and choose "Latest links", then CSV.');
}
export function saveLinkFile(s: ResearchStore, siteUrl: string, f: LinkFile, now = new Date().toISOString()): void {
  s.db.transaction(() => {
    const id = s.db.prepare('INSERT INTO google_links (site_url, kind, taken_at) VALUES (?,?,?)').run(siteUrl, f.kind, now).lastInsertRowid, put = s.db.prepare('INSERT OR IGNORE INTO google_link (import_id, at, date, a, b) VALUES (?,?,?,?,?)');
    for (const r of f.rows) put.run(id, r.at, r.date, r.a, r.b);
    // The newest and the ones before it, to compare: ten of a kind is plenty.
    s.db.prepare('DELETE FROM google_links WHERE site_url = ? AND kind = ? AND id NOT IN (SELECT id FROM google_links WHERE site_url = ? AND kind = ? ORDER BY id DESC LIMIT 10)').run(siteUrl, f.kind, siteUrl, f.kind);
  })();
}
const takes = (s: ResearchStore, siteUrl: string, kind: LinkFile['kind']): { taken: string; rows: LinkFile['rows'] }[] => (s.db.prepare('SELECT id, taken_at taken FROM google_links WHERE site_url = ? AND kind = ? ORDER BY id DESC LIMIT 2').all(siteUrl, kind) as { id: number; taken: string }[]).map(i => ({ taken: i.taken, rows: s.db.prepare('SELECT at, date, a, b FROM google_link WHERE import_id = ?').all(i.id) as LinkFile['rows'] }));
export const googleLinks: View = {
  id: 'google-links', group: 'Links', label: "Google's list of links", question: 'Which links does Google itself know about?', free: true, needsSite: true,
  fields: [{ id: 'file', kind: 'file', label: 'Links export from Search Console (CSV)', accept: '.csv,.tsv,.txt', help: 'In Search Console, open Links. "Export external links", then "Latest links", gives the linking pages. "Top linked pages" gives your pages that are linked to. Add one at a time.' }],
  title: a => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, ''), plan: () => [],
  run: async (a, ctx) => {
    const siteUrl = a.siteUrl!, domain = hostOf(siteUrl.replace(/^sc-domain:/, 'https://')), f = readLinkFile(readTable(uploadPath(ctx.dataDir, a.file)), domain);
    if (!f.rows.length) throw new Error('That file has no rows.');
    saveLinkFile(ctx.store, siteUrl, f);
    const L = takes(ctx.store, siteUrl, 'links'), S = takes(ctx.store, siteUrl, 'sites')[0], T = takes(ctx.store, siteUrl, 'targets')[0], hostForm = hostFormForProperty(siteUrl) ?? 'asis';
    const sites = new Map<string, { n: number; newest: string | null; page: string | null }>(), before = new Set((L[1]?.rows ?? []).map(r => hostOf(r.at)));
    for (const r of L[0]?.rows ?? []) { const h = hostOf(r.at); if (!h) continue; const x = sites.get(h) ?? { n: 0, newest: null, page: r.at }; x.n++; if (r.date && r.date > (x.newest ?? '')) { x.newest = r.date; x.page = r.at; } sites.set(h, x); }
    if (!L.length) for (const r of S?.rows ?? []) sites.set((isUrl(r.at) ? hostOf(r.at) : r.at).replace(/^www\./, ''), { n: r.a ?? 0, newest: null, page: null });
    const fresh = before.size ? [...sites.keys()].filter(h => !before.has(h)) : [], pages = withSite(ctx.dataDir, siteUrl, adb => new Map((adb.db.prepare('SELECT url_key k, status_code s, indexable i FROM pages').all() as { k: string; s: number | null; i: number }[]).map(r => [r.k, r]))) ?? new Map<string, { s: number | null; i: number }>();
    const targets = (T?.rows ?? []).map(r => { const p = pages.get(urlKey(r.at, { hostForm })), state = !pages.size ? null : !p ? 'Not in your last crawl' : p.s && p.s >= 400 ? `Broken (${p.s})` : p.s && p.s >= 300 ? 'Redirects' : !p.i ? 'Kept out of Google' : 'Works'; return { r, state: state as string | null, sure: true }; }).sort((x, y) => (y.r.b ?? 0) - (x.r.b ?? 0));
    // Google's file is new and the crawl may not be: a page is only called broken once it has been read again.
    const doubt = targets.filter(t => t.state && /^(?:Broken|Kept)/.test(t.state)), now = await reread(ctx, siteUrl, doubt.map(t => t.r.at));
    for (const t of doubt) { const l = now.get(t.r.at); if (l) t.state = l.status !== 200 ? `Broken (${l.status})` : l.why ? 'Kept out of Google' : 'Works now'; else { t.sure = false; t.state += ' at the last crawl, not confirmed'; } }
    const bad = targets.filter(t => t.sure && t.state && /^(?:Broken|Kept)/.test(t.state)), unread = doubt.filter(t => !t.sure).length;
    const order = [...sites].sort((x, y) => (y[1].newest ?? '').localeCompare(x[1].newest ?? '') || y[1].n - x[1].n);
    return {
      verdict: bad.length ? `${short(bad.length)} of your linked pages ${bad.length === 1 ? 'is' : 'are'} broken or kept out of Google, so ${bad.length === 1 ? 'its' : 'their'} links are wasted.` : before.size ? `${short(fresh.length)} ${fresh.length === 1 ? 'site is' : 'sites are'} new since the file you added on ${L[1].taken.slice(0, 10)}.` : sites.size ? `Google lists links from ${short(sites.size)} sites here. Add a newer file later to see what is new.` : `Google lists ${short(targets.length)} of your pages with links.`,
      facts: [{ label: 'Sites linking to you', value: sites.size || null, kind: 'num', note: L[0] ? `from ${short(L[0].rows.length)} links` : undefined }, { label: 'New since the last file', value: before.size ? fresh.length : null, kind: 'num' }, { label: 'Your linked pages', value: T ? targets.length : null, kind: 'num' }, { label: 'Of those, broken or hidden', value: T && pages.size && (bad.length || !unread) ? bad.length : null, kind: 'num', note: unread ? `${short(unread)} more not confirmed` : undefined }],
      charts: [],
      tables: [
        ...(targets.length ? [{ id: 'targets', label: 'Your linked pages', facet: 'state', columns: [{ key: 'page', label: 'Page', kind: 'url' }, { key: 'sites', label: 'Sites linking to it', kind: 'num' }, { key: 'links', label: 'Links', kind: 'num' }, { key: 'state', label: 'State', kind: 'text' }] as Column[], rows: targets.map(t => [t.r.at, t.r.b, t.r.a, t.state] as Cell[]) }] : []),
        ...(sites.size ? [{ id: 'sites', label: 'Sites', facet: 'isnew', columns: [SITE, { key: 'links', label: 'Links in the file', kind: 'num' }, { key: 'newest', label: 'Google last read one', kind: 'text' }, { key: 'page', label: 'That page', kind: 'url' }, { key: 'isnew', label: 'New since the last file', kind: 'text' }] as Column[], rows: order.map(([h, x]) => [h, x.n, x.newest, x.page, before.size ? (before.has(h) ? 'No' : 'Yes') : null] as Cell[]) }] : []),
      ],
      notes: notes('Google gives a sample of links, not all of them, and says nothing about which it counts.', before.size > 0 && 'A site missing from the new file has not necessarily stopped linking, so none is called lost.', !T && 'Add "Top linked pages" too, to find linked pages of yours that are broken.', !L.length && 'Add "Latest links" too, to see each linking page and its date.', doubt.length > 0 && `Pages that were broken or hidden at the last crawl were read again just now.${unread ? ` ${short(unread)} could not be${now.slowed ? ' because the site asked us to slow down' : ''}.` : ''} The rest are as the crawl found them.`, !!T && !pages.size && 'This site has not been crawled here, so its pages are not checked.', 'The file is deleted once it has been read. What it said is kept on this computer.', DASH_NOTE),
    };
  },
};
