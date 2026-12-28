/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import * as cheerio from '../vendor/cheerio.js';
import { loadHtml } from './safeHtml.js';
import { kindByName } from './siteKind.js';

/** One article on someone else's site: when, by whom, and what it links to in its own words. */
export interface Citation { url: string; host: string; anchor: string; sentence: string; sponsored: boolean }
export interface Article { url: string; title: string; date: string | null; author: string | null; links: Citation[]; /** Its body could be told from the rest of the page. */ body: boolean }
export type CitedKind = 'Official data' | 'Study' | 'Survey' | 'Statistics page' | 'Tool' | 'News report' | 'Expert or person' | 'Reference' | 'Forum or discussion' | 'Software or instructions' | 'Company or other site';

const SECOND = /^(co|com|org|net|ac|gov|edu|gob|gouv|govt|nhs|or|ne|go)$/;
/** Hosts where each name in front is somebody else's site. */
const SHARED = /^(substack|wordpress|blogspot|tumblr|github|gitlab|netlify|vercel|pages|wixsite|weebly|ghost|medium|typepad|livejournal|beehiiv)\.(com|io|app|dev|org)$/;
/** example.co.uk from news.example.co.uk. Good enough to tell a site's own pages from others'. */
export function baseDomain(host: string): string {
  const p = host.toLowerCase().replace(/\.$/, '').split('.');
  return p.slice(p.length > 2 && (SHARED.test(p.slice(-2).join('.')) || (p[p.length - 1].length === 2 && SECOND.test(p[p.length - 2]))) ? -3 : -2).join('.');
}
export const SOCIAL = /(^|\.)(facebook|instagram|tiktok|twitter|x|t|linkedin|pinterest|threads|snapchat|whatsapp|wa|telegram|t|bsky|flipboard|youtube|youtu|discord|twitch|spotify|podcasts\.apple|itunes\.apple|overcast|patreon)\.(com|net|me|co|be|gg|app|tv|fm)$/;
export const SHOP_LINK = /(^|\.)(amazon|ebay|etsy|walmart|bestbuy|target|newegg|aliexpress|temu)\.[a-z.]+$|(^|\.)(amzn\.to|a\.co|shareasale\.com|awin1\.com|redirectingat\.com|skimresources\.com|linksynergy\.com|anrdoezrs\.net|jdoqocy\.com|dpbolvw\.net|tkqlhce\.com|kqzyfj\.com|pxf\.io|sjv\.io|prf\.hn|avantlink\.com|viglink\.com|howl\.me|shop-links\.co|narrativ\.com|geni\.us|rstyle\.me|bit\.ly)$/;
const AFFILIATE = /[?&](tag|aff|affid|aff_id|affiliate|afftrack|irclickid|awc|ascsubtag|partner_id|subid)=/i;
export const isShopLink = (u: URL, sponsored: boolean): boolean => sponsored || SHOP_LINK.test(u.hostname) || AFFILIATE.test(u.search);

