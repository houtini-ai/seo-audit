/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { getClickstream, CLICKSTREAM_LANGUAGES, readerPaths } from '../sources/clickstream.js';
import { itemsOf } from '../dfsTypes.js';
import { fetchMetrics, keywordData, metricsPrice, notes, type RunCtx, type View } from './base.js';
import { ANSWERED, modelReady, OwnPassages, type Coverage } from './coverage.js';
import { cleanKeyword, withSite, withSiteAsync, words, wordOverlap } from './lists.js';
import { languageFor, type Cell } from './types.js';
import { gscFreshness } from '../gscFreshness.js';
import { queryRowsFor } from '../gscQueryTotals.js';
import { hasGscRows } from '../gscRows.js';

/**
 * What a subject is made of, from Wikidata (its kinds, parts and properties) and the headings of its Wikipedia
 * article, held against what people search for and what the site already answers. Encyclopaedias are complete
 * and buyers are not, so nothing without searches is ever proposed.
 */
export type BranchKind = 'Kind of it' | 'Part of it' | 'Something to say about it' | 'Section of its article' | 'Read next';
export interface Branch { kind: BranchKind; name: string; /** What someone would type for it. */ phrase: string }
const CHECK = 200, WD = 'https://www.wikidata.org/w/api.php';
const BORING = /^(?:see also|references?|notes?|footnotes|citations|sources|external links|further reading|bibliography|gallery|explanatory notes|works cited|general (?:references|and cited).*|in popular culture|etymology)$/i;
/** Properties about the record and not the thing. */
const RECORD = new Set(['P31', 'P279', 'P361', 'P527', 'P910', 'P1424', 'P1889', 'P1269', 'P1343', 'P2959', 'P5008', 'P6104', 'P7867', 'P1963', 'P1687', 'P1482', 'P2184', 'P971', 'P301', 'P460', 'P1382', 'P3113', 'P5125', 'P7084', 'P4224']);

const wiki = (ctx: Pick<RunCtx, 'sources'>, lang: string, q: Record<string, string>): Promise<any> => ctx.sources.json('wikipedia', `https://${lang}.wikipedia.org/w/api.php?${new URLSearchParams({ ...q, format: 'json', formatversion: '2', maxlag: '5' })}`);
const wd = (ctx: Pick<RunCtx, 'sources'>, q: Record<string, string>): Promise<any> => ctx.sources.json('wikidata', `${WD}?${new URLSearchParams({ ...q, format: 'json' })}`);

/** The article that is about the topic, not one that mentions it. */
export async function articleFor(ctx: Pick<RunCtx, 'sources'>, lang: string, topic: string): Promise<{ title: string; qid: string | null } | null> {
  const r = await wiki(ctx, lang, { action: 'query', list: 'search', srsearch: topic, srlimit: '10', srprop: 'redirecttitle' });
  const w = words(topic), fit = (s: { title: string; redirecttitle?: string }): number => Math.max(...[s.title, s.redirecttitle].map(x => (x ? wordOverlap(words(x.replace(/\s*\(.*\)$/, '')), w) : 0)));
  const hit = ((r.query?.search ?? []) as { title: string; redirecttitle?: string }[]).map(s => ({ s, n: fit(s) })).filter(x => x.n >= 0.5).sort((a, b) => b.n - a.n)[0]?.s;
  if (!hit) return null;
  const p = await wiki(ctx, lang, { action: 'query', prop: 'pageprops', ppprop: 'wikibase_item', titles: hit.title, redirects: '1' });
  return { title: hit.title, qid: p.query?.pages?.[0]?.pageprops?.wikibase_item ?? null };
}
/** Names in the reader's language, only for things with an article of their own: the rest are too obscure to plan by. */
async function named(ctx: Pick<RunCtx, 'sources'>, ids: string[], lang: string, article: boolean): Promise<{ id: string; label: string; type: string | null }[]> {
  const out: { id: string; label: string; type: string | null }[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = await wd(ctx, { action: 'wbgetentities', ids: ids.slice(i, i + 50).join('|'), props: article ? 'labels|sitelinks' : 'labels|datatype', languages: lang, ...(article ? { sitefilter: `${lang}wiki` } : {}) });
    for (const e of Object.values(r.entities ?? {}) as any[]) { const label = e.labels?.[lang]?.value; if (label && (!article || e.sitelinks?.[`${lang}wiki`])) out.push({ id: e.id, label, type: e.datatype ?? null }); }
  }
  return out;
}
const claims = async (ctx: Pick<RunCtx, 'sources'>, id: string, property: string): Promise<string[]> => (((await wd(ctx, { action: 'wbgetclaims', entity: id, property })).claims?.[property] ?? []) as any[]).map(c => c?.mainsnak?.datavalue?.value?.id).filter(Boolean);
const kindsOf = async (ctx: Pick<RunCtx, 'sources'>, id: string): Promise<string[]> => (((await wd(ctx, { action: 'query', list: 'search', srsearch: `haswbstatement:P279=${id}`, srnamespace: '0', srlimit: '50' })).query?.search ?? []) as { title: string }[]).map(s => s.title);

