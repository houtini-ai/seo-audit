/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

export interface GscProperty {
  siteUrl: string;
  permissionLevel?: string;
}

export interface GscApiRow {
  keys?: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface FetchOptions {
  startDate: string;
  endDate: string;
  dimensions?: string[];
  rowLimit?: number;
  dataState?: string;
  searchType?: string;
  /** Allow a sync of another search type to delete the stored history of the current one. */
  replaceHistory?: boolean;
  /** 'generativeAi' = only results from Google's AI features (no query dimension, no position). */
  scope?: 'generativeAi';
  /** Only rows whose dimension equals the value. */
  filters?: { dimension: string; expression: string }[];
  fullResync?: boolean; // ignore the incremental resume point and re-pull the whole window
}

export type JobState = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