const tidy = (s: string): string => s.replace(/\s+/g, ' ').trim();
/** The sentence around a link, in the page's own words. */
export function sentenceWith(block: string, anchor: string): string {
  const t = tidy(block), a = tidy(anchor), s = t.split(/(?<=[.!?]["”’)]?)\s+(?=["“‘(]?[A-Z0-9])/);
  return (s.find(x => a && x.includes(a)) ?? t).slice(0, 320);
}
const OFF = 'nav,header,footer,aside,script,style,noscript,form,button,figcaption,[role=navigation],[class*="related" i],[class*="recirc" i],[class*="newsletter" i],[class*="share" i],[class*="social" i],[class*="author-bio" i],[class*="byline" i],[class*="breadcrumb" i],[class*="sidebar" i],[class*="comment" i],[id*="comment" i],[class*="promo" i],[class*="tags" i]';

function ldNodes($: cheerio.CheerioAPI): any[] {
  const out: any[] = [], walk = (x: any, d = 0): void => { if (!x || typeof x !== 'object' || d > 6) return; if (Array.isArray(x)) { x.forEach(y => walk(y, d + 1)); return; } out.push(x); if (x['@graph']) walk(x['@graph'], d + 1); };
  $('script[type="application/ld+json"]').each((_, e) => { try { walk(JSON.parse($(e).text())); } catch { /* not JSON */ } });
  return out;
}
const personName = (a: any): string | null => { const x = Array.isArray(a) ? a[0] : a, n = typeof x === 'string' ? x : x?.name; return typeof n === 'string' && n.trim() ? tidy(n) : null; };
const isoDay = (v: unknown): string | null => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) && t < Date.now() + 86400000 * 2 && t > Date.UTC(1995, 0) ? new Date(t).toISOString().slice(0, 10) : null; };
/** A person's name as printed. "Staff", "Admin" and the publication itself are not people. */
export const writerName = (s: string | null, site: string | null = null): string | null => {
  const n = tidy(String(s ?? '').replace(/^by\s+/i, '').split(/,| \| | and | & /)[0]);
  if (!/^\p{Lu}[\p{L}'’.-]*(\s+[\p{L}'’.-]+){1,3}$/u.test(n) || /\b(staff|team|admin|editors?|editorial|desk|news|press|partner|sponsored|contributors?|guest|agency|reuters|magazine|media|inc|ltd)\b/i.test(n) || (site && n.toLowerCase() === site.toLowerCase())) return null;
  return n;
};

export function readArticle(html: string, url: string): Article {
  const $ = loadHtml(html), ld = ldNodes($).filter(n => /Article|BlogPosting|Report|Review/.test(JSON.stringify(n['@type'] ?? '')));
  const meta = (n: string): string | null => $(`meta[property="${n}"],meta[name="${n}"]`).first().attr('content')?.trim() || null;
  const date = ld.map(n => isoDay(n.datePublished)).find(Boolean) ?? isoDay(meta('article:published_time')) ?? isoDay(meta('date')) ?? isoDay($('article time[datetime], time[datetime]').first().attr('datetime'));
  const shown = $('[rel=author],[itemprop=author],a[href*="/author/"]').first().text();
  const author = [...ld.map(n => personName(n.author)), meta('author'), shown].map(a => writerName(a, meta('og:site_name'))).find(Boolean) ?? null;
  const title = tidy(meta('og:title') ?? ($('h1').first().text() || $('title').text()));
  $(OFF).filter((_, e) => !$(e).find('article,main').length && !$(e).is('html,body,main,article')).remove();
  // The part with the most writing in it: a theme's "article" may be a teaser card.
  let best: cheerio.Cheerio<any> | null = null, most = 0;
  $('[itemprop=articleBody],article,main,[class*="article-body" i],[class*="entry-content" i],[class*="post-content" i]').each((_, e) => {
    const n = $(e).find('p').text().length;
    if (n > most * 1.1 || (n > 0 && n >= most * 0.9 && best && $.contains(best[0], e))) { best = $(e); most = Math.max(most, n); }
  });
  const body = best as cheerio.Cheerio<any> | null, links: Citation[] = [];
  if (body && most > 400) body.find('a[href]').each((_, a) => {
    let u: URL; try { u = new URL($(a).attr('href')!, url); } catch { return; }
    if (!/^https?:$/.test(u.protocol)) return;
    u.hash = '';
    const block = $(a).closest('p,li,blockquote,td,h2,h3,dd'), anchor = tidy($(a).text());
    if (!block.length || !anchor) return; // a picture or a card, not a sentence
    links.push({ url: u.href, host: u.hostname.replace(/^www\./, ''), anchor: anchor.slice(0, 160), sentence: sentenceWith(block.text(), anchor), sponsored: /sponsored/.test($(a).attr('rel') ?? '') });
  });
  return { url, title, date, author, links, body: !!body && most > 400 };
}

