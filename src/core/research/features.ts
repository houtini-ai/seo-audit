/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type Database from 'better-sqlite3';
import { firstResult, itemsOf } from '../dfsTypes.js';
import { appearanceName, anyOurs, covers, ENDED_FEATURES, featureName, isOurs, isOurSource, missingFor, pageFacts, serpFeature, type PageFacts, type SerpFeature } from '../serpFeatures.js';
import { appearanceTotals } from '../gscAppearance.js';
import { gscFreshness } from '../gscFreshness.js';
import { targetForProperty } from '../portfolioTarget.js';
import { hostMatchesDomain } from '../serpHost.js';
import { getSiteProfile } from '../siteProfile.js';
import { SITE_TYPE_LABEL, type SiteType } from '../siteProfileStore.js';
import { hostFormForProperty, urlKey } from '../url-key.js';
import { cutNote, fullSerp, getSerp, keywordData, labs, LABS, notes, num, rows, short, where, type Ask, type KeywordData, type RunCtx, type View } from './base.js';
import { OWN_DAYS, ownPages, withSite, words } from './lists.js';
import type { SerpPage } from './serp.js';
import { DASH_NOTE, type Cell } from './types.js';

/** What the site itself holds: its kind, the names it goes by, and what its pages have. */
interface Home { type: SiteType | null; brands: string[]; crawled: boolean; page: (url: string | null) => PageFacts | null; own: Map<string, { page: string; position: number }[]>; looks: ReturnType<typeof appearanceTotals>; to: string | null; ended: Cell[][] }
const PAGE_SQL = `SELECT url_key page, indexable, robots, x_robots_tag xrt, image_count images, images_without_alt noalt, json_ld, body_chunks chunks FROM pages`;
function endedMarkup(db: Database.Database): Cell[][] {
  const n = ENDED_FEATURES.map(e => ({ e, pages: 0, eg: '' }));
  const like = ENDED_FEATURES.flatMap(e => e.types).map(t => `json_ld LIKE '%${t}%'`).join(' OR ');
  for (const r of db.prepare(`${PAGE_SQL} WHERE status_code = 200 AND (${like})`).iterate() as Iterable<Parameters<typeof pageFacts>[0]>) {
    const f = pageFacts(r, words);
    for (const x of n) if (x.e.types.some(t => f.types.has(t))) { x.pages++; x.eg ||= r.page; }
  }
  return n.filter(x => x.pages).map(x => [x.e.label, x.e.ended, x.pages, x.eg]);
}
function readHome(dataDir: string, siteUrl: string, keywords: string[], urls: string[]): Home | null {
  return withSite(dataDir, siteUrl, adb => {
    const p = getSiteProfile(adb, siteUrl), hostForm = hostFormForProperty(siteUrl), seen = new Map<string, PageFacts | null>();
    const crawled = !!adb.db.prepare('SELECT 1 FROM pages LIMIT 1').get(), one = adb.db.prepare(`${PAGE_SQL} WHERE url_key = ?`);
    const read = (k: string): PageFacts | null => { if (!seen.has(k)) { const r = one.get(k) as Parameters<typeof pageFacts>[0] | undefined; seen.set(k, r ? pageFacts(r, words) : null); } return seen.get(k)!; };
    const own = ownPages(adb, keywords) ?? new Map(), to = gscFreshness(adb.db).effectiveMax;
    // Read what every page this could need holds now: the database closes when this returns.
    for (const l of own.values()) for (const x of l.slice(0, 1)) read(x.page);
    for (const u of urls) read(urlKey(u, { hostForm }));
    return { type: p.siteType, brands: p.brandNames, crawled, own, to, looks: to ? appearanceTotals(adb.db, to, 28) : null, ended: endedMarkup(adb.db), page: url => (url ? seen.get(urlKey(url, { hostForm })) ?? null : null) };
  });
}

