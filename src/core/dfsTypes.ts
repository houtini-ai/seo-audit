/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { DfsResponse } from './DataForSeoClient.js';

/**
 * The parts of DataForSEO's replies this project reads, by endpoint. Every field is optional or
 * null: the vendor leaves out what it does not know, and a type that promised a number would turn
 * "not measured" into a crash or a zero. Read replies through firstResult / itemsOf only.
 */
type N = number | null;
type S = string | null;

export interface DfsMonthly { year: number; month: number; search_volume: N }
export interface DfsKeywordInfo { search_volume?: N; cpc?: N; competition?: N; competition_level?: S; monthly_searches?: DfsMonthly[] | null; last_updated_time?: S }
/** Labs keyword_overview, keyword_suggestions, keyword_ideas items; also `keyword_data` elsewhere. */
export interface DfsKeyword {
  keyword?: S;
  keyword_info?: DfsKeywordInfo | null;
  keyword_properties?: { keyword_difficulty?: N; core_keyword?: S } | null;
  search_intent_info?: { main_intent?: S; foreign_intent?: string[] | null } | null;
  serp_info?: { serp_item_types?: string[] | null; se_results_count?: string | number | null; last_updated_time?: S } | null;
  avg_backlinks_info?: { referring_main_domains?: N; main_domain_rank?: N } | null;
}
export interface DfsRankedElement { type?: S; rank_group?: N; rank_absolute?: N; url?: S; relative_url?: S; title?: S; domain?: S; etv?: N }
/** Labs ranked_keywords items. */
export interface DfsRankedKeyword { keyword_data?: DfsKeyword | null; ranked_serp_element?: { serp_item?: DfsRankedElement | null } | null }
/** Labs domain_intersection items: element 2 is null when intersections is false. */
export interface DfsDomainIntersection { keyword_data?: DfsKeyword | null; first_domain_serp_element?: DfsRankedElement | null; second_domain_serp_element?: DfsRankedElement | null }
export interface DfsMetrics { organic?: { count?: N; etv?: N; pos_1?: N; pos_2_3?: N; pos_4_10?: N } | null }
/** Labs competitors_domain items. */
export interface DfsCompetitor { domain?: S; intersections?: N; avg_position?: N; metrics?: DfsMetrics | null; full_domain_metrics?: DfsMetrics | null }
/** Labs relevant_pages items. */
export interface DfsRelevantPage { page_address?: S; relative_url?: S; metrics?: DfsMetrics | null }
export interface DfsSearchIntent { keyword?: S; keyword_intent?: { label?: S; probability?: N } | null; secondary_keyword_intents?: { label: string; probability: number }[] | null }
/** Keywords Data search_volume: one result per keyword, with no items list. */
export interface DfsSearchVolume extends DfsKeywordInfo { keyword?: S }

export interface DfsList<T> { items?: T[] | null; items_count?: N; total_count?: N; location_code?: N }

/** The first result of the first task, or null when the vendor returned none. */
export function firstResult<R>(resp: Pick<DfsResponse, 'tasks'>): R | null {
  return (resp.tasks?.[0]?.result?.[0] ?? null) as R | null;
}
/** The items of the first result. An empty list when there are none. */
export function itemsOf<T>(resp: Pick<DfsResponse, 'tasks'>): T[] {
  const items = firstResult<DfsList<T>>(resp)?.items;
  return Array.isArray(items) ? items.filter(x => x != null) : [];
}
/** Endpoints that answer with one result per input (search_volume). */
export function resultsOf<T>(resp: Pick<DfsResponse, 'tasks'>): T[] {
  const r = resp.tasks?.[0]?.result;
  return Array.isArray(r) ? r as T[] : [];
}
