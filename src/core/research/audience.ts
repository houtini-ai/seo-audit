/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { itemsOf } from '../dfsTypes.js';
import { DFS_PRICES } from '../portfolioPlan.js';
import { LOCATION_ISO } from '../PortfolioStore.js';
import { isValidDomain, normaliseDomain } from '../portfolioTarget.js';
import { each, type PageRead } from '../politeReader.js';
import { hostMatchesDomain, organicHost } from '../serpHost.js';
import { COMMUNITY, kindByName, PLATFORM, readSite, type SiteFacts } from '../siteKind.js';
import { CLICKSTREAM_LANGUAGES, getClickstream, readerPaths } from '../sources/clickstream.js';
import { DASH_NOTE, languageFor, type AudienceSource, type Cell, type Payload, type ResultTable } from './types.js';
import { ANSWER_WORDS, articleTerms, corePhrases, phrasesIn, says, suggestFree } from './audienceTerms.js';
import { cleanKeyword, withSite } from './lists.js';
import { type Ask, type Field, fullSerp, getSerp, HAS_VOLUME, keywordData, LABS, labs, type Market, notes, ownHost, type PlanLine, round, type RunCtx, serpKey, short, where, type View } from './base.js';
import { findPodcasts, type Podcast } from './podcasts.js';
import type { SerpPage } from './serp.js';

/**
 * Where a topic is talked about: sites, podcasts, channels and communities, from what Google, YouTube
 * and Apple show for a set of searches. It never says who the audience is or how many they are - only
 * what is prominent for the topic, how often, and for which searches.
 */
const DEPTH = 20, EXTRA = 10, MIN_SEARCHES = 5, MAX_SEARCHES = 40, SUPPORT = 3, HOMES = 40, QUIET_DAYS = 90, BASELINE_DAYS = 180;
/** Ordinary searches of every sort, the same for every topic and market, to tell "prominent here" from "everywhere". */
export const GENERAL = [
  'weather tomorrow', 'chicken curry recipe', 'how to tie a tie', 'cheap flights', 'best running shoes', 'symptoms of flu', 'exchange rates today', 'how to remove a stain',
  'used cars for sale', 'mortgage calculator', 'best laptops', 'how to lose weight', 'train times', 'christmas gift ideas', 'how to boil an egg', 'jobs near me',
  'electric cars', 'paint colours for bedrooms', 'how to write a cv', 'best movies this year', 'dog training tips', 'back pain exercises', 'holiday destinations', 'how to save money',
  'learn spanish', 'garden design ideas', 'best mobile phones', 'what is inflation', 'birthday messages', 'how to change a tyre', 'football results', 'pancake recipe',
  'credit card comparison', 'baby names', 'how to meditate', 'best books to read', 'printer not working', 'wedding planning checklist', 'washing machine reviews', 'history of rome',
];

export interface Sighting { site: string; source: 'Google results' | 'AI Overview' | 'Google features' | 'News' | 'YouTube'; search: string; position: number | null; title: string; url: string | null; by: string | null; stats: string | null }
const clean = (h: string): string => h.toLowerCase().replace(/^(www|m|amp|en|old|new)\./, '');

