/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { AuditDatabase } from '../AuditDatabase.js';
import { notes, round, short, type View } from './base.js';
import { cleanKeyword, withSite, words, wordOverlap } from './lists.js';
import { buildQueue, notAQuestion, type QueueRow } from './next.js';
import { bySubject, nameOf, near, pathOf, PLAN_DAYS, sitePages, type SitePage } from './siteText.js';
import type { Cell, Outline } from './types.js';

/**
 * The site as it is beside the site as its subjects suggest, with a mark on every page. The sections come
 * from what the pages say; the marks from the same evidence as "What to do next".
 */
export type Mark = 'Keep' | 'Improve' | 'Merge' | 'Split' | 'Create' | 'Decide';
const SAME_SUBJECT = 0.5, JOINS = 0.42, FITS = 0.35;

interface Asked { query: string; impressions: number; position: number }
/** The searches each page is shown for, most shown first. */
function searches(adb: AuditDatabase, end: string): Map<string, Asked[]> {
  const m = new Map<string, Asked[]>();
  for (const r of adb.db.prepare(`SELECT page_key page, query, SUM(impressions) impressions, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) position FROM gsc_rows
      WHERE query IS NOT NULL AND page_key IS NOT NULL AND date > date(@end, '-${PLAN_DAYS} days') AND date <= @end GROUP BY page_key, query HAVING SUM(impressions) >= 10 ORDER BY 3 DESC`).iterate({ end }) as Iterable<Asked & { page: string }>) {
    const l = m.get(r.page) ?? m.set(r.page, []).get(r.page)!; if (l.length < 30) l.push(r);
  }
  return m;
}
/**
 * Two subjects on one page: a second group of searches, unlike the first in words and meaning, that makes up
 * a good part of what the page is shown for, and for which it is not on page one.
 */
export function twoSubjects(asked: Asked[], v: Float32Array[]): { first: string; second: Asked[]; impressions: number; position: number } | null {
  if (asked.length < 4) return null;
  const at = bySubject(v, 0.5), groups = new Map<number, number[]>();
  at.forEach((k, i) => groups.set(k, [...(groups.get(k) ?? []), i]));
  const sum = (l: number[]): number => l.reduce((s, i) => s + asked[i].impressions, 0), all = sum(asked.map((_, i) => i));
  const l = [...groups.values()].sort((a, b) => sum(b) - sum(a)), main = l[0];
  for (const g of l.slice(1)) {
    const n = sum(g), pos = g.reduce((s, i) => s + asked[i].position * asked[i].impressions, 0) / n;
    if (g.length < 2 || n < 100 || n < all * 0.3 || pos <= 10) continue;
    if (g.some(i => main.some(j => near(v[i], v[j]) >= 0.45 || wordOverlap(words(asked[i].query), words(asked[j].query)) > 0))) continue;
    return { first: asked[main[0]].query, second: g.map(i => asked[i]), impressions: n, position: pos };
  }
  return null;
}

export interface Planned { section: string; page: SitePage | null; what: string; mark: Mark; why: string; evidence: string; impressions: number | null }
/** Merge first: work on a page that is to go is wasted. */
export function markOf(p: SitePage, jobs: QueueRow[], split: ReturnType<typeof twoSubjects>): { mark: Mark; why: string; evidence: string } {
  const merge = jobs.find(j => j.type === 'Merge'), work = jobs.filter(j => j.type !== 'Merge');
  if (merge) return { mark: 'Merge', why: merge.why, evidence: merge.evidence };
  if (split) return { mark: 'Split', why: `It is shown for two subjects. "${split.second[0].query}" may deserve a page of its own.`, evidence: `${short(split.impressions)} times shown for ${split.second.length} searches like it, average place ${round(split.position, 1)}` };
  if (work.length) return { mark: 'Improve', why: work.map(j => `${j.what}.`).join(' '), evidence: work[0].evidence };
  if (p.impressions === 0) return { mark: 'Decide', why: 'Google did not show it once. Improve it, fold it into a page that is shown, or leave it if people reach it another way.', evidence: `Not shown in ${PLAN_DAYS} days` };
  return { mark: 'Keep', why: p.impressions == null ? 'No Search Console data here to judge it by.' : 'Nothing found to change.', evidence: p.impressions == null ? '' : `Shown ${short(p.impressions)} times, ${short(p.clicks)} ${p.clicks === 1 ? 'click' : 'clicks'}` };
}

