/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Shared SQL fragments. There is exactly ONE definition of "is this page HTML" in SQL —
 * keep it aligned with the runtime helper `isHtmlContentType` in Crawler.ts.
 */
export const HTML_CT = `(LOWER(content_type) LIKE 'text/html%' OR LOWER(content_type) LIKE 'application/xhtml+xml%')`;

/**
 * Not page 2, 3... of an archive (/page/2, ?page=3, ?paged=2). Those rightly share a title and description with
 * page 1 and stay out of sitemaps, so nothing that counts duplicate or missing ones counts them. The parameter's
 * name is held to the ? or & before it: a bare '%page=%' also matches per_page= and homepage=.
 */
export const notPagination = (col = 'url_key'): string =>
  `${col} NOT GLOB '*/page/[0-9]*' AND ${col} NOT GLOB '*[?&]page=[0-9]*' AND ${col} NOT GLOB '*[?&]paged=[0-9]*'`;
