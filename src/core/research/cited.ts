/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { baseDomain, citedKind, isShopLink, promotes, readArticle, SOCIAL, type Article, type CitedKind } from '../article.js';
import { each, NotRead } from '../politeReader.js';
import { readSite, storyLinks } from '../siteKind.js';
import { domainArg, notes, ownHost, short, shortTitle, type Ask, type RunCtx, type View } from './base.js';
import { says } from './audienceTerms.js';
import { readFeed } from './podcasts.js';
import { DASH_NOTE, type Cell, type Payload, type ResultTable } from './types.js';

/**
 * What the publications in a field cite: their recent articles are read politely, and the links their
 * writers put in a sentence are kept with that sentence. Counted by publication, so one site that links
 * to the same page fifty times counts once.
 */
const MOST_SITES = 30, AT_ONCE = 8, WRITER_DAYS = 90, WRITER_MIN = 2, FURNITURE = 0.6;
interface Kept { site: string; article: Article; url: string; host: string; sentence: string; anchor: string; kind: CitedKind }
interface SiteRead { site: string; name: string; found: number; articles: Article[]; error: string | null; dropped: { own: number; social: number; shop: number; furniture: number } }

export const publicationsOf = (a: Ask, ctx: Pick<RunCtx, 'store'>): string[] => allPublications(a, ctx).slice(0, MOST_SITES);
function allPublications(a: Ask, ctx: Pick<RunCtx, 'store'>): string[] {
  const typed = (a.publications as string[] | null ?? []).filter(x => x.trim()).map(domainArg);
  const r = Number(a.from) > 0 ? ctx.store.result(Number(a.from)) : null, t = r?.view === 'audience' ? (r.payload as Payload).tables.find(x => x.id === 'sites') : null;
  const k = t?.columns.findIndex(c => c.key === 'kind') ?? -1, saved = (t?.rows ?? []).filter(x => x[k] === 'Publication').map(x => String(x[0]));
  const l = [...new Set([...typed, ...saved])].filter(d => !ownHost(a, d));
  if (!l.length) throw new Error(r ? 'That audience result has no publications in it. Type some instead.' : 'Add at least one publication, such as a magazine or blog in your field.');
  if (typed.length > MOST_SITES) throw new Error(`Up to ${MOST_SITES} publications at a time.`);
  return l;
}

