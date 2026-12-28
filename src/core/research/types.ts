/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/** What a Research view gives back: shared by the server, the page and the CSV. */
export type Cell = string | number | null;
export type ColumnKind = 'keyword' | 'text' | 'num' | 'money' | 'pct' | 'change' | 'position' | 'url' | 'domain';
export interface Column { key: string; label: string; kind: ColumnKind; /** For an estimate: how it was worked out, shown beside its heading. */ explain?: string }
export interface ResultTable {
  id: string; label: string; about?: string; columns: Column[]; rows: Cell[][];
  /** Its sentences are the point: they wrap in full instead of being cut at the cell's edge. */
  read?: true;
  /** The rows' keywords can be saved to a list. */
  keywords?: true;
  /** The rows' sites can be compared or saved as competitors. */
  domains?: true;
  /** The rows can be saved to an outreach list, as this kind of contact. */
  contacts?: ContactKind;
  /** A column whose values split the table, offered as a filter. */
  facet?: string;
  /** Clicking a row's first cell shows another table filtered to it. */
  opens?: { table: string; column: string };
  /** What an empty table means. */
  empty?: string;
}
/** A site the console refreshes by itself. `day`: 0 to 6 from Sunday, or the day of the month. */
export type Every = 'week' | 'month';
export interface Schedule { siteUrl: string; every: Every; day: number; host: string | null; nextAt: string; lastAt: string | null; lastResult: string | null; running: boolean }
export type ContactKind = 'site' | 'show' | 'channel' | 'group' | 'writer' | 'page';
/** A source found for a topic, kept with the result so topics can be compared. */
export interface AudienceSource { kind: 'Site' | 'Podcast' | 'Channel' | 'Community'; name: string; searches: number; of: number }
export interface Fact { label: string; value: Cell; kind: ColumnKind; note?: string }
/** A site drawn as groups of pages, each with what to do with it. */
export interface Outline { label: string; nodes: { label: string; count: number; children: { label: string; url: string | null; mark: string | null }[] }[] }
/** `mark`: something happened then. `lo` and `hi`: a forecast, and the range around it. */
export interface ChartPoint { x: string; y: number | null; mark?: string; lo?: number; hi?: number }
export interface Payload {
  verdict?: string | null;
  facts: Fact[];
  charts: { label: string; /** One point a day; otherwise a week or a month. */ daily?: true; /** y null: that week or month has no figure. It keeps its place on the axis. */ points: ChartPoint[] }[];
  tables: ResultTable[];
  /** "People also ask", each question under the one that opened it. */
  tree?: { question: string; after: string | null }[];
  /** Drawn side by side: the site now, and as proposed. */
  outline?: Outline[];
  sources?: AudienceSource[];
  /** Google needs this project registered before it answers: the page asks for the contact address. */
  register?: { account: string };
  /** Job pages Google can be told about: the page offers to send them, some at a time. */
  /** Changed pages that Bing can be told about. The key goes on the site as a file. */
  indexNow?: { key: string; pages: number; most: number };
  notify?: { waiting: number; left: number; press: number };
  /** The user's own notes, which the page can add to and remove. */
  chartNotes?: { id: number; date: string; text: string }[];
  /** The site's sections: `text` is the user's own, `from` what is used now. The page can change them. */
  sections?: { text: string; from: string };
  /** Text to paste somewhere, whole and in order. */
  copy?: { label: string; about: string; text: string };
  notes: string[];
}
/** Calls that can spend money, fetch something large, or tell someone outside something: refused unless the browser proves the request came from this dashboard's own page. */
export const PAID_CALLS: ReadonlySet<string> = new Set(['research_run', 'alert_save', 'alert_test', 'schedule_save', 'schedule_test', 'merchant_register', 'jobs_notify', 'indexnow_send', 'key_check', 'model_test']);
/** Why a page was given a group of keywords. */
export const BASIS_LABEL: Record<string, string> = { ranking: 'Google shows it for these searches', closest: 'Its title or heading matches', new: 'No page fits yet', yours: 'Your choice' };
export const DASH_NOTE = 'A dash means not measured, never zero.';
export const AUTHORITY_NOTE = "Site rank is DataForSEO's 0-100 measure of a site's backlinks. It is not a Google score.";

/** The language DataForSEO is asked in, by country. English where a country isn't listed. */
const LANGUAGE: Record<number, string> = { 2276: 'de', 2040: 'de', 2756: 'de', 2250: 'fr', 2724: 'es', 2484: 'es', 2380: 'it', 2528: 'nl', 2056: 'nl', 2752: 'sv', 2578: 'nb', 2208: 'da', 2246: 'fi', 2616: 'pl', 2620: 'pt', 2076: 'pt', 2392: 'ja' };
export const languageFor = (locationCode: number): string => LANGUAGE[locationCode] ?? 'en';
