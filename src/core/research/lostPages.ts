/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { pathOf as rawPath } from '../../generators/index.js';
import { lifetimePageRows } from '../gscPageTotals.js';
import { hasGscRows } from '../gscRows.js';
import { probeUrls, type ProbeResult } from '../probeUrls.js';
import { slugSimilarity, tokenWeights } from '../triage404.js';
import { hostFormForProperty, urlKey } from '../url-key.js';
import { notes, short, type View } from './base.js';
import { withSite } from './lists.js';
import type { Cell } from './types.js';

/**
 * Pages the site used to have that now fail: old addresses from the Internet Archive, Search Console and stored
 * backlinks, each asked for once now. A page that redirects to its replacement is not lost.
 */
const CHECK = 200, ARCHIVE_ROWS = 10000;
/** Addresses no reader ever had a reason to keep. */
const NOISE = /[?&]|\/(?:wp-(?:json|admin|content|includes|login)|feed|cdn-cgi|xmlrpc|cart|checkout|account|search|embed|amp)(?:[/.]|$)|\.(?:xml|json|txt|js|css|png|jpe?g|gif|svg|webp|ico|pdf|zip|woff2?)$|%7B|%22|["'<>{}\s]|\/page\/\d+|\/{2,}/i;
export const worthAsking = (u: string): boolean => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) && !NOISE.test(x.pathname + x.search) && x.pathname.length < 200; } catch { return false; } };

/** Pages that are meant to end: a closed job, a past event. Only a link from another site makes one worth saving. */
export const ENDS = /\/(?:jobs?|vacanc(?:y|ies)|careers?|events?|offers?|deals?|auctions?|listings?)\/[^/]/i;
export type Fate = 'Gone' | 'Sent to the home page' | 'Fails' | 'Moved' | 'Still there' | 'Not checked';
/** What an old address does today. Sending every old page to the home page tells Google, and the reader, nothing. */
export function fateOf(p: ProbeResult): Fate {
  if (p.rateLimited || p.blockedAsBot && p.finalStatus === 403 || p.finalStatus == null) return 'Not checked';
  if (p.finalStatus === 404 || p.finalStatus === 410) return 'Gone';
  if (p.finalStatus >= 500) return 'Fails';
  if (p.finalStatus >= 400) return 'Not checked';
  if (!p.redirectChain.length) return 'Still there';
  const home = (u: string | null): boolean => { try { return new URL(u!).pathname === '/'; } catch { return false; } };
  return home(p.finalUrl) && !home(p.url) ? 'Sent to the home page' : 'Moved';
}