async function readPublication(ctx: RunCtx, site: string, want: number, topic: string, tick: () => void): Promise<SiteRead> {
  const out: SiteRead = { site, name: site, found: 0, articles: [], error: null, dropped: { own: 0, social: 0, shop: 0, furniture: 0 } };
  try {
    const home = await ctx.visit(`https://${site}/`), facts = readSite(home.text, home.url), urls = new Set<string>(), base = baseDomain(new URL(home.url).hostname), onTopic = new Set<string>();
    out.name = facts.name ?? site;
    const take = (u: string | null): void => { try { const x = new URL(u!, home.url); x.hash = ''; if (baseDomain(x.hostname) === base && x.pathname.length > 1) urls.add(x.href); } catch { /* no address */ } };
    for (const f of facts.feeds.slice(0, 2)) if (topic || urls.size < want) try { readFeed((await ctx.visit(f, { maxBytes: 3_000_000 })).text).episodes.forEach(e => { take(e.url); if (topic && e.url && says(`${e.title} ${e.about}`, topic)) onTopic.add(e.url); }); } catch { /* the front page may still do */ }
    for (const u of storyLinks(home.text, home.url)) if (topic || urls.size < want) take(u);
    out.found = urls.size;
    // Articles about the topic first, so its writers are found; then the newest.
    const near = (u: string): number => Number(!!topic && (onTopic.has(u) || says(new URL(u).pathname.replace(/[^a-z0-9]+/gi, ' '), topic)));
    for (const u of [...urls].sort((x, y) => near(y) - near(x)).slice(0, want)) {
      try { const p = await ctx.visit(u), art = readArticle(p.text, p.url); if (art.body) out.articles.push(art); } catch (e) { if (e instanceof NotRead && (e.reason === 'stopped' || e.reason === 'slow')) { out.error = e.message; break; } }
      tick();
    }
    if (urls.size && !out.articles.length) out.error ??= 'No article text was recognised on the pages read.';
    if (!urls.size) out.error = 'No articles were found on its front page or in its feed.';
  } catch (e) { out.error = e instanceof Error ? e.message : String(e); }
  return out;
}
/** Links a writer chose: never the publication's own group, a share button, a shop, or what every article carries. */
export function chosen(s: SiteRead, publications: ReadonlySet<string>): Kept[] {
  const base = baseDomain(s.site), on = new Map<string, number>(), out: Kept[] = [];
  for (const a of s.articles) for (const h of new Set(a.links.map(l => l.url))) on.set(h, (on.get(h) ?? 0) + 1);
  for (const a of s.articles) {
    const seen = new Set<string>();
    for (const l of a.links) {
      if (baseDomain(l.host) === base) { s.dropped.own++; continue; }
      if (SOCIAL.test(l.host) || promotes(l.url, s.site)) { s.dropped.social++; continue; }
      if (isShopLink(new URL(l.url), l.sponsored)) { s.dropped.shop++; continue; }
      if (s.articles.length >= 5 && on.get(l.url)! >= s.articles.length * FURNITURE) { s.dropped.furniture++; continue; }
      if (seen.has(l.url)) continue;
      seen.add(l.url); out.push({ site: s.site, article: a, url: l.url, host: l.host, sentence: l.sentence, anchor: l.anchor, kind: citedKind(l, publications) });
    }
  }
  return out;
}
const most = <T>(l: T[]): T | null => { const n = new Map<T, number>(); for (const x of l) n.set(x, (n.get(x) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null; };

/** Writers with enough recent articles on the topic, and the articles that show it. */
export function writersOf(sites: SiteRead[], about: (a: Article) => boolean, now = Date.now()): { name: string; site: string; publication: string; articles: Article[]; freelance: boolean }[] {
  const m = new Map<string, { name: string; site: string; publication: string; articles: Article[] }>(), at = new Map<string, Set<string>>();
  for (const s of sites) for (const a of s.articles) if (a.author) {
    const n = a.author.toLowerCase();
    (at.get(n) ?? at.set(n, new Set()).get(n)!).add(baseDomain(s.site));
    if (!a.date || now - Date.parse(a.date) > WRITER_DAYS * 86400000 || !about(a)) continue;
    const k = `${n}|${s.site}`, x = m.get(k) ?? { name: a.author, site: s.site, publication: s.name, articles: [] };
    x.articles.push(a); m.set(k, x);
  }
  return [...m.values()].filter(w => w.articles.length >= WRITER_MIN).map(w => ({ ...w, freelance: at.get(w.name.toLowerCase())!.size > 1 })).sort((a, b) => b.articles.length - a.articles.length);
}

export const cited: View = {
  id: 'cited', group: 'Stories and PR', label: 'What publications cite', question: 'What do publications in my field link to as sources?', free: true,
  fields: [
    { id: 'publications', kind: 'lines', label: 'Publications (10 to 30 is best, one per line)', example: 'example.com', what: 'domain', max: MOST_SITES },
    { id: 'from', kind: 'choice', label: 'Or take them from a saved audience', options: [{ value: '', label: 'None' }], saved: 'audience', help: 'Uses the sites marked Publication.' },
    { id: 'each', kind: 'choice', label: 'Recent articles from each', options: ['10', '25', '50'].map(v => ({ value: v, label: v })) },
    { id: 'topic', kind: 'text', label: 'Topic, to find writers who cover it (optional)', example: 'running shoes', what: 'topic' },
  ],
  title: a => (String(a.topic ?? '') || (a.publications as string[] | null)?.[0] || 'Saved audience'),
  seconds: (a, ctx) => { const n = publicationsOf(a, ctx).length; return Math.ceil(n / AT_ONCE) * (Number(a.each) + 4) * 2; },
  plan: (a, ctx) => { const n = publicationsOf(a, ctx).length; return [{ label: `Reading up to ${short(n * Number(a.each))} articles on ${n} ${n === 1 ? 'site' : 'sites'}, one page a second on each, where its robots.txt allows`, usd: 0 }]; },
  run: async (a, ctx) => {
    const list = publicationsOf(a, ctx), want = Number(a.each), topic = String(a.topic ?? '').trim(), total = list.length * want; let done = 0;
    const sites = (await each(list, AT_ONCE, s => readPublication(ctx, s, want, topic, () => ctx.say(`Reading articles: ${++done} of up to ${short(total)}`)))).filter((x): x is SiteRead => !!x);
    const read = sites.filter(s => s.articles.length), pubs = new Set(list.map(baseDomain)), all = read.flatMap(s => chosen(s, pubs));
    if (!read.length) throw new Error(`None of these sites could be read. ${sites[0]?.error ?? ''}`.trim());
    const ai = ctx.store.aiSources(), about = (x: Article): boolean => !topic || says(x.title, topic) || x.links.some(l => says(l.sentence, topic));
    const group = (key: (k: Kept) => string): Map<string, Kept[]> => { const m = new Map<string, Kept[]>(); for (const k of all) (m.get(key(k)) ?? m.set(key(k), []).get(key(k))!).push(k); return m; };
    const n = (l: Kept[]): number => new Set(l.map(k => k.site)).size, arts = (l: Kept[]): number => new Set(l.map(k => k.article.url)).size;
    const order = (x: [string, Kept[]], y: [string, Kept[]]): number => n(y[1]) - n(x[1]) || arts(y[1]) - arts(x[1]) || x[0].localeCompare(y[0]);
    const sources = [...group(k => k.host)].sort(order), pages = [...group(k => k.url)].filter(([u]) => new URL(u).pathname.length > 1).sort(order), writers = writersOf(read, about);
    const kinds = [...group(k => k.kind)].sort(order), shared = sources.filter(([, l]) => n(l) > 1), articles = read.reduce((s, r) => s + r.articles.length, 0);
    const drop = read.reduce((s, r) => ({ own: s.own + r.dropped.own, social: s.social + r.dropped.social, shop: s.shop + r.dropped.shop, furniture: s.furniture + r.dropped.furniture }), { own: 0, social: 0, shop: 0, furniture: 0 });
    const bodies = sites.filter(s => s.error), table = (t: ResultTable): ResultTable => t;
    return {
      verdict: shared.length ? `The source most of them share is ${shared[0][0]}, cited by ${n(shared[0][1])} of ${read.length}. What they cite most is: ${kinds.slice(0, 2).map(([k]) => k.toLowerCase()).join(', then ')}.` : `No source is cited by more than one of the ${read.length} publications read. What they cite most is: ${kinds.slice(0, 2).map(([k]) => k.toLowerCase()).join(', then ') || 'nothing outside their own site'}.`,
      facts: [{ label: 'Publications read', value: read.length, kind: 'num', note: `of ${list.length}` }, { label: 'Articles read', value: articles, kind: 'num' }, { label: 'Sources cited', value: sources.length, kind: 'num' }, { label: 'Cited by 2 or more', value: shared.length, kind: 'num' }, { label: 'Writers to consider', value: writers.length, kind: 'num', note: `${WRITER_MIN} or more articles in ${WRITER_DAYS} days` }],
      charts: [],
      tables: [
        table({ id: 'sources', label: 'Sources', facet: 'kind', opens: { table: 'evidence', column: 'source' }, about: 'Ordered by how many publications cite it, not by how many links it has. "In AI answers" counts the AI Overviews stored here that name the site.', columns: [{ key: 'source', label: 'Source', kind: 'text' }, { key: 'kind', label: 'Mostly cited as', kind: 'text' }, { key: 'pubs', label: `Publications citing it (of ${read.length})`, kind: 'num' }, { key: 'articles', label: 'Articles', kind: 'num' }, { key: 'pages', label: 'Different pages', kind: 'num' }, { key: 'ai', label: 'In AI answers', kind: 'num' }, { key: 'example', label: 'Cited like this', kind: 'text' }],
          rows: sources.map(([h, l]): Cell[] => [h, most(l.map(k => k.kind)), n(l), arts(l), new Set(l.map(k => k.url)).size, ai.answers ? ai.hosts.get(h) ?? 0 : null, l[0].sentence]), empty: 'These articles link to nothing outside their own sites.' }),
        table({ id: 'pages', label: 'Pages they cite', facet: 'kind', opens: { table: 'evidence', column: 'url' }, columns: [{ key: 'url', label: 'Page', kind: 'url' }, { key: 'kind', label: 'Cited as', kind: 'text' }, { key: 'pubs', label: 'Publications citing it', kind: 'num' }, { key: 'articles', label: 'Articles', kind: 'num' }, { key: 'words', label: 'Linked words', kind: 'text' }],
          rows: pages.map(([u, l]): Cell[] => [u, most(l.map(k => k.kind)), n(l), arts(l), l[0].anchor]) }),
        table({ id: 'kinds', label: 'Kinds of source', about: 'Told from the address of the cited page and the sentence around the link, by fixed rules. Some will be wrong: open the evidence.', opens: { table: 'evidence', column: 'kind' }, columns: [{ key: 'kind', label: 'Kind', kind: 'text' }, { key: 'pubs', label: 'Publications using it', kind: 'num' }, { key: 'links', label: 'Times cited', kind: 'num' }, { key: 'top', label: 'Most used', kind: 'text' }],
          rows: kinds.map(([k, l]): Cell[] => [k, n(l), l.length, most(l.map(x => x.host))]) }),
        table({ id: 'publications', label: 'Publications', opens: { table: 'evidence', column: 'publication' }, about: 'A site that never links out is a poor prospect for a link, though it may still mention you.', columns: [{ key: 'publication', label: 'Publication', kind: 'text' }, { key: 'read', label: 'Articles read', kind: 'num' }, { key: 'out', label: 'Articles that cite others', kind: 'num' }, { key: 'links', label: 'Citations per article', kind: 'num' }, { key: 'kinds', label: 'Cites mostly', kind: 'text' }, { key: 'newest', label: 'Newest article read', kind: 'text' }, { key: 'problem', label: 'Problem', kind: 'text' }],
          rows: sites.map((s): Cell[] => { const l = all.filter(k => k.site === s.site), r = s.articles.length; return [s.site, r || null, r ? arts(l) : null, r ? Math.round((l.length / r) * 10) / 10 : null, most(l.map(k => k.kind)), s.articles.map(x => x.date).filter((d): d is string => !!d).sort().pop() ?? null, s.error]; }).sort((x, y) => Number(y[2] ?? -1) - Number(x[2] ?? -1)) }),
        table({ id: 'writers', label: 'Writers', contacts: 'writer', about: `${WRITER_MIN} or more articles ${topic ? `about "${topic}" ` : ''}in the last ${WRITER_DAYS} days, from those read. Names are as printed. No address is guessed: find the one the publication gives.`, columns: [{ key: 'writer', label: 'Writer', kind: 'text' }, { key: 'publication', label: 'Publication', kind: 'text' }, { key: 'articles', label: 'Articles', kind: 'num' }, { key: 'latest', label: 'Latest', kind: 'text' }, { key: 'title', label: 'Its title', kind: 'text' }, { key: 'link', label: 'Article', kind: 'url' }, { key: 'other', label: 'Another article', kind: 'url' }, { key: 'freelance', label: 'Writes for several of these', kind: 'text' }],
          rows: writers.map((w): Cell[] => { const l = [...w.articles].sort((x, y) => y.date!.localeCompare(x.date!)); return [`${w.name}, ${w.site}`, w.publication, l.length, l[0].date, shortTitle(l[0].title), l[0].url, l[1].url, w.freelance ? 'Yes, may be freelance' : 'No']; }), empty: topic ? `No writer in these articles has ${WRITER_MIN} recent ones about "${topic}".` : 'No writer has enough recent articles among those read.' }),
        table({ id: 'evidence', label: 'Every citation', facet: 'kind', read: true, columns: [{ key: 'publication', label: 'Publication', kind: 'text' }, { key: 'source', label: 'Source', kind: 'text' }, { key: 'kind', label: 'Kind', kind: 'text' }, { key: 'sentence', label: 'What the article says', kind: 'text' }, { key: 'url', label: 'Links to', kind: 'url' }, { key: 'article', label: 'Article', kind: 'url' }, { key: 'date', label: 'Published', kind: 'text' }],
          rows: all.map((k): Cell[] => [k.site, k.host, k.kind, k.sentence, k.url, k.article.url, k.article.date]) }),
      ],
      notes: notes(allPublications(a, ctx).length > list.length && `Read the first ${list.length} of ${allPublications(a, ctx).length} publications.`, 
        'Only links inside a sentence of the article count.', `Left out: ${short(drop.own)} links to the publication's own pages, ${short(drop.social)} to social networks, share buttons or its own apps, ${short(drop.shop)} to shops or through affiliate links, ${short(drop.furniture)} that nearly every article carries.`,
        bodies.length > 0 && `${bodies.length} of ${list.length} publications could not be read, or not in full. "Publications" says why.`,
        read.some(s => s.found < want) && 'Some sites list fewer recent articles than asked for, so fewer were read.',
        ai.answers === 0 ? 'No AI answers are stored here yet, so that column is empty.' : `"In AI answers" is from ${short(ai.answers)} answers stored by other Research views. They may be about other topics.`,
        'If you write to people in the UK: sole traders and freelance writers count as individuals under the e-privacy rules. Say who you are and offer a way to opt out. This is not legal advice.', DASH_NOTE),
    };
  },
};
