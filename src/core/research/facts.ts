/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { newestSchemaDate } from '../../audit/checks.js';
import type { AuditDatabase } from '../AuditDatabase.js';
import { reread } from './reread.js';
import { checkClaims, isOfficial, volatileClaims, type Claim, type Source, type Verdict } from '../factCheck.js';
import { isForum } from '../aiAnswer.js';
import { gscFreshness } from '../gscFreshness.js';
import { pageRowsFor } from '../gscPageTotals.js';
import { targetForProperty } from '../portfolioTarget.js';
import { hostMatchesDomain } from '../serpHost.js';
import type { Gap } from './aigaps.js';
import { notes, short, shortTitle, type RunCtx, type View } from './base.js';
import { withSiteAsync } from './lists.js';
import { DASH_NOTE, type Cell } from './types.js';

/** Facts on the site's pages that may have gone out of date. The list is free and exact; the reading needs the user's own Gemini key. */
/** Words alone: how a sentence was split into tags does not matter. */
const said = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const DAYS = 28, PER_READ = 20, MOST_CLAIMS = 40, MOST_SOURCES = 6, SOURCE_CHARS = 60000, SHOWN = 1000;
interface PageClaims { page: string; title: string; claims: Claim[]; clicks: number | null; dated: string | null; weight: number }

/** Pages with facts that change, the ones read most and dated longest ago first. */
export function pagesToCheck(adb: AuditDatabase): PageClaims[] {
  const end = gscFreshness(adb.db).effectiveMax, clicks = new Map<string, number>();
  if (end) for (const r of adb.db.prepare(`SELECT page_key k, SUM(clicks) c FROM ${pageRowsFor(adb.db, end, DAYS).table} WHERE page_key IS NOT NULL AND date > date(?, '-${DAYS} days') AND date <= ? GROUP BY page_key`).all(end, end) as { k: string; c: number }[]) clicks.set(r.k, r.c);
  const out: PageClaims[] = [];
  for (const p of adb.db.prepare('SELECT url_key page, title, json_ld jl, body_chunks b FROM pages WHERE indexable = 1 AND status_code = 200 AND body_chunks IS NOT NULL').iterate() as Iterable<{ page: string; title: string | null; jl: string | null; b: string }>) {
    let claims: Claim[] = [];
    try { claims = volatileClaims(JSON.parse(p.b)); } catch { continue; }
    if (!claims.length) continue;
    const dated = newestSchemaDate(p.jl)?.slice(0, 10) ?? null, months = dated ? Math.max(0, (Date.now() - Date.parse(dated)) / 2_629_800_000) : 6, c = clicks.get(p.page) ?? 0;
    out.push({ page: p.page, title: p.title ?? '', claims, clicks: end ? c : null, dated, weight: Math.log2(2 + c) * Math.min(claims.length, 20) * (1 + Math.min(months, 24) / 6) });
  }
  return out.sort((a, b) => b.weight - a.weight);
}
/** What the page itself links to as its sources: never the site's own pages, a forum, a shop, a share button or a link every page carries. */
export function sourcesOf(adb: AuditDatabase, page: string, domain: string, about: string): string[] {
  const pages = (adb.db.prepare('SELECT COUNT(*) n FROM pages WHERE indexable = 1').get() as { n: number }).n;
  const all = adb.db.prepare(`SELECT target_url url, target_key k, (SELECT COUNT(DISTINCT source_key) FROM links x WHERE x.target_key = links.target_key) n FROM links WHERE source_key = ? AND is_internal = 0 AND placement = 'body' GROUP BY target_key`).all(page) as { url: string; n: number }[];
  return all.flatMap(({ url, n }) => {
    let u: URL; try { u = new URL(url); } catch { return []; }
    const host = u.hostname.replace(/^www\./, '');
    if (!/^https?:$/.test(u.protocol) || (u.pathname === '/' && !u.search) || n > Math.max(5, pages * 0.2) || [...u.searchParams.values()].some(v => v.includes(domain)) || hostMatchesDomain(host, domain) || isForum(host) || SHOPS.test(host)
      // The site's own account elsewhere ("github.com/example") is still the site.
      || u.pathname.toLowerCase().split('/')[1]?.startsWith(domain.split('.')[0])) return [];
    return [{ url, official: isOfficial(host, about) }];
  }).sort((a, b) => Number(b.official) - Number(a.official)).slice(0, MOST_SOURCES).map(x => x.url);
}
/** A shop's page changes by the hour and by the visitor, and says what a seller typed. */
const SHOPS = /(?:^|\.)(?:amazon|ebay|aliexpress|etsy|walmart|bestbuy|newegg)\.[a-z.]+$|^amzn\.to$/;
const FIRST: Verdict['state'][] = ['Wrong', 'Out of date', 'May be wrong', 'Agrees', 'Could not check'];