export async function branches(ctx: Pick<RunCtx, 'sources' | 'say'>, lang: string, topic: string, at: { title: string; qid: string | null }): Promise<Branch[]> {
  const out = new Map<string, Branch>(), t = cleanKeyword(topic);
  const add = (kind: BranchKind, name: string, phrase: string): void => { const k = [...words(phrase)].sort().join(' '); if (k && k !== [...words(t)].sort().join(' ') && !out.has(k)) out.set(k, { kind, name, phrase: cleanKeyword(phrase) }); };
  const withTopic = (x: string): string => (wordOverlap(words(x), words(t)) > 0 ? x : `${t} ${x}`);
  const names = new Set<string>();
  if (at.qid) {
    ctx.say('Reading its kinds and parts on Wikidata');
    const first = await named(ctx, await kindsOf(ctx, at.qid), lang, true);
    for (const k of first) { add('Kind of it', k.label, k.label); names.add(cleanKeyword(k.label)); }
    for (const k of first.slice(0, 8)) for (const n of await named(ctx, await kindsOf(ctx, k.id), lang, true)) add('Kind of it', n.label, n.label);
    const parts = (await named(ctx, await claims(ctx, at.qid, 'P527'), lang, true)).map(n => n.label).filter(x => !names.has(cleanKeyword(x)));
    for (const x of parts) add('Part of it', x, withTopic(x));
    ctx.say('Reading what there is to say about it');
    const up = (await claims(ctx, at.qid, 'P279')).slice(0, 3), props = new Set<string>();
    for (const id of [at.qid, ...up]) for (const p of await claims(ctx, id, 'P1963')) if (!RECORD.has(p)) props.add(p);
    for (const p of await named(ctx, [...props], lang, false)) if (['quantity', 'wikibase-item', 'time', 'monolingualtext'].includes(p.type ?? '')) add('Something to say about it', p.label, withTopic(p.label));
  }
  ctx.say('Reading the headings of its article');
  const s = await wiki(ctx, lang, { action: 'parse', page: at.title, prop: 'sections', redirects: '1' });
  const lines = ((s.parse?.sections ?? []) as { line: string; level: string }[]).filter(x => Number(x.level) <= 3).map(x => x.line.replace(/<[^>]+>/g, '').replace(/[<>]/g, '').replace(/&amp;/g, '&').trim()).filter(x => !BORING.test(x));
  for (const x of lines) add('Section of its article', x, withTopic(x));
  return [...out.values()];
}

interface Weighed extends Branch { impressions: number | null; volume: number | null; own: Coverage | null }
const asked = (b: Weighed): boolean => (b.volume ?? 0) > 0 || (b.impressions ?? 0) >= 10;

