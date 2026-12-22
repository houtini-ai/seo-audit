/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import * as cheerio from 'cheerio';

/** What a site's home page says about it: the kind of site, and its public pages for getting in touch. */
export type SiteKind = 'Publication' | 'Shop' | 'Community' | 'Official' | 'Reference' | 'Organisation' | 'Unknown';
export interface SiteFacts { kind: SiteKind; name: string | null; contact: string | null; /** A page inviting articles, tips or adverts. */ pitch: string | null; feeds: string[] }

const OFFICIAL = /(^|\.)(gov|mil|edu|int)(\.[a-z]{2})?$|\.(gov|ac|nhs|gob|gouv|govt)\.[a-z]{2}$|(^|\.)(europa\.eu|gouv\.fr|canada\.ca)$/;
const REFERENCE = /(^|\.)(wikipedia|wikimedia|wiktionary|britannica|merriam-webster|dictionary|fandom)\.(org|com)$/;
export const COMMUNITY = /(^|\.)(reddit|quora|stackexchange|stackoverflow|superuser|serverfault|discord|steamcommunity|news\.ycombinator|mumsnet|resetera|avsforum)\.(com|net|org)$|^(forums?|community|discuss|boards?|talk)\./;
/** Sites that carry other people's work or sell anything: never "a site about this topic". */
export const PLATFORM = /(^|\.)(google|youtube|youtu|facebook|instagram|tiktok|twitter|x|linkedin|pinterest|threads|snapchat|twitch|amazon|ebay|etsy|walmart|aliexpress|temu|target|bestbuy|apple|spotify|medium|substack|github|vimeo|issuu|scribd|yelp|tripadvisor|trustpilot)\.(com|be|net|org|tv|co\.uk|de|fr|es|it|ca|com\.au|co\.jp|nl|se|pl|com\.br|com\.mx|in)$/;

/** From the name alone, before any page is read. */
export function kindByName(host: string): SiteKind | null {
  return OFFICIAL.test(host) ? 'Official' : REFERENCE.test(host) ? 'Reference' : COMMUNITY.test(host) ? 'Community' : null;
}

/** Addresses on a front page that look like single stories, in page order. */
export function storyLinks(html: string, url: string): string[] {
  const $ = cheerio.load(html), host = new URL(url).hostname.replace(/^www\./, ''), out = new Set<string>();
  $('a[href]').each((_, a) => {
    let u: URL; try { u = new URL($(a).attr('href')!, url); } catch { return; }
    const p = u.pathname, last = p.split('/').filter(Boolean).pop() ?? '';
    if (!/^https?:$/.test(u.protocol) || u.hostname.replace(/^www\./, '') !== host || /\/(tag|tags|category|categories|author|authors|topics?|page|products?|collections|shop|login|account|search|about|contact)\//i.test(`${p}/`) || /\.(jpe?g|png|webp|gif|pdf|xml)$/i.test(p)) return;
    if (last.split('-').length > 3 || /\/20\d\d\/\d/.test(p)) { u.hash = ''; u.search = ''; out.add(u.href); }
  });
  return [...out];
}

const NEWS_TYPE = /"@type"\s*:\s*(\[[^\]]*)?"(NewsMediaOrganization|Newspaper|Periodical|Blog|NewsArticle|BlogPosting)"/;
const SHOP_TYPE = /"@type"\s*:\s*(\[[^\]]*)?"(OnlineStore|Store|ComputerStore|ElectronicsStore|SportingGoodsStore|ClothingStore|HobbyShop|AutoPartsStore|Product)"/;
export function readSite(html: string, url: string): SiteFacts {
  const $ = cheerio.load(html), host = new URL(url).hostname.replace(/^www\./, '');
  const links: { href: string; text: string }[] = [];
  $('a[href]').each((_, a) => {
    try { const u = new URL($(a).attr('href')!, url); if (/^https?:$/.test(u.protocol)) links.push({ href: u.href.split('#')[0], text: $(a).text().replace(/\s+/g, ' ').trim().toLowerCase() }); } catch { /* not a link */ }
  });
  const own = links.filter(l => { const h = new URL(l.href).hostname.replace(/^www\./, ''); return h === host || h.endsWith(`.${host}`) || host.endsWith(`.${h}`); });
  const find = (text: RegExp, path: RegExp): string | null => (own.find(l => text.test(l.text)) ?? own.find(l => path.test(new URL(l.href).pathname)))?.href ?? null;
  const contact = find(/^(contact|contact us|get in touch|about and contact|contact & support)$/, /\/contact(-us)?\/?(\.\w+)?$/i);
  const pitch = find(/(write for (us|me)|contribut(e|or)|guest post|submit (a|an|your) (tip|article|story|news)|send (us )?(a )?(tip|news)|pitch us|^advertis|media kit|press room|editorial (policy|guidelines|team))/, /\/(write-for-us|contribute|guest-post|submit|tips|advertis\w*|media-kit|editorial[\w-]*)\/?(\.\w+)?$/i);
  const feeds = [...new Set($('link[type="application/rss+xml"],link[type="application/atom+xml"]').map((_, e) => { try { return new URL($(e).attr('href') ?? '', url).href; } catch { return ''; } }).get().filter(h => h && !/comments/i.test(h)))].slice(0, 5);
  const cart = own.some(l => /^(cart|basket|bag|checkout|my cart|view cart|shopping cart)\b/.test(l.text) || /\/(cart|basket|checkout)\/?$/i.test(new URL(l.href).pathname));
  const goods = own.filter(l => /\/(products?|collections|shop|category|store)\//i.test(new URL(l.href).pathname)).length;
  const stories = own.filter(l => { const p = new URL(l.href).pathname; return /\/20\d\d\/|\/(news|reviews?|features?|articles?|guides?|opinion|how-to|blog)\//i.test(p) || (p.split('-').length > 4 && !/\/(products?|collections)\//i.test(p)); }).length;
  const authors = own.some(l => /\/(authors?|staff|our-team|masthead)\b/i.test(new URL(l.href).pathname)), generator = $('meta[name="generator"]').attr('content') ?? '';
  const adverts = own.some(l => /^advertis|media kit|write for us/.test(l.text));
  let kind: SiteKind = kindByName(host) ?? 'Unknown';
  if (kind === 'Unknown') {
    if (/discourse|phpbb|vbulletin|xenforo|invision|flarum|mybb/i.test(generator) || /id="XF"|class="[^"]*\bphpbb\b/i.test(html)) kind = 'Community';
    else if ((cart && goods >= 5) || (cart && /cdn\.shopify\.com|woocommerce/i.test(html)) || (SHOP_TYPE.test(html) && cart)) kind = 'Shop';
    else if (goods < 5 && stories >= 8 && (NEWS_TYPE.test(html) || adverts || authors)) kind = 'Publication';
    else if (goods < 5 && NEWS_TYPE.test(html) && stories >= 4) kind = 'Publication';
    else if (/"@type"\s*:\s*"(Organization|Corporation|LocalBusiness|SoftwareApplication|ProfessionalService|NGO|EducationalOrganization)"/.test(html)) kind = 'Organisation';
  }
  const name = $('meta[property="og:site_name"]').attr('content')?.trim() || null;
  return { kind, name, contact, pitch, feeds };
}