export const facts: View = {
  id: 'facts', group: 'Your plan', label: 'Facts to check', question: 'Which facts on my pages may be out of date?', needsSite: true,
  fields: [{ id: 'pages', kind: 'choice', label: 'Check against sources', options: [{ value: '0', label: 'No, only list them' }, { value: '3', label: 'The first 3 pages' }, { value: '10', label: 'The first 10 pages' }], help: "Fetches the sources your pages link to, and has Gemini compare them using your own key (GEMINI_API_KEY). Google bills that key, not DataForSEO. On Gemini's free tier Google may use what is sent to improve its products. Only text from public pages is sent, never your Search Console data." }],
  title: a => `${String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, '')}${a.pages === '0' ? '' : `, ${a.pages} pages checked`}`,
  plan: a => (a.pages === '0' ? [] : [{ label: `Reading ${a.pages} pages with your own Gemini key`, usd: 0 }]),
  run: async (a, ctx: RunCtx) => {
    const n = Number(a.pages), d = targetForProperty(a.siteUrl!);
    if (n && !ctx.reader) throw new Error('Checking needs your own Gemini key (GEMINI_API_KEY), and none is set. You can list the facts without it, then ask Claude in chat to check a page against its sources.');
    const r = await withSiteAsync(ctx.dataDir, a.siteUrl, async adb => {
      const all = pagesToCheck(adb), read: { p: PageClaims; verdicts: Verdict[]; sources: number; error: string | null; gone: number; old: boolean; slowed: boolean }[] = [];
      for (const [i, p] of all.slice(0, n).entries()) {
        ctx.say(`Checking page ${i + 1} of ${Math.min(n, all.length)}`);
        // The words come from the crawl and the sources are read now, so a sentence already corrected must not be called wrong.
        const again = await reread(ctx, a.siteUrl!, [p.page]), has = said((again.get(p.page)?.page?.bodyChunks ?? []).map(c => `${c.heading} ${c.text}`).join(' ')), still = has ? p.claims.filter(c => has.includes(said(c.text))) : p.claims;
        const urls = sourcesOf(adb, p.page, d, `${p.title} ${p.claims.map(c => c.text).join(' ')}`), sources: Source[] = [];
        if (still.length) for (const url of urls) try { const s = await ctx.readPage(url, SOURCE_CHARS); sources.push({ url, host: new URL(url).hostname.replace(/^www\./, ''), title: s.title, text: s.content }); } catch { /* a source that can't be read settles nothing */ }
        const claims = still.slice(0, MOST_CLAIMS), verdicts: Verdict[] = []; let error: string | null = null;
        try { for (let j = 0; j < claims.length; j += PER_READ) verdicts.push(...(await checkClaims(ctx.reader!, { title: p.title, domain: d }, claims.slice(j, j + PER_READ), sources)).verdicts); }
        catch (e) { error = e instanceof Error ? e.message : String(e); if (!read.length) throw e; }
        if (!has) for (const v of verdicts) if (v.state === 'Wrong' || v.state === 'Out of date') { v.state = 'May be wrong'; v.why = `Your page could not be read again, so this is what it said at the last crawl. ${v.why}`; }
        read.push({ p, verdicts, sources: sources.length, error, gone: p.claims.length - still.length, old: !has, slowed: again.slowed });
        const sure = verdicts.filter(v => v.state === 'Wrong' || v.state === 'Out of date');
        if (!error && has) ctx.store.saveGaps(a.siteUrl!, 'facts', p.page, sure.length ? [{ kind: 'fact', query: p.title, what: `Correct ${sure.length === 1 ? 'a fact' : `${sure.length} facts`} on "${shortTitle(p.title)}"`, why: `"${sure[0].claim.text.slice(0, 160)}" The source says: "${(sure[0].quote ?? '').slice(0, 160)}"`, page: p.page, volume: null, seen: sure.length, of: verdicts.length, state: null, needs: null } as Gap] : []);
        if (error) break;
      }
      return { all, read };
    });
    if (!r) throw new Error('This site has no data here yet. Crawl it first.');
    const claims = r.all.flatMap(p => p.claims.map(c => ({ p, c }))), done = r.read.flatMap(x => x.verdicts.map(v => ({ x, v }))), count = (s: Verdict['state']): number => done.filter(({ v }) => v.state === s).length, bad = count('Wrong') + count('Out of date'), settled = done.length - count('Could not check');
    const failed = r.read.find(x => x.error), bare = r.read.filter(x => !x.sources).length, gone = r.read.reduce((s, x) => s + x.gone, 0), old = r.read.filter(x => x.old).length;
    const PAGE = { key: 'page', label: 'Page', kind: 'url' as const };
    return {
      verdict: n ? (bad ? `${short(bad)} ${bad === 1 ? 'fact is' : 'facts are'} wrong or out of date. Open the source before you change anything.` : settled ? 'No fact was found to be wrong. Facts that could not be checked are listed as such.' : done.length ? 'None of these facts could be checked: the sources your pages link to do not settle them.' : null) : claims.length ? `${short(claims.length)} facts on ${short(r.all.length)} pages can go out of date. Start with the pages at the top.` : null,
      facts: [{ label: 'Pages with facts that change', value: r.all.length, kind: 'num' }, { label: 'Facts on them', value: claims.length, kind: 'num' }, ...(n ? [{ label: 'Settled by a source', value: settled, kind: 'num' as const }, { label: 'Wrong or out of date', value: bad, kind: 'num' as const }, { label: 'May be wrong', value: count('May be wrong'), kind: 'num' as const }, { label: 'Could not check', value: count('Could not check'), kind: 'num' as const }] : [])],
      charts: [],
      tables: [
        ...(n ? [{ id: 'checked', label: 'Checked', read: true as const, facet: 'state', columns: [{ key: 'state', label: 'Result', kind: 'text' as const }, { key: 'claim', label: 'Your page says', kind: 'text' as const }, { key: 'value', label: 'It should say', kind: 'text' as const }, { key: 'quote', label: 'The source says', kind: 'text' as const }, { key: 'source', label: 'Source', kind: 'url' as const }, PAGE, { key: 'why', label: 'Why', kind: 'text' as const }],
          rows: [...done].sort((x, y) => FIRST.indexOf(x.v.state) - FIRST.indexOf(y.v.state)).map(({ x, v }): Cell[] => [v.state, v.claim.text, v.value, v.quote, v.source, x.p.page, v.why]) }] : []),
        { id: 'pages', label: 'Pages', opens: { table: 'claims', column: 'page' }, about: 'In the order to check them: read often, full of facts that change, and dated long ago.', columns: [PAGE, { key: 'claims', label: 'Facts that change', kind: 'num' }, { key: 'clicks', label: `Clicks in ${DAYS} days`, kind: 'num' }, { key: 'dated', label: 'Date in its code', kind: 'text' }], rows: r.all.map((p): Cell[] => [p.page, p.claims.length, p.clicks, p.dated]), empty: 'No page holds a price, version, date, amount or requirement these rules can find.' },
        { id: 'claims', label: 'Facts', read: true, facet: 'kind', columns: [PAGE, { key: 'claim', label: 'What it says', kind: 'text' }, { key: 'kind', label: 'Kind', kind: 'text' }, { key: 'heading', label: 'Under the heading', kind: 'text' }], rows: claims.slice(0, SHOWN).map(({ p, c }): Cell[] => [p.page, c.text, c.kinds[0].charAt(0).toUpperCase() + c.kinds[0].slice(1), c.heading || null]) },
      ],
      notes: notes(
        'This lists facts that can change, not mistakes. What you say you did, saw or think is left out.',
        n > 0 && 'A fact is called wrong only when the quote is in the source, both name the same thing, a second reading agrees, and the source is the maker or two sites say the same. Mistakes will be missed.',
        bare > 0 && `${bare} ${bare === 1 ? 'page links' : 'pages link'} to no source that could be read, so nothing on ${bare === 1 ? 'it' : 'them'} could be checked.`,
        gone > 0 && `${short(gone)} ${gone === 1 ? 'fact was' : 'facts were'} left out: your ${r.read.length === 1 ? 'page has' : 'pages have'} changed since the crawl and no longer ${gone === 1 ? 'says it' : 'say them'}.`,
        old > 0 && `${short(old)} of your pages could not be read again${r.read.some(x => x.slowed) ? ' because the site asked us to slow down' : ''}, so ${old === 1 ? 'its words are' : 'their words are'} from the last crawl and nothing on ${old === 1 ? 'it' : 'them'} is called wrong.`,
        r.read.some(x => x.p.claims.length > MOST_CLAIMS) && `Only the first ${MOST_CLAIMS} facts of a page are checked.`,
        failed && `Stopped early: ${failed.error}`,
        !n && 'To check a page without a Gemini key, ask Claude in chat to compare it with its sources.',
        claims.length > SHOWN && `Showing the first ${short(SHOWN)} of ${short(claims.length)} facts.`, DASH_NOTE),
    };
  },
};