const NEAR = 20;
interface Kw { k: KeywordData; position: number | null; url: string | null; types: Set<string>; /** Features Labs saw us in. */ held: Set<string>; serp: SerpPage | null }
/** "Labs" names the thing cited; the registry names the feature it is cited in. */
const HELD: Record<string, string> = { ai_overview_reference: 'ai_overview', featured_snippet: 'featured_snippet', local_pack: 'local_pack' };
function readKeywords(items: any[]): Kw[] {
  const by = new Map<string, Kw>();
  for (const it of items) {
    const k = keywordData(it?.keyword_data), s = it?.ranked_serp_element?.serp_item ?? {};
    if (!k.keyword) continue;
    const x = by.get(k.keyword) ?? { k, position: null, url: null, types: new Set<string>(it.keyword_data?.serp_info?.serp_item_types ?? []), held: new Set<string>(), serp: null };
    if (s.type === 'organic') { x.position ??= num(s.rank_group); x.url ??= typeof s.url === 'string' ? s.url : null; } else if (HELD[s.type]) x.held.add(HELD[s.type]);
    by.set(k.keyword, x);
  }
  return [...by.values()].sort((a, b) => (b.k.volume ?? 0) - (a.k.volume ?? 0));
}

const yesNo = (v: boolean | null): Cell => (v == null ? null : v ? 'Yes' : 'No');
const open = (f: SerpFeature, type: SiteType | null): boolean => f.won !== 'none' && (!f.sites || !type || f.sites.includes(type));
const winnable = (f: SerpFeature, type: SiteType | null): string => (f.won === 'none' ? 'No' : !open(f, type) ? `Not for a site like this (${SITE_TYPE_LABEL[type!].toLowerCase()})` : { page: 'Yes, with a page', listing: 'Yes, with a listing', part: 'By taking part' }[f.won]);

