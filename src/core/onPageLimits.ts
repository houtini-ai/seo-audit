/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Title and meta-description length limits: ONE place, read by the audit checks (title-too-long,
// meta-description-length) and the dashboard's Crawl overview bars, so the two never count
// different pages (they did: Crawl health counted meta descriptions over 155 characters, the audit
// over 160). Character counts are a proxy for Google's pixel-width truncation, not a rule Google
// publishes; the UI says which limit it applies.
/** "Over 100 KB", wherever images are counted. */
export const HEAVY_IMAGE_BYTES = 100 * 1024;
export const TITLE_MAX_CHARS = 60;
export const TITLE_MIN_CHARS = 30;
export const META_DESC_MAX_CHARS = 160;
export const META_DESC_MIN_CHARS = 70;
