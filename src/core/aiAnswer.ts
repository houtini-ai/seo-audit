/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { hostIsOneOf } from './reconResearch.js';
import { referenceHost } from './serpHost.js';

/** An AI answer, read into its parts: each statement with the sources given for it. */
export interface AiSource { host: string | null; name: string | null; url: string | null; title: string; /** The latest year the source shows in its title, address or excerpt. */ year: number | null }
export interface AiStatement { heading: string; text: string; /** Indexes into `sources`. */ cites: number[] }
export interface AiAnswer { statements: AiStatement[]; sources: AiSource[] }

const thisYear = (): number => new Date().getUTCFullYear();
/** Years a reader would take as a date: not model numbers, not next year's. */
const yearIn = (s: string): number | null => { const y = [...s.matchAll(/(?<![\d$£€.,-])20[012]\d(?![\d%])/g)].map(m => Number(m[0])).filter(n => n <= thisYear()); return y.length ? Math.max(...y) : null; };
export function readSource(x: any): AiSource {
  const h = referenceHost(x), title = String(x?.title ?? '');
  return { host: h.host, name: h.shownAs, url: h.url, title, year: yearIn(`${title} ${h.url ?? ''} ${x?.text ?? x?.snippet ?? ''} ${x?.publication_date ?? ''}`) };
}
/** The assistant talking about itself or asking something back: not a statement about the subject. */
const CHAT = /^(if you|let me know|would you like|tell me|share your|want me|do you|to help|i can|what (is|are) your)\b|\?$/i;
/** A video's caption, set among the text. */
const VIDEO = /\bviews\s*·|·\s*\d+ (?:hour|day|week|month|year)s? ago\b|^YouTube ·/i;
const plain = (s: string): string => s
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/`?\s*\[Highlight (?:start|end)\]\s*`?/g, ' ')
  .replace(/\u2060.*$/gm, '') // Google's own source label ("GitHub +2") follows a word joiner
  .replace(/[*_`#>|]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Reads the answer's markdown. Sources are numbered links to the same addresses as the reference list. */
export function readAnswer(markdown: string, references: any[]): AiAnswer {
  const at = new Map<string, number>(), sources: AiSource[] = [];
  for (const r of references) if (r?.url && !at.has(r.url)) { at.set(r.url, sources.length); sources.push(readSource(r)); }
  const statements: AiStatement[] = [];
  let heading = '', code = false, chat = false, block = 0, table: string[] = [];
  const at_: number[] = []; // each statement's block, for the sources a list gives once
  const push = (raw: string): void => {
    const cites = [...new Set([...raw.matchAll(/\]\((https?:\/\/[^\s)]+)\)/g)].map(m => at.get(m[1])).filter((n): n is number => n != null))];
    const text = plain(raw.replace(/\[\[\d+\]\]\([^)]*\)/g, '').replace(/^\s*(?:[-*+]|\d+\.)\s+/, ''));
    if (text.length >= 40 && !CHAT.test(text) && !VIDEO.test(text)) { statements.push({ heading, text, cites }); at_.push(block); }
  };
  const endTable = (): void => { if (table.length > 2) push(table.join(' ')); table = []; };
  for (const line of markdown.split('\n')) {
    if (/^\s*```/.test(line)) { code = !code; continue; }
    if (code) continue;
    if (/^\s*\|/.test(line)) { if (!/^[\s|:-]+$/.test(line)) table.push(line); continue; }
    endTable();
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) { heading = plain(h[1]); block++; chat = false; continue; }
    if (!line.trim()) continue;
    // A paragraph starts a new block; the bullets under it belong together.
    const bullet = /^\s*(?:[-*+]|\d+\.)\s/.test(line);
    if (!bullet) { block++; chat = false; }
    if (!chat) push(line);
    if (/\b(?:if you|share|tell me)\b[^.]*:\s*$/i.test(line)) chat = true; // what follows is a list of things it wants to know
  }
  endTable();
  // Google shows a list's sources once, after its last point: they stand for the points before it too.
  for (let i = statements.length - 2; i >= 0; i--) if (!statements[i].cites.length && at_[i] === at_[i + 1]) statements[i].cites = statements[i + 1].cites;
  return { statements, sources };
}

/**
 * A figure that goes out of date or can simply be wrong: money, a version, a share, a dated fact, a
 * measured amount. Names and opinions are not. The kinds follow the October 2026 page audit, where
 * prices, codes and versions held most of the real mistakes.
 */
const FACT: [string, RegExp][] = [
  ['price', /(?:[$£€]\s?|\b(?:USD|GBP|EUR)\s?)\d[\d,.]*|\d\s?(?:[£€]|(?:USD|GBP|EUR)\b)/],
  ['version', /\b(?:[vV]|[vV]ersion )\d+(?:\.\d+)*\b|\b[A-Z][\w-]* \d+\.\d+(?:\.\d+)*\b(?!\s?(?:GB|TB|MB|GHz|MHz|W|kW|Nm|mm|cm|kg|tok|%))|\b\d+\.\d+\.\d+\b/],
  ['share', /\d(?:[\d,.]*)\s?(?:%|per ?cent\b)/],
  ['date', /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.? (?:\d{1,2},? )?20\d\d\b|\b(?:in|since|from|until|by|as of) 20\d\d\b/i],
  ['amount', /\b\d[\d,.]*\s?(?:GB|TB|MB|GHz|MHz|W|kW|Nm|mm|cm|kg|km|miles|hours?|days?|weeks?|months?|years?|tokens?|tok\/s|fps|Hz|users?|customers?|million|billion)\b/i],
];
export const factKinds = (s: string): string[] => FACT.filter(([, r]) => r.test(s)).map(([k]) => k);

const FORUMS = ['reddit.com', 'quora.com', 'stackexchange.com', 'stackoverflow.com', 'facebook.com', 'x.com', 'twitter.com', 'tiktok.com', 'instagram.com', 'linkedin.com', 'youtube.com', 'medium.com', 'news.ycombinator.com'];
/** Somebody's post rather than a page anyone answers for. */
export const isForum = (host: string | null): boolean => !!host && (hostIsOneOf(host, FORUMS) || /^(?:forums?|community|discuss)\./.test(host));

/** The money of each country, where its sign belongs to it alone. */
const MONEY: Record<number, { sign: RegExp; label: string }> = { 2826: { sign: /£|\bGBP\b/, label: 'pounds' }, 2840: { sign: /\$|\bUSD\b/, label: 'dollars' }, ...Object.fromEntries([2276, 2250, 2724, 2380, 2528, 2040, 2372, 2056, 2620, 2246].map(c => [c, { sign: /€|\bEUR\b/, label: 'euros' }])) };
/** Prices, and none in the searcher's own money. Null = no prices, or a country whose sign is shared. */
export function wrongMoney(a: AiAnswer, locationCode: number): { want: string; example: string } | null {
  const own = MONEY[locationCode], priced = a.statements.filter(s => /[$£€]\s?\d|\d\s?[$£€]/.test(s.text));
  if (!own || !priced.length || priced.some(s => own.sign.test(s.text))) return null;
  return { want: own.label, example: priced[0].text };
}
