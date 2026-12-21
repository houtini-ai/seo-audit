/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * The share of a page's clicks a page-experience finding (one asset or element of the page) can
 * plausibly move. Lives in its own module so the check files and engine.ts can both import it without
 * a cycle; the reasoning is in engine.ts (stakeShareOf) and manual/checks.md ("How priority works").
 */
export const PAGE_EXPERIENCE_STAKE_SHARE = 0.1;