export const topicCover: View = {
  id: 'topic-cover', group: 'Site plan', label: 'Topic coverage', question: 'What is there to say about a subject, and what have I left out?', country: true,
  fields: [{ id: 'topic', kind: 'text', what: 'topic', label: 'Topic', example: 'espresso machine', help: 'A subject Wikipedia has an article on.' },
    { id: 'volumes', kind: 'tick', label: 'Look up how often each is searched', on: true, help: 'Paid. Without it, only searches your site is shown for count as demand.' },
    { id: 'paths', kind: 'tick', label: 'Add what Wikipedia readers open next', on: false, help: 'Free. Downloads a file of up to 450 MB, once a month.' }],
  title: a => cleanKeyword(a.topic),
  plan: a => { if (!cleanKeyword(a.topic)) throw new Error('Type a topic first.'); return a.volumes ? [{ label: `Searches a month for up to ${CHECK} subtopics`, usd: metricsPrice(CHECK * 2) }] : []; },
  seconds: a => 60 + (a.paths ? 120 : 0),
  run: async (a, ctx) => {
    const topic = cleanKeyword(a.topic), lang = languageFor(a.locationCode);
    ctx.say('Finding its Wikipedia article');
    const at = await articleFor(ctx, lang, topic);
    if (!at) throw new Error(`Wikipedia has no article that is plainly about "${topic}". Try a broader or plainer name for it.`);
    if (a.siteUrl) await modelReady(ctx.score);
    let list = await branches(ctx, lang, topic, at), month: string | null = null;
    if (a.paths) {
      if (!CLICKSTREAM_LANGUAGES.includes(lang)) throw new Error('Wikipedia does not publish reader paths in this language. Untick them and run it again.');
      const f = await getClickstream(ctx.sources, lang, ctx.say); month = f.month;
      const have = new Set(list.map(b => [...words(b.phrase)].sort().join(' ')));
      for (const h of (await readerPaths(f.file, [at.title], ctx.say)).filter(h => h.to >= 50 && !/^(?:other-|Main_Page)/.test(h.other)).sort((x, y) => y.to - x.to).slice(0, 25)) { const name = h.other.replace(/_/g, ' '), k = [...words(name)].sort().join(' '); if (!have.has(k)) { have.add(k); list.push({ kind: 'Read next', name, phrase: cleanKeyword(name.replace(/\s*\(.*\)$/, '')) }); } }
    }
    const found = list.length, turn: BranchKind[] = ['Kind of it', 'Read next', 'Part of it', 'Something to say about it', 'Section of its article'];
    list = list.sort((x, y) => turn.indexOf(x.kind) - turn.indexOf(y.kind)).slice(0, CHECK);
    const volumes = new Map<string, number | null>();
    // A name of two words or more is looked up alone too: "mixture of experts" is a search as it stands.
    const bare = (b: Branch): string | null => { const n = cleanKeyword(b.name.replace(/\s*\(.*\)$/, '')); return n !== b.phrase && words(n).size > 1 ? n : null; };
    if (a.volumes && list.length) for (const k of itemsOf(await fetchMetrics(ctx, a, [...new Set(list.flatMap(b => [b.phrase, bare(b) ?? b.phrase]))], 'Looking up how often each is searched')) as any[]) { const d = keywordData(k); volumes.set(d.keyword, d.volume); }
    // How often the site was shown for searches that hold all of its words.
    const shown = withSite(ctx.dataDir, a.siteUrl, adb => {
      const end = hasGscRows(adb.db) ? gscFreshness(adb.db).effectiveMax : null; if (!end) return null;
      const q = (adb.db.prepare(`SELECT query, SUM(impressions) i FROM ${queryRowsFor(adb.db, end, 90).table} WHERE query IS NOT NULL AND date > date(@end, '-90 days') AND date <= @end GROUP BY query HAVING SUM(impressions) >= 3 ORDER BY 2 DESC LIMIT 50000`).all({ end }) as { query: string; i: number }[]).map(r => ({ w: words(r.query), i: r.i }));
      return new Map(list.map(b => { const w = [...words(b.phrase)]; return [b.phrase, q.reduce((s, r) => s + (w.every(x => r.w.has(x)) ? r.i : 0), 0)]; }));
    });
    const weighed: Weighed[] = list.map(b => ({ ...b, impressions: shown?.get(b.phrase) ?? null, volume: volumes.get(b.phrase) ?? null, own: null }));
    const tested = !!a.siteUrl && !!(await withSiteAsync(ctx.dataDir, a.siteUrl, async adb => {
      const own = new OwnPassages(adb, ctx.score); if (!own.size) return false;
      const l = weighed.filter(asked); for (const [i, b] of l.entries()) { if (i % 5 === 0) ctx.say(`Checking what your pages say: ${i + 1} of ${l.length}`); b.own = await own.best(b.phrase); }
      return true;
    }));
    weighed.sort((x, y) => (y.volume ?? 0) - (x.volume ?? 0) || (y.impressions ?? 0) - (x.impressions ?? 0));
    const wanted = weighed.filter(asked), open = wanted.filter(b => !tested || b.own?.state !== 'yes'), done = wanted.filter(b => tested && b.own?.state === 'yes'), none = weighed.filter(b => !asked(b));
    const what = (b: Weighed): string => !tested ? 'Choose your site to see whether you cover it' : !b.own || b.own.state === 'no' ? (b.kind === 'Kind of it' || b.kind === 'Read next' ? 'Consider a page about it' : 'Add a section about it') : `Say more, on the page that touches on it${b.own.heading ? `, under "${b.own.heading}"` : ''}`;
    const COLS = [{ key: 'name', label: 'Subtopic', kind: 'text' as const }, { key: 'kind', label: 'What it is', kind: 'text' as const }, { key: 'phrase', label: 'As a search', kind: 'keyword' as const }, { key: 'volume', label: 'Searches a month', kind: 'num' as const }, { key: 'impressions', label: 'You were shown, 90 days', kind: 'num' as const }];
    const base = (b: Weighed): Cell[] => [b.name, b.kind, b.phrase, b.volume, b.impressions], top = open.find(b => !tested || !b.own || b.own.state === 'no');
    return {
      verdict: !wanted.length && !a.volumes ? `Found ${list.length} subtopics${shown ? ', and your site is not shown for any of them' : ''}. How often people search for them was not looked up.` : !wanted.length ? `Nobody seems to search for the ${list.length} subtopics found, so none is worth a page yet.` : !tested ? `${wanted.length} of ${list.length} subtopics are searched for. The biggest is "${wanted[0].name}".` : `You answer ${done.length} of the ${wanted.length} subtopics people search for.${top ? ` The biggest you leave out is "${top.name}".` : ''}`,
      facts: [{ label: 'Subtopics found', value: found, kind: 'num', note: `from "${at.title}"` }, { label: 'Searched for', value: a.volumes || shown ? wanted.length : null, kind: 'num' }, { label: 'You answer', value: tested ? done.length : null, kind: 'num' }, { label: 'Worth covering', value: tested ? open.length : null, kind: 'num' }],
      charts: [],
      tables: [
        { id: 'open', label: tested ? 'Worth covering' : 'Searched for', facet: 'kind', keywords: true, columns: [...COLS, { key: 'state', label: 'Your site', kind: 'text' }, { key: 'do', label: 'What to do', kind: 'text' }, { key: 'page', label: 'Your nearest page', kind: 'url' }], rows: open.map(b => [...base(b), b.own ? ANSWERED[b.own.state] : tested ? ANSWERED.no : null, what(b), b.own && b.own.state !== 'no' ? b.own.page : null]), empty: wanted.length ? 'Nothing: every subtopic people search for is answered.' : 'No subtopic was seen being searched for.' },
        ...(done.length ? [{ id: 'done', label: 'You answer it', facet: 'kind', columns: [...COLS, { key: 'page', label: 'Your page', kind: 'url' as const }, { key: 'heading', label: 'Under this heading', kind: 'text' as const }], rows: done.map(b => [...base(b), b.own!.page, b.own!.heading]) }] : []),
        { id: 'none', label: 'No searches seen', facet: 'kind', about: 'An encyclopaedia covers these, and nobody was seen searching for them. That is a reason not to give them a page. One may still belong in a page you have, and a name searched for alone may be a subject in its own right.', columns: [...COLS, { key: 'alone', label: 'Its name alone, searches a month', kind: 'num' }], rows: none.map(b => ({ b, n: bare(b) ? volumes.get(bare(b)!) ?? null : null })).sort((x, y) => (y.n ?? 0) - (x.n ?? 0)).map(({ b, n }) => [...base(b), n]) },
      ],
      notes: notes(`Subtopics from Wikidata and the headings of "${at.title}" on Wikipedia, CC BY-SA 4.0. No passage of theirs is kept.`,
        month && `"Read next": the articles most readers opened from it in ${month}, from the Wikipedia clickstream.`,
        found > list.length && `Looked at ${list.length} of the ${found} subtopics found: kinds and parts first.`,
        !a.volumes && 'Searches a month were not looked up, so a subtopic your site is never shown for counts as "No searches seen". Tick the look-up to know.',
        'A name can mean something else too, and then its searches are not all about your topic. Look before you write.',
        'Two names for one thing may both be listed, and DataForSEO may count a search under another wording of it.',
        a.siteUrl && !tested && 'Your site has no crawled text, so what you already answer is not known. Crawl it first: it is free.',
        '"You answer it" is judged by a small model on this computer. It judges the subject, not whether the answer is right.', 'A dash means not measured, never zero.'),
    };
  },
};