/** Links in the text between the pages a plan is made of. The rest of a big site's links would not fit in memory. */
function bodyLinks(adb: AuditDatabase, pages: ReadonlySet<string>): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  for (const l of adb.db.prepare(`SELECT source_key s, target_key t FROM links WHERE is_internal = 1 AND placement = 'body'`).iterate() as Iterable<{ s: string; t: string }>) if (pages.has(l.s) && pages.has(l.t)) (m.get(l.s) ?? m.set(l.s, new Set()).get(l.s)!).add(l.t);
  return m;
}
export const sitePlan: View = {
  id: 'site-plan', group: 'Site plan', label: 'Site plan', question: 'How should my pages be organised, and which should stay?', free: true, needsSite: true, fields: [],
  title: a => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, ''),
  plan: () => [], seconds: () => 45,
  run: async (a, ctx) => {
    const read = withSite(ctx.dataDir, a.siteUrl, adb => { const s = sitePages(adb); return { ...s, asked: s.end ? searches(adb, s.end) : new Map<string, Asked[]>(), linked: bodyLinks(adb, new Set(s.pages.filter(p => p.kind !== 'support').map(p => p.page))) }; });
    const content = read?.pages.filter(p => p.kind === 'content') ?? [];
    if (!read || content.length < 5) throw new Error('This site has too few crawled pages to plan from. Crawl it first: it is free.');
    ctx.say(`Grouping ${short(content.length)} pages by what they say`);
    const v = await ctx.embed(content.map(p => p.text)), at = bySubject(v, SAME_SUBJECT);
    const queue = await buildQueue(ctx.dataDir, a.siteUrl!, ctx.store, { say: ctx.say, score: ctx.score });
    const jobs = new Map<string, QueueRow[]>(); for (const r of queue?.rows ?? []) for (const u of r.pages ?? (r.page ? [r.page] : [])) jobs.set(u, [...(jobs.get(u) ?? []), r]);
    ctx.say('Looking for pages with two subjects');
    const splits = new Map<string, NonNullable<ReturnType<typeof twoSubjects>>>();
    for (const p of content) { const l = (read.asked.get(p.page) ?? []).filter(x => !notAQuestion(x.query)); if (l.length < 4) continue; const s = twoSubjects(l, await ctx.embed(l.map(x => x.query))); if (s) splits.set(p.page, s); }

    // A group of one or two pages is not a section: it stands with the rest.
    const groups = new Map<number, number[]>(); at.forEach((k, i) => groups.set(k, [...(groups.get(k) ?? []), i]));
    const big = [...groups.values()].filter(g => g.length >= 3), size = new Set(big);
    // A page left over joins the section whose three nearest pages are close, though not close to its middle.
    for (const g of groups.values()) if (!size.has(g)) for (const i of g) {
      const s = big.map(b => ({ b, n: b.filter(j => at[j] === at[b[0]]).map(j => near(v[i], v[j])).sort((x, y) => y - x).slice(0, 3).reduce((t, z) => t + z, 0) / 3 })).sort((x, y) => y.n - x.n)[0];
      if (s && s.n >= JOINS) s.b.push(i);
    }
    const titles = content.map(p => [p.title, ...(read.asked.get(p.page) ?? []).slice(0, 3).map(q => q.query)].join(' | ')), used = new Set<string>();
    const sections = big.map(g => {
      const inIt = new Set(g); let name = nameOf(g.map(i => titles[i]), titles.filter((_, i) => !inIt.has(i)), content[g[0]].title);
      if (used.has(cleanKeyword(name))) name = content[g[0]].title; used.add(cleanKeyword(name));
      // The page that already links to most of the others is the one to build on.
      const lists = read.pages.filter(p => p.kind === 'list' && content.filter(c => read.linked.get(p.page)?.has(c.page)).length <= content.length / 3), out = (from: string): number => g.filter(i => content[i].page !== from && read.linked.get(from)?.has(content[i].page)).length;
      const own = g.map(i => ({ p: content[i], n: out(content[i].page) })), tag = lists.filter(p => wordOverlap(words(p.title), words(name)) >= 0.5).map(p => ({ p, n: out(p.page) }));
      const hub = [...own, ...tag].sort((x, y) => y.n - x.n || y.p.strength - x.p.strength)[0];
      return { name, g, hub: hub.n ? hub : null };
    }).sort((x, y) => y.g.reduce((s, i) => s + (content[i].impressions ?? 0), 0) - x.g.reduce((s, i) => s + (content[i].impressions ?? 0), 0));
    const nameAt = new Map(sections.flatMap(s => s.g.map(i => [i, s.name] as const))), REST = 'On their own';
    const plan: Planned[] = content.map((p, i): Planned => ({ section: nameAt.get(i) ?? REST, page: p, what: p.title, impressions: p.impressions, ...markOf(p, jobs.get(p.page) ?? [], splits.get(p.page) ?? null) }));
    const create = (queue?.rows ?? []).filter(r => r.type === 'Create');
    if (create.length) {
      const cv = await ctx.embed(create.map(r => r.term ?? r.what));
      create.forEach((r, n) => { // beside the pages it is closest to, by the average of the nearest three
        const s = sections.map(x => ({ name: x.name, n: x.g.map(i => near(cv[n], v[i])).sort((p, q) => q - p).slice(0, 3).reduce((t, z) => t + z, 0) / 3 })).sort((x, y) => y.n - x.n)[0];
        plan.push({ section: s && s.n >= FITS ? s.name : REST, page: null, what: r.term ?? r.what, mark: 'Create', why: r.why, evidence: r.evidence, impressions: null });
      });
    }
    const ORDER = [...sections.map(s => s.name), REST], WORK: Mark[] = ['Merge', 'Split', 'Create', 'Improve', 'Decide', 'Keep'];
    plan.sort((x, y) => ORDER.indexOf(x.section) - ORDER.indexOf(y.section) || WORK.indexOf(x.mark) - WORK.indexOf(y.mark) || (y.impressions ?? 0) - (x.impressions ?? 0));
    const count = (m: Mark): number => plan.filter(p => p.mark === m).length, folders = new Map<string, SitePage[]>();
    for (const p of read.pages) folders.set(p.folder, [...(folders.get(p.folder) ?? []), p]);
    const markFor = new Map(plan.filter(p => p.page).map(p => [p.page!.page, p.mark]));
    const outline: Outline[] = [
      { label: 'Now, by address', nodes: [...folders].sort((x, y) => y[1].length - x[1].length).map(([f, l]) => ({ label: f, count: l.length, children: l.map(p => ({ label: p.title, url: p.page, mark: markFor.get(p.page) ?? null })) })) },
      { label: 'Proposed, by subject', nodes: ORDER.filter(s => plan.some(p => p.section === s)).map(s => { const l = plan.filter(p => p.section === s); return { label: s, count: l.length, children: l.map(p => ({ label: p.what, url: p.page?.page ?? null, mark: p.mark })) }; }) },
    ];
    const weak = sections.filter(s => !s.hub || s.hub.n < (s.g.length - 1) / 2);
    const cells = (p: Planned): Cell[] => [p.what, p.mark, p.section, p.why, p.page?.folder ?? null, p.page ? p.impressions : null, p.page ? p.page.clicks : null, p.page?.links ?? null, p.page?.page ?? null, p.evidence || null];
    const rest = plan.filter(p => p.section === REST && p.page).length;
    return {
      verdict: `Your ${short(content.length)} pages form ${sections.length} ${sections.length === 1 ? 'section' : 'sections'}${rest ? `, with ${rest} that stand alone` : ''}. ${plan.length - count('Keep')} ${plan.length - count('Keep') === 1 ? 'needs' : 'need'} a decision or work.${weak.length ? ` ${weak.length} ${weak.length === 1 ? 'section has' : 'sections have'} no page that links to most of the others.` : ''}`,
      facts: (['Keep', 'Improve', 'Merge', 'Split', 'Create', 'Decide'] as Mark[]).map(m => ({ label: m, value: count(m), kind: 'num' as const })),
      charts: [], outline,
      tables: [
        { id: 'plan', label: 'Every page', read: true, facet: 'mark', about: 'What to do with each page, section by section.', rows: plan.map(cells),
          columns: [{ key: 'what', label: 'Page', kind: 'text' }, { key: 'mark', label: 'Mark', kind: 'text' }, { key: 'section', label: 'Proposed section', kind: 'text' }, { key: 'why', label: 'Why', kind: 'text' }, { key: 'now', label: 'Where it is now', kind: 'text' }, { key: 'impressions', label: `Times shown in ${PLAN_DAYS} days`, kind: 'num' }, { key: 'clicks', label: 'Clicks', kind: 'num' }, { key: 'links', label: 'Pages linking to it', kind: 'num' }, { key: 'page', label: 'Address', kind: 'url' }, { key: 'evidence', label: 'Evidence', kind: 'text' }] },
        { id: 'sections', label: 'Sections', read: true, about: 'A section works when one page introduces it and links to the rest.', opens: { table: 'plan', column: 'section' }, empty: 'No three pages are close enough in meaning to form a section.',
          columns: [{ key: 'section', label: 'Section', kind: 'text' }, { key: 'pages', label: 'Pages', kind: 'num' }, { key: 'create', label: 'To create', kind: 'num' }, { key: 'impressions', label: `Times shown in ${PLAN_DAYS} days`, kind: 'num' }, { key: 'hub', label: 'Page that links to most of them', kind: 'url' }, { key: 'linked', label: 'It links to', kind: 'num' }, { key: 'do', label: 'What to do', kind: 'text' }],
          rows: sections.map(s => { const others = s.g.length - (s.hub && s.g.some(i => content[i] === s.hub!.p) ? 1 : 0); return [s.name, s.g.length, plan.filter(p => p.section === s.name && p.mark === 'Create').length, read.shown ? s.g.reduce((n, i) => n + (content[i].impressions ?? 0), 0) : null, s.hub?.p.page ?? null, s.hub?.n ?? 0, !s.hub ? 'No page here links to the others. Choose one to introduce the subject, and link them both ways.' : s.hub.n >= others ? 'Linked to every page.' : `Link to the other ${others - s.hub.n} from ${pathOf(s.hub.p.page)}.`]; }) },
      ],
      notes: notes(
        'A section is about how pages link to each other. It is not a reason to change their addresses: that costs redirects and lost links.',
        'Sections come from what the pages say, worked out on this computer. Their names are taken from your titles. Move a page if it reads better elsewhere.',
        '"Improve", "Merge" and "Create" come from What to do next, which has the clicks each could add. "Split" and "Decide" are leads, not verdicts.',
        read.total > read.pages.length && `Read the ${short(read.pages.length)} pages shown most, of ${short(read.total)}.`,
        `${short(read.pages.length - content.length)} pages are left out of the sections: the home page, lists such as tags and categories, and pages about the business.`,
        !!queue?.small.length && `${queue.small.length} small jobs in What to do next, worth under a click a month each, are not marked here.`,
        ...(queue?.notes ?? []).filter(n => /Sync|crawl/i.test(n))),
    };
  },
};