/** Everything one results page shows, by site. */
export function sightings(search: string, p: SerpPage): Sighting[] {
  const out: Sighting[] = [], add = (host: string | null, s: Omit<Sighting, 'site' | 'search'>): void => { if (host && host.includes('.') && !/(^|\.)google\.[a-z.]+$/.test(host)) out.push({ site: clean(host), search, ...s }); };
  for (const o of p.organic) add(o.host, { source: 'Google results', position: o.position, title: o.title, url: o.url, by: o.by ?? /: (r\/\w+)$/.exec(o.title)?.[1] ?? null, stats: o.stats ?? null });
  for (const s of [...p.ai.sources, ...(p.ai.answer?.sources ?? [])]) add(s.host, { source: 'AI Overview', position: null, title: (s as { title?: string }).title ?? '', url: s.url, by: null, stats: null });
  for (const f of p.shown ?? []) if (!/shopping|product|ads?$/.test(f.type)) add(f.host, { source: f.type === 'top_stories' ? 'News' : 'Google features', position: null, title: f.title, url: f.url, by: f.by, stats: null });
  const once = new Set<string>();
  return out.filter(s => { const k = `${s.site}|${s.source}|${s.title}`; return !once.has(k) && !!once.add(k); });
}
const distinct = <T>(l: T[], f: (x: T) => string | null): number => new Set(l.map(f).filter(Boolean)).size;
/** On the results pages themselves: the only part the general searches measure too. */
const onGoogle = (l: Sighting[]): number => distinct(l.filter(s => s.source !== 'News' && s.source !== 'YouTube'), s => s.search);
/** How much more often than in ordinary searches, smoothed so one stray sighting can't make a large figure. */
export function timesUsual(here: number, of: number, usual: number, general: number): number | null {
  if (here < SUPPORT || !of || !general) return null;
  return round(((here + 0.5) / (of + 1)) / ((usual + 0.5) / (general + 1)), 1);
}
const median = (l: number[]): number | null => { if (!l.length) return null; const s = [...l].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const english = (m: Market): boolean => languageFor(m.locationCode) === 'en';
const searchesOf = (a: Ask): string[] => [...new Set((a.searches as string[] ?? []).map(cleanKeyword).filter(Boolean))].slice(0, MAX_SEARCHES);
const rivalsOf = (a: Ask): string[] => [...new Set((a.rivals as string[] ?? []).map(normaliseDomain).filter(isValidDomain))].slice(0, 5);
const LINK_ROWS = 300, linkPrice = 0.02 + LINK_ROWS * 0.00003 + 0.004;
const EXTRA_USD = DFS_PRICES.serpFirstPage;

interface Yt { title: string; channel: string; channelUrl: string | null; views: number | null; at: string | null; url: string | null; search: string }
interface Story { title: string; site: string; url: string | null; at: string | null; search: string }

export const audience: View = {
  id: 'audience', label: 'Audience', group: 'Audience', question: 'Where is this topic talked about, by whom, and in what words?',
  fields: [
    { id: 'topic', kind: 'text', what: 'topic', label: 'Topic, competitor site or kind of customer', example: 'trail running' },
    { id: 'searches', kind: 'lines', what: 'keyword', max: MAX_SEARCHES, label: `Searches to study (${MIN_SEARCHES} to ${MAX_SEARCHES}, one per line)`, example: 'trail running shoes\nhow to start trail running', suggest: true },
    { id: 'rivals', kind: 'lines', what: 'domain', max: 5, label: 'Competitors, to see who links to them (optional)', example: 'example.com' },
    { id: 'youtube', kind: 'tick', label: 'Search YouTube too', on: true, help: `The first ${EXTRA} searches.` },
    { id: 'news', kind: 'tick', label: 'Search Google News too', on: true, help: `The first ${EXTRA} searches.` },
    { id: 'podcasts', kind: 'tick', label: 'Find podcasts', on: true, help: 'Free. Reads each show\'s feed.' },
    { id: 'usual', kind: 'tick', label: 'Compare with ordinary searches', on: true, help: `Shows what is special to this topic. Paid once a country, kept ${BASELINE_DAYS} days.` },
    { id: 'paths', kind: 'tick', label: "Related interests from Wikipedia readers", on: false, help: 'Free. Downloads a file of up to 450 MB, once a month.' },
  ] as Field[],
  title: a => String(a.topic || searchesOf(a)[0] || 'Audience'),
  plan: (a, ctx) => {
    const l = searchesOf(a);
    if (!a.topic) throw new Error('Type a topic first.');
    if (l.length < MIN_SEARCHES) throw new Error(`Add at least ${MIN_SEARCHES} searches, or press Suggest searches.`);
    const need = l.filter(k => !held(ctx, a, k)).length, x = Math.min(EXTRA, l.length), lines: PlanLine[] = [];
    if (need) lines.push({ label: `Google's first ${DEPTH} results for ${need} ${need === 1 ? 'search' : 'searches'}`, usd: need * fullSerp(DEPTH) });
    if (a.youtube) lines.push({ label: `YouTube's results for ${x} searches`, usd: x * EXTRA_USD });
    if (a.news) lines.push({ label: `Google News for ${x} searches`, usd: x * EXTRA_USD });
    if (rivalsOf(a).length) lines.push({ label: `Sites that link to ${rivalsOf(a).length === 1 ? 'the competitor' : 'the competitors'}`, usd: linkPrice });
    if (a.usual && english(a) && !ctx.store.baseline(a.locationCode, BASELINE_DAYS)) lines.push({ label: `${GENERAL.length} ordinary searches in ${a.country} to compare with, kept ${BASELINE_DAYS} days`, usd: GENERAL.length * fullSerp(DEPTH) });
    return lines;
  },
  // Google's pages take about 9 seconds each with their AI Overview (live, 22 Dec 2026), one at a time.
  seconds: (a, ctx) => {
    const l = searchesOf(a), x = Math.min(EXTRA, l.length);
    return l.filter(k => !held(ctx, a, k)).length * 9 + ((a.youtube ? x : 0) + (a.news ? x : 0)) * 4 + (a.podcasts ? 60 : 0) + (a.paths ? 60 : 0) + 30 + (a.usual && english(a) && !ctx.store.baseline(a.locationCode, BASELINE_DAYS) ? GENERAL.length * 9 : 0);
  },
  run: async (a, ctx) => {
    const topic = String(a.topic), searches = searchesOf(a), rivals = rivalsOf(a), rivalTopic = isValidDomain(normaliseDomain(topic)) ? normaliseDomain(topic) : null;
    const see: Sighting[] = [], pages: { k: string; p: SerpPage }[] = [], problems: string[] = [];
    let last = '';
    // One at a time, as every paid lookup is. A page that fails is free, and gets one more try at the end.
    const missed: string[] = [], readPage = async (k: string): Promise<void> => {
      try { const { page } = await getSerp(ctx, a, k, { depth: DEPTH, complete: true, people: true, step: `Reading Google's results: ${pages.length + 1} of ${searches.length}` }); pages.push({ k, p: page }); }
      catch (e) { missed.push(k); last = e instanceof Error ? e.message : String(e); }
    };
    await each(searches, 1, readPage);
    if (pages.length) await each(missed.splice(0), 1, readPage);
    const failed = missed.length;
    if (!pages.length) throw new Error(`None of Google's pages could be read (${last}).`);
    if (failed) problems.push(`${failed} of ${searches.length} results pages could not be read, even on a second try (${last.replace(/^DataForSEO \S+ (task )?failed: /, "")}).`);
    pages.sort((x, y) => searches.indexOf(x.k) - searches.indexOf(y.k));
    for (const { k, p } of pages) see.push(...sightings(k, p));

    // ── YouTube and news ──
    const videos: Yt[] = [], stories: Story[] = [], first = searches.slice(0, EXTRA);
    const vertical = async (what: 'youtube' | 'news', path: string, body: Record<string, unknown>, read: (k: string, items: any[]) => void): Promise<void> => {
      let n = 0, bad = 0;
      await each(first, 1, async k => { try { const r = await ctx.paid(`Searching ${what === 'news' ? 'Google News' : 'YouTube'}: ${++n} of ${first.length}`, (dfs, o) => dfs.call(path, [{ keyword: k, ...where(a), ...body }], o)); read(k, r.tasks?.[0]?.result?.[0]?.items ?? []); } catch (e) { bad++; last = e instanceof Error ? e.message : String(e); } });
      if (bad) problems.push(`${bad} of ${first.length} ${what === 'news' ? 'Google News' : 'YouTube'} searches failed (${last}).`);
    };
    if (a.youtube) await vertical('youtube', '/v3/serp/youtube/organic/live/advanced', { block_depth: 20 }, (k, items) => {
      for (const v of items) if (v?.type === 'youtube_video' && v.channel_name) videos.push({ title: v.title ?? '', channel: v.channel_name, channelUrl: v.channel_url ?? null, views: v.views_count ?? null, at: v.timestamp?.slice(0, 10) ?? null, url: v.video_id ? `https://www.youtube.com/watch?v=${v.video_id}` : v.url ?? null, search: k });
    });
    if (a.news) await vertical('news', '/v3/serp/google/news/live/advanced', { depth: 10 }, (k, items) => {
      for (const n of items.flatMap(i => (i?.type === 'top_stories' ? i.items ?? [] : i?.type === 'news_search' ? [i] : []))) { const h = organicHost(n); if (h.host && !/(^|\.)google\./.test(h.host)) stories.push({ title: n.title ?? '', site: clean(h.host), url: h.url, at: n.timestamp?.slice(0, 10) ?? null, search: k }); }
    });
    for (const s of stories) see.push({ site: s.site, source: 'News', search: s.search, position: null, title: s.title, url: s.url, by: null, stats: s.at });

    // ── What ordinary searches show ──
    let usual = a.usual && english(a) ? ctx.store.baseline(a.locationCode, BASELINE_DAYS) : null;
    if (a.usual && english(a) && !usual) {
      const sites: Record<string, number> = {}; let n = 0;
      await each(GENERAL, 1, async k => {
        try { const { page } = await getSerp(ctx, a, k, { depth: DEPTH, complete: true, step: `Reading ordinary searches to compare with: ${n + 1} of ${GENERAL.length}` }); n++; for (const h of new Set(sightings(k, page).map(s => s.site))) sites[h] = (sites[h] ?? 0) + 1; } catch { /* counted by n */ }
      });
      if (n >= GENERAL.length * 0.8) { ctx.store.saveBaseline(a.locationCode, n, sites); usual = ctx.store.baseline(a.locationCode, BASELINE_DAYS); }
      else problems.push(`Only ${n} of ${GENERAL.length} ordinary searches could be read, too few to compare with. Run it again to try the rest.`);
    }

    // ── Who links to the competitors ──
    const linkers = new Map<string, number>(); let linkTotal: number | null = null, linkRows = 0;
    if (rivals.length) try {
      const r = await ctx.paid('Finding who links to the competitors', (dfs, o) => dfs.call('/v3/backlinks/domain_intersection/live', [{ targets: Object.fromEntries(rivals.map((d, i) => [String(i + 1), d])), order_by: ['intersections_count,desc'], limit: LINK_ROWS, backlinks_status_type: 'live' }], o));
      linkTotal = Number((r as any).tasks?.[0]?.result?.[0]?.total_count) || null; linkRows = itemsOf(r).length;
      for (const it of itemsOf(r) as any[]) { const e = Object.values(it?.domain_intersection ?? {}).filter(Boolean) as any[], h = e[0]?.target; if (h) linkers.set(clean(String(h)), e.length); }
    } catch (e) { problems.push(`The links to competitors could not be read (${e instanceof Error ? e.message : String(e)}).`); }

    // ── Sites ──
    const bySite = new Map<string, Sighting[]>();
    for (const s of see) { const l = bySite.get(s.site); if (l) l.push(s); else bySite.set(s.site, [s]); }
    // Some of these searches may have been read only in the news or on YouTube: a share is out of all that were read anywhere.
    const read = pages.length, anywhere = new Set([...pages.map(p => p.k), ...videos.map(v => v.search), ...stories.map(s => s.search)]).size, mine = (h: string): boolean => ownHost(a, h), rival = (h: string): boolean => [...rivals, ...(rivalTopic ? [rivalTopic] : [])].some(d => hostMatchesDomain(h, d));
    const list = [...bySite].filter(([h]) => !PLATFORM.test(h) && !COMMUNITY.test(h) && !mine(h)).map(([site, l]) => ({ site, l, n: distinct(l, s => s.search), times: usual ? timesUsual(onGoogle(l), read, usual.sites[site] ?? 0, usual.searches) : null }));
    const strong = list.filter(x => x.n >= SUPPORT).sort((x, y) => y.n - x.n || (y.times ?? 0) - (x.times ?? 0)), homes = strong.slice(0, HOMES);
    let done = 0;
    const facts = new Map<string, SiteFacts | null>();
    (await each(homes, 6, async x => { try { const h: PageRead = await ctx.visit(`https://${x.site}/`, { maxBytes: 2_000_000 }); return readSite(h.text, h.url); } finally { ctx.say(`Looking at each site's home page: ${++done} of ${homes.length}`); } })).forEach((f, i) => facts.set(homes[i].site, f));
    const kindOf = (h: string): string => (rival(h) ? 'Competitor' : facts.get(h)?.kind ?? kindByName(h) ?? 'Unknown');
    const count = (l: Sighting[], s: Sighting['source'][]): number => distinct(l.filter(x => s.includes(x.source)), x => x.search);

    // ── Communities ──
    const groups = new Map<string, { site: string; l: Sighting[] }>();
    for (const s of see) if (COMMUNITY.test(s.site)) {
      const sub = s.site === 'reddit.com' ? /^r\/\w+$/.exec(s.by ?? '')?.[0] ?? /reddit\.com\/(r\/\w+)/.exec(s.url ?? '')?.[1] ?? 'Reddit, group not named' : s.site;
      const g = groups.get(sub); if (g) g.l.push(s); else groups.set(sub, { site: s.site, l: [s] });
    }
    const communities = [...groups].map(([name, g]) => ({ name, threads: distinct(g.l, s => s.title.toLowerCase().replace(/ : r\/\w+$/, '').slice(0, 60)), n: distinct(g.l, s => s.search), l: g.l, url: name.startsWith('r/') ? `https://www.reddit.com/${name}/` : `https://${g.site}/` })).sort((x, y) => y.n - x.n || y.threads - x.threads);

    // ── Channels ──
    const channels = new Map<string, { url: string | null; v: Map<string, Yt>; s: Set<string>; g: Set<string> }>();
    const channel = (n: string): { url: string | null; v: Map<string, Yt>; s: Set<string>; g: Set<string> } => { const k = n.trim(); let c = channels.get(k); if (!c) channels.set(k, c = { url: null, v: new Map(), s: new Set(), g: new Set() }); return c; };
    for (const v of videos) { const c = channel(v.channel); c.url ??= v.channelUrl; c.v.set(v.url ?? v.title, v); c.s.add(v.search); }
    for (const s of see) if (s.site === 'youtube.com' && s.by) channel(s.by).g.add(s.search);
    const tubes = [...channels].map(([name, c]) => { const v = [...c.v.values()]; return { name, url: c.url, videos: v.length, n: new Set([...c.s, ...c.g]).size, google: c.g.size, views: median(v.map(x => x.views).filter((x): x is number => x != null)), last: v.map(x => x.at).filter(Boolean).sort().pop() ?? null, example: v.sort((x, y) => (y.views ?? 0) - (x.views ?? 0))[0]?.title ?? see.find(s => s.by === name)?.title ?? null }; })
      .filter(c => c.n >= 2).sort((x, y) => y.n - x.n || (y.views ?? 0) - (x.views ?? 0));

    // ── Podcasts ──
    const core = corePhrases(rivalTopic ? '' : topic, searches), about = (t: string): boolean => core.some(p => says(t, p));
    let shows: Podcast[] = [], podNote: string | null = null;
    if (a.podcasts) try {
      const p = await findPodcasts(ctx.sources, ctx.visit, { terms: core.slice(0, 6), country: LOCATION_ISO[a.locationCode] ?? 'US', about, say: ctx.say });
      shows = p.shows.sort((x, y) => share(y) - share(x) || (y.last ?? '').localeCompare(x.last ?? ''));
      podNote = `Apple's directory gave ${short(p.listed)} shows for ${core.slice(0, 6).map(t => `"${t}"`).join(', ')}. The 40 closest were checked, and those with no episode on the topic were left out.${p.unread ? ` ${p.unread} feeds could not be read, so their recent episodes are unknown.` : ''}`;
    } catch (e) { problems.push(`Podcasts could not be looked up (${e instanceof Error ? e.message : String(e)}).`); }
    const cutoff = new Date(Date.now() - QUIET_DAYS * 86400000).toISOString().slice(0, 10), active = shows.filter(s => (s.last ?? '') >= cutoff), quiet = shows.filter(s => (s.last ?? '') < cutoff);

    // ── Their words ──
    const texts: { t: string; from: string }[] = [
      ...searches.map(t => ({ t, from: 'Searches' })),
      ...pages.flatMap(({ p }) => [...p.questions.map(q => ({ t: q.question, from: 'Questions on Google' })), ...p.related.map(t => ({ t, from: 'Related searches' }))]),
      ...communities.flatMap(c => c.l.map(s => ({ t: s.title.replace(/ : r\/\w+$/, ''), from: 'Thread titles' }))),
      ...videos.map(v => ({ t: v.title, from: 'Video titles' })), ...stories.map(s => ({ t: s.title, from: 'Headlines' })),
      ...(withSite(ctx.dataDir, a.siteUrl, adb => suggestFree(adb, a.siteUrl!, topic, core, 200)) ?? []).map(t => ({ t, from: 'Your Search Console' })),
    ];
    const said = phrasesIn(texts), site = a.siteUrl ? withSite(ctx.dataDir, a.siteUrl, adb => {
      if (!(adb.db.prepare('SELECT COUNT(*) n FROM pages WHERE body_chunks IS NOT NULL').get() as { n: number }).n) return null;
      // Compared here, not in SQLite, whose LOWER leaves every letter outside English as it is.
      const n = new Map(said.map(p => [p.phrase, 0]));
      for (const t of adb.db.prepare("SELECT COALESCE(title,'') || ' ' || COALESCE(h1,'') || ' ' || COALESCE(body_chunks,'') FROM pages WHERE status_code = 200").pluck().iterate() as Iterable<string>) { const low = t.toLowerCase(); for (const p of said) if (low.includes(p.phrase)) n.set(p.phrase, n.get(p.phrase)! + 1); }
      return n;
    }) : null;
    const asked = new Map<string, { q: string; searches: Set<string>; from: string }>();
    for (const { k, p } of pages) for (const q of p.questions) { const key = q.question.toLowerCase(), x = asked.get(key); if (x) x.searches.add(k); else asked.set(key, { q: q.question, searches: new Set([k]), from: 'Questions on Google' }); }
    for (const c of communities) for (const s of c.l) if (/\?\s*(: r\/\w+)?$/.test(s.title) || ANSWER_WORDS.test(s.title)) { const t = s.title.replace(/ : r\/\w+$/, ''), key = t.toLowerCase(), x = asked.get(key); if (x) x.searches.add(s.search); else asked.set(key, { q: t, searches: new Set([s.search]), from: c.name }); }

    // ── Related interests ──
    let interests: Cell[][] = [], pathNote = 'Not asked for. Tick "Related interests" and run it again: it is free.', month = '';
    if (a.paths) {
      const lang = languageFor(a.locationCode);
      if (!CLICKSTREAM_LANGUAGES.includes(lang)) pathNote = `Wikipedia does not publish reader paths for the language of ${a.country}.`;
      else try {
        const articles = await articleTerms(ctx.sources, lang, core);
        if (!articles.length) pathNote = `No Wikipedia article matches ${core.map(t => `"${t}"`).join(', ')}.`;
        else {
          const f = await getClickstream(ctx.sources, lang, ctx.say); month = f.month;
          interests = (await readerPaths(f.file, articles, ctx.say)).filter(h => h.to + h.from >= 10).slice(0, 200).map(h => [h.other, h.article, h.to || null, h.from || null, `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(h.other.replace(/ /g, '_'))}`]);
          pathNote = `No reader moved between ${articles.map(t => `"${t}"`).join(', ')} and another article often enough to be counted.`;
        }
      } catch (e) { pathNote = `Not available (${e instanceof Error ? e.message : String(e)}).`; }
    }

    const sources: AudienceSource[] = [
      ...strong.map(x => ({ kind: 'Site' as const, name: x.site, searches: x.n, of: anywhere })), ...active.map(s => ({ kind: 'Podcast' as const, name: s.name, searches: s.onTopic ?? 0, of: s.read ?? 0 })),
      ...tubes.map(c => ({ kind: 'Channel' as const, name: c.name, searches: c.n, of: anywhere })), ...communities.filter(c => c.n >= 2 && !/not named/.test(c.name)).map(c => ({ kind: 'Community' as const, name: c.name, searches: c.n, of: anywhere })),
    ];
    const lead = [...strong].filter(x => !rival(x.site) && !['Shop', 'Reference'].includes(kindOf(x.site))).sort((x, y) => (usual ? (y.times ?? 0) - (x.times ?? 0) : 0) || y.n - x.n).slice(0, 3).map(x => x.site);
    const table = (t: ResultTable): ResultTable => t;
    return {
      verdict: lead.length ? `Most prominent for this topic: ${lead.join(', ')}.${communities[0] && communities[0].n >= 2 ? ` People discuss it most in ${communities[0].name}.` : ''}${active[0] ? ` ${active.length} active ${active.length === 1 ? 'podcast covers' : 'podcasts cover'} it.` : ''}` : `No site came up in ${SUPPORT} or more of these searches. They may be about different things: try searches closer to one topic.`,
      facts: [
        { label: 'Searches read', value: read, kind: 'num' }, { label: `Sites in ${SUPPORT} or more searches`, value: strong.length, kind: 'num', note: `of ${short(list.length)} seen` },
        { label: 'Active podcasts', value: a.podcasts ? active.length : null, kind: 'num', note: a.podcasts ? `an episode in the last ${QUIET_DAYS} days` : 'not asked for' },
        { label: 'YouTube channels', value: tubes.length, kind: 'num', note: 'in 2 or more searches' }, { label: 'Communities', value: communities.length, kind: 'num' },
      ],
      charts: [], sources,
      tables: [
        table({ id: 'sites', label: 'Sites', facet: 'kind', opens: { table: 'evidence', column: 'site' }, contacts: 'site',
          about: usual ? `"Times more than usual" compares these searches with ${usual.searches} ordinary ones read on ${usual.at.slice(0, 10)}. 1 means no more than anywhere else.` : 'Counts only: there is nothing to compare with, so a site that ranks for everything looks prominent here too.',
          columns: [{ key: 'site', label: 'Site', kind: 'text' }, { key: 'kind', label: 'Kind', kind: 'text' }, { key: 'searches', label: `Searches it is in (of ${anywhere})`, kind: 'num' }, ...(usual ? [{ key: 'times', label: 'Times more than usual', kind: 'num' as const }] : []),
            { key: 'google', label: 'In Google results', kind: 'num' }, { key: 'ai', label: 'Cited by AI Overviews', kind: 'num' }, { key: 'news', label: 'In news', kind: 'num' }, ...(rivals.length ? [{ key: 'links', label: 'Competitors it links to', kind: 'num' as const }] : []),
            { key: 'contact', label: 'Contact page', kind: 'url' }, { key: 'pitch', label: 'Page for contributors or adverts', kind: 'url' }],
          rows: strong.map(x => [x.site, kindOf(x.site), x.n, ...(usual ? [x.times] : []), count(x.l, ['Google results', 'Google features']), count(x.l, ['AI Overview']), count(x.l, ['News']), ...(rivals.length ? [linkers.size ? linkers.get(x.site) ?? (linkTotal != null && linkTotal > linkRows ? null : 0) : null] : []), facts.get(x.site)?.contact ?? null, facts.get(x.site)?.pitch ?? null]),
          empty: `No site came up in ${SUPPORT} or more of these searches.` }),
        ...(rivals.length ? [table({ id: 'links', label: 'Link to competitors', contacts: 'site', about: 'Sites that link to two or more of the competitors, or to the only one, whether or not Google showed them.', columns: [{ key: 'site', label: 'Site', kind: 'text' }, { key: 'links', label: 'Competitors it links to', kind: 'num' }, { key: 'searches', label: 'Searches it is in', kind: 'num' }],
          rows: [...linkers].filter(([h, n]) => (rivals.length === 1 || n > 1) && !mine(h) && !rival(h) && !PLATFORM.test(h)).sort((x, y) => y[1] - x[1]).map(([h, n]) => [h, n, distinct(bySite.get(h) ?? [], s => s.search)]), empty: 'No site links to two or more of them.' })] : []),
        table({ id: 'podcasts', label: 'Podcasts', contacts: 'show', columns: PODS, rows: active.map(pod), ...(podNote ? { about: podNote } : {}), empty: a.podcasts ? `No show with an episode in the last ${QUIET_DAYS} days covers this topic.` : 'Not asked for.' }),
        ...(quiet.length ? [table({ id: 'quiet', label: 'Quiet podcasts', about: `No new episode in the last ${QUIET_DAYS} days.`, columns: PODS, rows: quiet.map(pod) })] : []),
        table({ id: 'channels', label: 'YouTube channels', contacts: 'channel', about: 'Views are the middle figure of the videos found here, not of the whole channel.', columns: [{ key: 'channel', label: 'Channel', kind: 'text' }, { key: 'searches', label: 'Searches it is in', kind: 'num' }, { key: 'videos', label: 'Videos found on YouTube', kind: 'num' }, { key: 'google', label: 'Searches where Google shows it', kind: 'num' }, { key: 'views', label: 'Middle views of those', kind: 'num' }, { key: 'last', label: 'Newest of those', kind: 'text' }, { key: 'example', label: 'Most watched of those', kind: 'text' }, { key: 'link', label: 'Link', kind: 'url' }],
          rows: tubes.map(c => [c.name, c.n, a.youtube ? c.videos : null, c.google, c.views, c.last, c.example, c.url]), empty: 'No channel came up in 2 or more of these searches.' }),
        table({ id: 'communities', label: 'Communities', contacts: 'group', about: 'Groups and forums whose threads Google shows for these searches. Read a group\'s own rules before you post.', columns: [{ key: 'group', label: 'Community', kind: 'text' }, { key: 'searches', label: 'Searches it is in', kind: 'num' }, { key: 'threads', label: 'Threads seen', kind: 'num' }, { key: 'example', label: 'A thread', kind: 'text' }, { key: 'stats', label: 'Its replies and age', kind: 'text' }, { key: 'link', label: 'Link', kind: 'url' }],
          rows: communities.map(c => { const t = c.l.find(s => s.stats) ?? c.l[0]; return [c.name, c.n, c.threads, t.title.replace(/ : r\/\w+$/, ''), t.stats, /not named/.test(c.name) ? null : c.url]; }), empty: 'Google showed no threads for these searches.' }),
        table({ id: 'words', label: 'Words they use', facet: 'from', about: 'Phrases that keep coming back in searches, questions, thread titles, video titles and headlines.', columns: [{ key: 'phrase', label: 'Phrase', kind: 'text' }, { key: 'times', label: 'Different places it was said', kind: 'num' }, { key: 'from', label: 'Said most in', kind: 'text' }, { key: 'kinds', label: 'Kinds of source', kind: 'num' }, ...(site ? [{ key: 'yours', label: 'Your pages that say it', kind: 'num' as const }] : []), { key: 'example', label: 'For example', kind: 'text' }],
          rows: said.map(p => [p.phrase, p.times, p.from, p.kinds, ...(site ? [site.get(p.phrase) ?? 0] : []), p.example]), empty: 'No phrase came up often enough.' }),
        table({ id: 'questions', label: 'Questions', read: true, columns: [{ key: 'question', label: 'Question', kind: 'text' }, { key: 'searches', label: 'Searches it came up for', kind: 'num' }, { key: 'from', label: 'Where', kind: 'text' }], rows: [...asked.values()].sort((x, y) => y.searches.size - x.searches.size).map(q => [q.q, q.searches.size, q.from]), empty: 'No questions were shown.' }),
        table({ id: 'interests', label: 'Related interests', ...(month ? { about: `Articles people opened straight before or after, on Wikipedia in ${month}. Moves made fewer than 10 times are left out.` } : {}), columns: [{ key: 'other', label: 'They also read', kind: 'text' }, { key: 'article', label: 'Along with', kind: 'text' }, { key: 'to', label: 'Went there next', kind: 'num' }, { key: 'from', label: 'Came from there', kind: 'num' }, { key: 'link', label: 'Article', kind: 'url' }], rows: interests, empty: pathNote }),
        table({ id: 'evidence', label: 'Where each was seen', facet: 'site', about: 'Every sighting behind the tables above. Google hides the address of many results, so a dash there means the page is known only by its title.', columns: [{ key: 'site', label: 'Site', kind: 'text' }, { key: 'source', label: 'Seen in', kind: 'text' }, { key: 'search', label: 'Search', kind: 'keyword' }, { key: 'position', label: 'Position', kind: 'position' }, { key: 'title', label: 'Title', kind: 'text' }, { key: 'by', label: 'By', kind: 'text' }, { key: 'url', label: 'Address', kind: 'url' }],
          rows: see.filter(s => (bySite.get(s.site)?.length ?? 0) > 1).sort((x, y) => (bySite.get(y.site)!.length - bySite.get(x.site)!.length) || x.site.localeCompare(y.site)).slice(0, 3000).map(s => [s.site, s.source, s.search, s.position, s.title, s.by, s.url]) }),
      ],
      notes: notes(...problems, linkTotal != null && linkTotal > linkRows && `${short(linkTotal)} sites link to the competitors. The ${short(linkRows)} that link to the most of them were read, so a dash there means not known.`, anywhere > read && `Google could be read for ${read} of the ${anywhere} searches. The others were read in the news or on YouTube only.`,
        'This shows what is prominent for the topic. It does not say who the audience is, how many there are, or that they read these sites.',
        list.length > strong.length && `${short(list.length - strong.length)} more sites came up in only one or two searches. "Where each was seen" has those seen more than once.`,
        strong.length > HOMES && `Only the first ${HOMES} home pages were read, so the kind and contact page of the rest are unknown.`,
        homes.some(x => !facts.get(x.site)) && `${homes.filter(x => !facts.get(x.site)).length} home pages could not be read: the site refused, asks automated readers to stay out, or did not answer.`,
        !!a.usual && !english(a) && `There are no ordinary searches to compare with in the language of ${a.country} yet, so only counts are shown.`,
        shows.length > 0 && 'Podcasts are from Apple Podcasts and each show\'s own feed. An episode is on topic when its title or summary says one of the phrases searched for.', DASH_NOTE),
    };
  },
};

const share = (s: Podcast): number => (s.read ? (s.onTopic ?? 0) / s.read : 0);
const PODS: ResultTable['columns'] = [{ key: 'show', label: 'Show', kind: 'text' }, { key: 'by', label: 'By', kind: 'text' }, { key: 'topic', label: 'Recent episodes on topic', kind: 'pct' }, { key: 'read', label: 'Episodes checked', kind: 'num' }, { key: 'last', label: 'Newest episode', kind: 'text' }, { key: 'gap', label: 'Days between episodes', kind: 'num' }, { key: 'episodes', label: 'Episodes in all', kind: 'num' }, { key: 'example', label: 'An episode on the topic', kind: 'text' }, { key: 'site', label: 'Website', kind: 'url' }, { key: 'link', label: 'On Apple Podcasts', kind: 'url' }];
const pod = (s: Podcast): Cell[] => [s.name, s.by, s.read ? Math.round(share(s) * 100) : null, s.read, s.last, s.gapDays, s.episodes, s.example, s.site, s.url];
const held = (ctx: Pick<RunCtx, 'store' | 'maxSerpAgeDays'>, a: Market, k: string): boolean => { const h = ctx.store.serp<SerpPage>(serpKey(a, k, DEPTH, true), ctx.maxSerpAgeDays); return !!h && !!h.data.organic.length && h.data.organic[0].by !== undefined; };

// ── Which searches to study ──
export const SUGGEST_ROWS = 60;
export const suggestPrice = labs(SUGGEST_ROWS);
/** Searches from DataForSEO for a topic, or those a competitor ranks for. One lookup. */
export async function suggestPaid(a: Ask, ctx: RunCtx): Promise<string[]> {
  const t = String(a.topic ?? ''), d = normaliseDomain(t);
  if (isValidDomain(d)) {
    const r = await ctx.paid('Finding what the site ranks for', (dfs, o) => dfs.call(`${LABS}/ranked_keywords/live`, [{ target: d, ...where(a), limit: SUGGEST_ROWS, order_by: ['ranked_serp_element.serp_item.etv,desc'], item_types: ['organic'] }], o));
    const stem = d.split('.')[0];
    return (itemsOf(r) as any[]).map(i => cleanKeyword(i?.keyword_data?.keyword)).filter(k => k && !k.replace(/\W/g, '').includes(stem));
  }
  const r = await ctx.paid('Finding searches about the topic', (dfs, o) => dfs.call(`${LABS}/keyword_suggestions/live`, [{ keyword: cleanKeyword(t), ...where(a), include_seed_keyword: true, filters: [HAS_VOLUME], order_by: ['keyword_info.search_volume,desc'], limit: SUGGEST_ROWS }], o));
  return (itemsOf(r) as any[]).map(k => keywordData(k).keyword);
}

// ── Two or three topics side by side ──
export const compareAudiences: View = {
  id: 'audiences', label: 'Compare audiences', group: 'Audience', free: true, question: 'Which sources do two or three topics share, and which belong to one?',
  fields: ['First', 'Second', 'Third'].map((l, i) => ({ id: 'abc'[i], kind: 'choice' as const, label: l, options: i ? [{ value: '', label: 'None' }] : [], saved: 'audience' })),
  title: a => ['a', 'b', 'c'].map(k => a[`${k}Label`] ?? a[k]).filter(Boolean).join(' and '),
  plan: () => [],
  run: async (a, ctx) => {
    const ids = [...new Set(['a', 'b', 'c'].map(k => Number(a[k])).filter(n => n > 0))];
    if (ids.length < 2) throw new Error('Choose two different audience results. Run Audience for each topic first.');
    const got = ids.map(id => { const r = ctx.store.result(id); if (!r || r.view !== 'audience') throw new Error('That audience result no longer exists.'); return { title: r.title, at: r.createdAt, s: ((r.payload as Payload).sources ?? []) }; });
    const all = new Map<string, { kind: string; name: string; n: (number | null)[] }>();
    got.forEach((g, i) => g.s.forEach(s => { const k = `${s.kind}|${s.name.toLowerCase()}`, x = all.get(k) ?? { kind: s.kind, name: s.name, n: got.map(() => null) }; x.n[i] = s.of ? Math.round((s.searches / s.of) * 100) : null; all.set(k, x); }));
    const rows = [...all.values()].map(x => ({ ...x, in: x.n.filter(v => v != null).length })), shared = rows.filter(r => r.in === got.length);
    const cols = [{ key: 'name', label: 'Source', kind: 'text' as const }, { key: 'kind', label: 'Kind', kind: 'text' as const }, ...got.map((g, i) => ({ key: `t${i}`, label: `${g.title}: share of searches`, kind: 'pct' as const }))];
    const sum = (r: { n: (number | null)[] }): number => r.n.reduce<number>((s, v) => s + (v ?? 0), 0);
    return {
      verdict: shared.length ? `${short(shared.length)} of ${short(rows.length)} sources are prominent for ${got.length === 2 ? 'both' : 'all three'}: ${[...shared].sort((x, y) => sum(y) - sum(x)).slice(0, 3).map(r => r.name).join(', ')}.` : 'These topics share no prominent source.',
      facts: [{ label: 'Shared', value: shared.length, kind: 'num' }, ...got.map((g, i) => ({ label: `Only ${g.title}`, value: rows.filter(r => r.in === 1 && r.n[i] != null).length, kind: 'num' as const }))], charts: [],
      tables: [
        { id: 'shared', label: 'Shared', facet: 'kind', columns: cols, rows: shared.sort((x, y) => sum(y) - sum(x)).map(r => [r.name, r.kind, ...r.n]), empty: 'Nothing is prominent for all of them.' },
        ...got.map((g, i): ResultTable => ({ id: `only${i}`, label: `Only ${g.title}`, facet: 'kind', columns: cols.slice(0, 2).concat(cols[2 + i]), rows: rows.filter(r => r.in === 1 && r.n[i] != null).sort((x, y) => sum(y) - sum(x)).map(r => [r.name, r.kind, r.n[i]]), empty: 'Everything here is shared.' })),
        ...(got.length === 3 ? [{ id: 'two', label: 'In two of them', facet: 'kind', columns: cols, rows: rows.filter(r => r.in === 2).sort((x, y) => sum(y) - sum(x)).map(r => [r.name, r.kind, ...r.n]), empty: 'None.' } as ResultTable] : []),
      ],
      notes: ['A source counts for a topic when it came up in 3 or more of its searches (2 or more for channels and communities). For podcasts the figure is the share of recent episodes on the topic.', `From the saved results of ${got.map(g => `${g.title} (${g.at.slice(0, 10)})`).join(', ')}.`, DASH_NOTE],
    };
  },
};
