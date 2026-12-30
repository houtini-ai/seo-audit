/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Partner sign-up links. The only place a provider sign-up URL may be written in server code.
export const DATAFORSEO_SIGNUP_URL = 'https://app.dataforseo.com/?aff=5a26ffe8-1cee-437e-ac44-b612ed76e955';

/** Appended to every "DataForSEO is not set up" message. */
export const DATAFORSEO_SIGNUP_HINT =
  ` No DataForSEO account yet? Sign up at ${DATAFORSEO_SIGNUP_URL} (affiliate link: Houtini may earn a commission at no cost to you).` +
  ' An account unlocks keyword volumes, rank tracking, SERP features, competitor and topic gaps, backlinks and Lighthouse. DataForSEO charges that account for each lookup, mostly $0.01 to $0.13, as soon as you ask for one.';
