/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Where a generated file comes from: the generator string that HTML reports carry in
 * <meta name="generator"> and PDF reports in their Creator field. One place, so every output
 * names the Software the same way.
 */

export const PRODUCT_NAME = 'SEO Audit Console';
export const PRODUCT_OWNER = 'Houtini Ltd';
export const PRODUCT_SOURCE = 'https://github.com/houtini-ai/seo-audit';

/** "SEO Audit Console 1.1.2 by Houtini Ltd (https://github.com/houtini-ai/seo-audit)"; the version is left out when unknown. */
export function generatorString(version?: string | null): string {
  return `${PRODUCT_NAME}${version ? ` ${version}` : ''} by ${PRODUCT_OWNER} (${PRODUCT_SOURCE})`;
}