const STATS_ORG = /(^|\.)(ons\.gov\.uk|bls\.gov|census\.gov|worldbank\.org|oecd\.org|who\.int|un\.org|imf\.org|europa\.eu|destatis\.de|insee\.fr|abs\.gov\.au|statcan\.gc\.ca)$/;
const JOURNAL = /(^|\.)(doi\.org|arxiv\.org|nature\.com|science\.org|sciencedirect\.com|springer\.com|wiley\.com|tandfonline\.com|plos\.org|cell\.com|jamanetwork\.com|nejm\.org|bmj\.com|thelancet\.com|ssrn\.com|researchgate\.net|frontiersin\.org|mdpi\.com|acm\.org|ieee\.org|biorxiv\.org|medrxiv\.org|semanticscholar\.org|jstor\.org|oup\.com|sagepub\.com|pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov)$/;
/** What a cited page is, from its address and the sentence that cites it. The first rule that fits. */
export function citedKind(c: Pick<Citation, 'url' | 'host' | 'sentence' | 'anchor'>, publications: ReadonlySet<string> = new Set()): CitedKind {
  const path = (() => { try { return decodeURIComponent(new URL(c.url).pathname).toLowerCase(); } catch { return ''; } })(), s = `${c.sentence}`.toLowerCase();
  if (JOURNAL.test(c.host)) return 'Study';
  if (/\b(calculator|estimator|checker|simulator|generator)\b/.test(path)) return 'Tool';
  if (/\b(survey(ed)?|poll(ed)?|respondents)\b/.test(path) || /\b(survey(ed)? (of|by|from|found|conducted)|surveyed|poll(ed)? (of|by|found)|respondents)\b/.test(s)) return 'Survey';
  if (/\b(statistics|stats)\b/.test(path)) return kindByName(c.host) === 'Official' ? 'Official data' : 'Statistics page';
  if (STATS_ORG.test(c.host) || kindByName(c.host) === 'Official') return /\.(edu|ac\.[a-z]{2})$/.test(c.host) ? 'Study' : 'Official data';
  if (/\b(study|research|whitepaper|white-paper|report)\b/.test(path) || /\b(study|researchers|research) (by|from|found|finds|published|shows|suggests|at)\b/.test(s)) return 'Study';
  if (kindByName(c.host) === 'Reference') return 'Reference';
  if (publications.has(baseDomain(c.host)) || /\/20\d\d\/(0?[1-9]|1[0-2])\//.test(path) || /\/(news|story|article)s?\//.test(path) || /(^|\.)(reuters|apnews|bbc|cnn|nytimes|theguardian|washingtonpost|wsj|bloomberg|forbes|theverge|techcrunch|ft|cnbc|npr)\.(com|co\.uk|org)$/.test(c.host)) return 'News report';
  if (/\b(professor|analyst|founder|author|chief executive|ceo|dr\.?) \p{L}+/u.test(s) && /\b(said|says|told|explains?|wrote|writes)\b/.test(s)) return 'Expert or person';
  if (kindByName(c.host) === 'Community' || /\/(forums?|threads?|comments)\//.test(path)) return 'Forum or discussion';
  if (/^(docs?|developers?|support|help|learn|api|apps|play|packages?)\.|(^|\.)(github|gitlab|npmjs|pypi|readthedocs|huggingface)\.(com|org|io|co)$/.test(c.host) || /\/(docs|documentation|support|help)\//.test(path)) return 'Software or instructions';
  return 'Company or other site';
}

/** A share button, a "follow us" or a "get our app" link: it carries the publication's own name in its address. */
export function promotes(url: string, publication: string): boolean {
  const u = new URL(url), base = baseDomain(publication), name = base.split('.')[0], rest = `${u.pathname}${u.search}`.toLowerCase(), own = (() => { try { return decodeURIComponent(rest); } catch { return rest; } })();
  return own.includes(base) || (name.length >= 6 && own.replace(/[^a-z0-9]/g, '').includes(name.replace(/[^a-z0-9]/g, '')) && /(^|\.)(google|apple|facebook|flipboard|reddit|apple\.news|whatsapp|telegram|t)\.(com|news|me)$/.test(u.hostname)) || /^(news|google)\.google\.com$|^(www\.)?google\.com$/.test(u.hostname) && /\/(publications|preferences)\//.test(u.pathname);
}