export const features: View = {
  id: 'features', group: 'Your plan', label: 'Features to win', question: 'Which search features could you win?', needsSite: true,
  fields: [
    { id: 'limit', kind: 'choice', label: 'Your keywords, up to', options: rows(100, 300, 1000) },
    { id: 'read', kind: 'choice', label: "Google's pages to read", options: [{ value: '10', label: 'For your 10 biggest keywords' }, { value: '25', label: 'For your 25 biggest keywords' }, { value: '0', label: 'None' }], help: 'Reading the page shows who has each feature. Without it you only see which features appear.' },
  ],
  title: a => targetForProperty(a.siteUrl!),
  plan: a => [{ label: 'The keywords you rank for, and what shows on each', usd: labs(Number(a.limit)) }, ...(Number(a.read) ? [{ label: `Google's first page for ${a.read} keywords`, usd: Number(a.read) * fullSerp(10) }] : [])],
  run: async (a: Ask, ctx: RunCtx) => {
    const d = targetForProperty(a.siteUrl!);
    const r = await ctx.paid('Reading the keywords you rank for', (dfs, o) => dfs.call(`${LABS}/ranked_keywords/live`, [{ target: d, ...where(a), limit: Number(a.limit), order_by: ['ranked_serp_element.serp_item.etv,desc'], item_types: ['organic', 'featured_snippet', 'local_pack', 'ai_overview_reference'] }], o));
    const list = readKeywords(itemsOf(r) as any[]), toRead = list.slice(0, Number(a.read));
    for (const [i, x] of toRead.entries()) {
      x.serp = (await getSerp(ctx, a, x.k.keyword, { complete: true, step: `Reading Google's page ${i + 1} of ${toRead.length}` })).page;
      x.types = new Set(x.serp.features.map(f => f.type)); // what is there now, over what Labs saw some weeks ago
      const at = x.serp.organic.find(o => hostMatchesDomain(o.host, d));
      if (at) { x.position = at.position; x.url = at.url ?? x.url; }
      // The page just read beats a place seen some weeks ago, when every result on it can be told.
      else if (x.position != null && x.position <= 10 && x.serp.organic.length >= 8 && x.serp.organic.every(o => o.host)) x.position = null;
    }
    const home = readHome(ctx.dataDir, a.siteUrl!, list.map(x => x.k.keyword), list.flatMap(x => x.url ?? []));
    const type = home?.type ?? null, brands = home?.brands ?? [];

    const owned = (x: Kw, t: string): boolean | null => {
      if (x.held.has(t) && !x.serp) return true;
      if (!x.serp) return null;
      if (t === 'ai_overview') { const ai = x.serp.ai; return !ai.read ? null : ai.sources.some(s => isOurSource(s, d, brands)) ? true : ai.repaired || ai.sources.some(s => !s.host) ? null : false; }
      return anyOurs((x.serp.shown ?? []).filter(e => e.type === t).map(e => isOurs(e, d, brands)));
    };
    const holders = (x: Kw, t: string): string[] => (!x.serp ? [] : [...new Set(t === 'ai_overview' ? x.serp.ai.sources.map(s => s.name ?? s.host) : (x.serp.shown ?? []).filter(e => e.type === t).map(e => e.by ?? e.host))].filter((n): n is string => !!n));

    interface Row { t: string; x: Kw; own: boolean | null; who: string[]; page: string | null; missing: string[] | null }
    const all: Row[] = [];
    for (const x of list) for (const t of x.types) {
      const f = serpFeature(t);
      if (t === 'organic' || f?.won === 'none' && f.common) continue;
      const page = home?.own.get(x.k.keyword)?.[0]?.page ?? x.url, facts = home?.page(page) ?? null;
      all.push({ t, x, own: owned(x, t), who: holders(x, t), page, missing: !f?.needs.length || !facts || (t === 'people_also_ask' && !x.serp) ? null : t !== 'people_also_ask' ? missingFor(f, facts, { position: x.position, words: words(x.k.keyword) })
        // The questions are known here, so test the page against those rather than the keyword.
        : [...missingFor(f, facts, { position: x.position, words: new Set() }), ...(x.serp!.questions.some(q => covers(facts, words(q.question))) ? [] : ['No passage answers any of the questions'])] });
    }
    const most = (l: string[]): string | null => { const n = new Map<string, number>(); for (const s of l) n.set(s, (n.get(s) ?? 0) + 1); return [...n].sort((p, q) => q[1] - p[1])[0]?.[0] ?? null; };
    const by = [...new Set(all.map(x => x.t))].map(t => {
      const f = serpFeature(t), l = all.filter(x => x.t === t), can = !!f && open(f, type);
      const todo = l.filter(x => can && x.own !== true && x.missing), ready = todo.filter(x => !x.missing!.length);
      return { t, f, l, can, volume: l.reduce((s, x) => s + (x.x.k.volume ?? 0), 0), have: l.filter(x => x.own === true).length, told: l.filter(x => x.own != null).length, ready, todo, block: most(todo.flatMap(x => x.missing!)), who: most(l.flatMap(x => x.who)) };
    }).sort((p, q) => Number(q.can) - Number(p.can) || q.volume - p.volume);
    // Worth starting on only where Google already ranks the page near the top.
    const near = (l: Row[]): Row[] => l.filter(x => x.x.position != null && x.x.position <= NEAR), worth = (l: Row[]): number => near(l).reduce((s, x) => s + (x.x.k.volume ?? 0), 0);
    const best = by.filter(x => x.f?.won === 'page' && x.can && !x.f.common && near(x.ready).length).sort((p, q) => worth(q.ready) - worth(p.ready))[0], n = best ? near(best.ready).length : 0;
    const shown = toRead.flatMap(x => (x.serp?.shown ?? []).map(e => [featureName(e.type), x.k.keyword, e.title || null, e.by, e.host, e.url, yesNo(isOurs(e, d, brands))] as Cell[]));
    return {
      verdict: best ? `Start with ${best.f!.label}: it shows for ${n === 1 ? 'one keyword' : `${short(n)} keywords`} where you rank in the top ${NEAR} and your page has what it needs, but we have not seen you in it.` : null,
      facts: [
        { label: 'Your keywords looked at', value: list.length, kind: 'num' }, { label: "Google's pages read", value: toRead.length, kind: 'num' },
        { label: 'Features seen', value: by.length, kind: 'num' }, { label: 'Features you were seen in', value: by.filter(x => x.have).length, kind: 'num' },
      ],
      charts: [],
      tables: [
        { id: 'features', label: 'Features', opens: { table: 'keywords', column: 'feature' }, about: 'What Google shows besides normal results for the keywords you rank for, and what your pages lack to appear there. Having everything on the list makes a page eligible. Google still chooses.',
          columns: [{ key: 'feature', label: 'Feature', kind: 'text' }, { key: 'win', label: 'Can you win it?', kind: 'text' }, { key: 'keywords', label: 'Your keywords showing it', kind: 'num' }, { key: 'volume', label: 'Their searches a month', kind: 'num' }, { key: 'have', label: 'Keywords where you have it', kind: 'num' }, { key: 'ready', label: 'Keywords where your page is ready', kind: 'num' }, { key: 'missing', label: 'Most often missing', kind: 'text' }, { key: 'who', label: 'Who has it most', kind: 'text' }, { key: 'how', label: 'How to win it', kind: 'text' }],
          rows: by.map(x => [featureName(x.t), x.f ? winnable(x.f, type) : null, x.l.length, x.volume, x.told ? x.have : null, x.todo.length ? x.ready.length : null, x.block, x.who, x.can || x.f?.won === 'none' ? x.f!.how : null]),
          empty: `DataForSEO holds no rankings for ${d} in ${a.country}.` },
        { id: 'keywords', label: 'By keyword', facet: 'feature', keywords: true,
          columns: [{ key: 'keyword', label: 'Keyword', kind: 'keyword' }, { key: 'feature', label: 'Feature', kind: 'text' }, { key: 'volume', label: 'Searches a month', kind: 'num' }, { key: 'have', label: 'You have it', kind: 'text' }, { key: 'who', label: 'Who has it', kind: 'text' }, { key: 'position', label: 'Your position', kind: 'position' }, { key: 'page', label: 'Your page', kind: 'url' }, { key: 'missing', label: 'What your page is missing', kind: 'text' }],
          rows: all.map(x => [x.x.k.keyword, featureName(x.t), x.x.k.volume, yesNo(x.own), x.who.slice(0, 5).join(', ') || null, x.x.position, x.page, x.own === true || !serpFeature(x.t) || !open(serpFeature(x.t)!, type) || !x.missing ? null : x.missing.join('. ') || 'Nothing we can see']) },
        { id: 'shown', label: 'What Google shows there', facet: 'feature', about: 'The videos, threads, images, products and answers inside each feature. A thread shown here is one worth reading, and joining under your own name if you can help.',
          columns: [{ key: 'feature', label: 'Feature', kind: 'text' }, { key: 'keyword', label: 'Keyword', kind: 'keyword' }, { key: 'title', label: 'Title', kind: 'text' }, { key: 'by', label: 'Posted or sold by', kind: 'text' }, { key: 'site', label: 'Site', kind: 'domain' }, { key: 'page', label: 'Page', kind: 'url' }, { key: 'yours', label: 'Yours', kind: 'text' }],
          rows: shown, empty: toRead.length ? "None of the pages read had anything inside its features that could be listed." : "No results pages were read. Choose how many of Google's pages to read, then run it again." },
        { id: 'looks', label: 'Your clicks by result type', about: `From Search Console, 28 days to ${home?.to ?? 'the last day held'}. One result can have several types, so these overlap.`,
          columns: [{ key: 'look', label: 'Result type', kind: 'text' }, { key: 'clicks', label: 'Clicks', kind: 'num' }, { key: 'impressions', label: 'Times shown', kind: 'num' }, { key: 'prevClicks', label: 'Clicks in the 28 days before', kind: 'num' }, { key: 'prevImpressions', label: 'Times shown in the 28 days before', kind: 'num' }],
          rows: (home?.looks ?? []).map(l => [appearanceName(l.look), l.clicks, l.impressions, l.prevClicks, l.prevImpressions]),
          empty: home?.looks ? 'Search Console reports no special result types for this site in this time.' : 'Not collected yet. It arrives with the next Search Console sync, which is free.' },
        ...(home?.ended.length ? [{ id: 'ended', label: 'Markup for ended features', about: 'Google no longer shows these. The markup does no harm, and there is nothing to win with it.', columns: [{ key: 'label', label: 'Feature', kind: 'text' as const }, { key: 'ended', label: 'Ended', kind: 'text' as const }, { key: 'pages', label: 'Your pages with it', kind: 'num' as const }, { key: 'eg', label: 'Example', kind: 'url' as const }], rows: home.ended }] : []),
      ],
      notes: notes(
        cutNote((itemsOf(r) as any[]).length, num((firstResult(r) as any)?.total_count), 'rankings by traffic'),
        toRead.length > 0 && 'For the keywords whose page was read, the features are those there now. For the rest they are those DataForSEO saw when it last looked, which can be weeks ago.',
        'Your page is the one Google showed most for the keyword in Search Console over 90 days, or else the one DataForSEO saw ranking.'.replace('90', String(OWN_DAYS)),
        toRead.length > 0 && 'Google alters the AI Overview when a machine reads it. Seeing you there proves you are in it, and not seeing you proves nothing.',
        'What a page is missing is a check of its code and words. It says nothing about how good the answer is.',
        home?.crawled && 'Your pages are as they were at the last crawl. Something you have added since will still show as missing.',
        !home?.crawled && 'The site has not been crawled, so what your pages are missing is unknown.',
        !brands.length && 'Add your brand names in the site profile, so your own videos and shop listings can be recognised.',
        !type && 'Choose the kind of site in the site profile, so features that only suit other kinds are marked.',
        DASH_NOTE),
    };
  },
};