interface Old { url: string; key: string; seen: string | null; clicks: number | null; impressions: number | null; sites: number | null; from: Set<string> }
export const lostPages: View = {
  id: 'lost-pages', group: 'Site plan', label: 'Lost pages', question: 'Which old pages of mine had value and now fail?', free: true, needsSite: true, fields: [],
  title: a => String(a.siteUrl).replace(/^sc-domain:|^https?:\/\/|\/$/g, ''),
  plan: () => [], seconds: () => 100,
  run: async (a, ctx) => {
    const site = a.siteUrl!, host = site.startsWith('sc-domain:') ? site.slice(10) : new URL(site).hostname, bare = host.replace(/^www\./, ''), hostForm = hostFormForProperty(site) ?? 'asis';
    const old = new Map<string, Old>();
    const add = (url: string, from: string, o: Partial<Old> = {}): void => { if (!worthAsking(url)) return; const key = urlKey(url, { hostForm }), x = old.get(key) ?? { url, key, seen: null, clicks: null, impressions: null, sites: null, from: new Set<string>() }; x.from.add(from); Object.assign(x, o); old.set(key, x); };
    const held = withSite(ctx.dataDir, site, adb => {
      const live = new Map((adb.db.prepare(`SELECT url_key k, url FROM pages WHERE status_code = 200 AND indexable = 1 AND is_internal IS NOT 0`).all() as { k: string; url: string }[]).map(r => [r.k, r.url]));
      const gsc = hasGscRows(adb.db) ? (adb.db.prepare(`SELECT page_key k, SUM(clicks) c, SUM(impressions) i FROM ${lifetimePageRows(adb.db)} WHERE page_key IS NOT NULL GROUP BY page_key HAVING SUM(impressions) >= 10`).all() as { k: string; c: number; i: number }[]) : null;
      return { live, gsc, links: adb.db.prepare(`SELECT url, referring_domains n FROM page_backlinks WHERE referring_domains > 0`).all() as { url: string; n: number }[] };
    });
    if (!held?.live.size) throw new Error('This site has not been crawled here, so its live pages are not known. Crawl it first: it is free.');
    ctx.say('Asking the Internet Archive for old addresses. This can take a minute');
    let archive: string | null = null, cut = false;
    try {
      const l = await ctx.sources.json<string[][]>('wayback', `https://web.archive.org/cdx/search/cdx?${new URLSearchParams({ url: bare, matchType: 'domain', output: 'json', fl: 'original,timestamp', collapse: 'urlkey', limit: String(ARCHIVE_ROWS) })}&filter=statuscode:200&filter=mimetype:text/html`);
      cut = l.length > ARCHIVE_ROWS;
      // Only the site's own address: an old subdomain is another site, and may be someone else's by now.
      for (const [url, ts] of l.slice(1)) { let h = ''; try { h = new URL(url).hostname.replace(/^www\./, ''); } catch { continue; } if (h === bare) add(url.replace(/:80(?=\/|$)/, ''), 'Internet Archive', { seen: ts }); }
    } catch (e) { archive = e instanceof Error ? e.message : String(e); }
    for (const g of held.gsc ?? []) if (!held.live.has(g.k)) add(g.k, 'Search Console', { clicks: g.c, impressions: g.i });
    for (const b of held.links) add(b.url, 'Backlinks', { sites: b.n });
    const all = [...old.values()].filter(o => !held.live.has(o.key)), worth = (o: Old): number => (o.sites ?? 0) * 50 + (ENDS.test(rawPath(o.url)) ? 0 : 1) * ((o.clicks ?? 0) * 5 + (o.impressions ?? 0) / 20);
    all.sort((x, y) => worth(y) - worth(x) || (y.clicks ?? 0) - (x.clicks ?? 0) || (y.impressions ?? 0) - (x.impressions ?? 0) || (y.seen ?? '').localeCompare(x.seen ?? ''));
    const ask = all.slice(0, CHECK), got: ProbeResult[] = [];
    for (let i = 0; i < ask.length; i += 25) { ctx.say(`Asking your site for each old page: ${Math.min(i + 25, ask.length)} of ${ask.length}`); got.push(...await probeUrls(ask.slice(i, i + 25).map(o => ({ url: o.url })), bare, { concurrency: 3, budgetMs: 60_000 })); }
    const liveUrls = [...held.live.values()], weights = tokenWeights(liveUrls);
    const rows = ask.map((o, i) => {
      const fate = fateOf(got[i]); let best: string | null = null, n = 0;
      if (fate === 'Gone' || fate === 'Fails' || fate === 'Sent to the home page') for (const u of liveUrls) { if (rawPath(u) === '/') continue; const s = slugSimilarity(o.url, u, weights); if (s > n) { n = s; best = u; } }
      return { o, fate, best: n >= 0.7 && !ENDS.test(rawPath(o.url)) ? best : null, to: got[i].finalUrl };
    });
    const lost = rows.filter(r => ['Gone', 'Fails', 'Sent to the home page'].includes(r.fate)), valued = lost.filter(r => worth(r.o) >= 5), unknown = rows.filter(r => r.fate === 'Not checked').length;
    // Ended jobs and events are listed, and are no loss.
    const over = lost.filter(r => r.fate !== 'Fails' && !r.o.sites && ENDS.test(rawPath(r.o.url))).length, real = lost.length - over, ends = over ? ` ${real ? 'Another ' : ''}${short(over)} ${over === 1 ? 'was a job, event or offer' : 'were jobs, events or offers'} that ended, which is as it should be.` : '';
    const what = (r: typeof rows[number]): string => r.fate === 'Fails' ? 'Fix the error: the page may still be there' : !r.o.sites && ENDS.test(rawPath(r.o.url)) ? 'Leave it: a job, event or offer that has ended is meant to go' : r.best ? 'Redirect it to the closest page, if that answers the same need' : worth(r.o) >= 5 ? 'Bring it back, or redirect it to a page that replaces it' : 'Leave it, unless you want the page back';
    const cells = (r: typeof rows[number]): Cell[] => [r.o.url, r.fate, r.o.sites, r.o.clicks, r.o.impressions, what(r), r.best, r.o.seen ? `https://web.archive.org/web/${r.o.seen}/${r.o.url}` : null, [...r.o.from].join(', ')];
    const home = lost.filter(r => r.fate === 'Sent to the home page').length;
    return {
      verdict: !lost.length ? `None of the ${short(ask.length)} old addresses checked is lost.` : !real ? `Nothing worth having back is lost.${ends}` : `${short(real)} old ${real === 1 ? 'page is' : 'pages are'} lost${valued.length ? valued.length === real ? `, with links or a record in Google. Start with ${rawPath(valued[0].o.url)}.` : `, and ${short(valued.length)} of them ${valued.length === 1 ? 'has' : 'have'} links or a record in Google. Start with ${rawPath(valued[0].o.url)}.` : '. None has links or a record in Google that we know of, so there is no hurry.'}${ends}`,
      facts: [{ label: 'Old addresses checked', value: ask.length, kind: 'num', note: all.length > ask.length ? `of ${short(all.length)}` : undefined }, { label: 'Lost', value: real, kind: 'num', note: over ? `and ${short(over)} ended jobs, events or offers` : undefined }, { label: 'With links or a record in Google', value: valued.length, kind: 'num' }, { label: 'Redirected properly', value: rows.filter(r => r.fate === 'Moved').length, kind: 'num' }],
      charts: [],
      tables: [
        { id: 'lost', label: 'Lost pages', facet: 'fate', about: 'Most valuable first.', rows: lost.map(cells), empty: 'None found.',
          columns: [{ key: 'url', label: 'Old address', kind: 'url' }, { key: 'fate', label: 'What happens now', kind: 'text' }, { key: 'sites', label: 'Sites linking to it', kind: 'num' }, { key: 'clicks', label: 'Clicks on record', kind: 'num' }, { key: 'impressions', label: 'Times shown on record', kind: 'num' }, { key: 'do', label: 'What to do', kind: 'text' }, { key: 'best', label: 'Closest page you have', kind: 'url' }, { key: 'archive', label: 'What it said', kind: 'url' }, { key: 'from', label: 'Known from', kind: 'text' }] },
        { id: 'fine', label: 'Checked and fine', rows: rows.filter(r => r.fate === 'Moved' || r.fate === 'Still there').map(r => [r.o.url, r.fate === 'Moved' ? 'Redirects' : 'Still there, and not in your crawl', r.fate === 'Moved' ? r.to : null]), columns: [{ key: 'url', label: 'Old address', kind: 'url' }, { key: 'fate', label: 'What happens now', kind: 'text' }, { key: 'to', label: 'Goes to', kind: 'url' }] },
      ],
      notes: notes(archive ? `The Internet Archive could not be read: ${archive} This list is from Search Console and stored backlinks only.` : 'Old addresses from the Internet Archive, Search Console and stored backlinks.', cut && `The archive holds more than ${short(ARCHIVE_ROWS)} addresses for this site. Only the first ${short(ARCHIVE_ROWS)}, in alphabetical order, were read.`,
        all.length > ask.length && `Checked the ${short(ask.length)} most valuable of ${short(all.length)} old addresses.`, unknown > 0 && `${short(unknown)} could not be checked: the site refused, was busy or did not answer.`,
        home > 0 && 'Google treats an old page sent to the home page much as it treats a missing one.',
        !held.links.length && 'No backlinks are stored for this site, so links to old pages are not measured.', !held.gsc && 'This site holds no Search Console data, so clicks are not measured.',
        'Addresses with a question mark, feeds, files and system pages are left out.', ask.some(o => ENDS.test(rawPath(o.url))) && 'Jobs, events and offers come last: they are meant to end. They count only when another site links to them.', 'The closest page is matched by the words in its address. Open both before you redirect.', 'A dash means not measured, never zero.'),
    };
  },
};
