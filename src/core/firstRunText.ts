/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Used by the server and by the page, so nothing here may open a file.
import { promptTarget } from './prompts.js';

/** What a page says about a site with nothing stored. Starts the same way always: the dashboard looks for it. */
export const NO_DATA = 'No data for ';
export const noDataYet = (siteUrl: string): string => `${NO_DATA}${promptTarget(siteUrl)} yet. Run its first audit: it is free. In Claude, ask "Audit my site, ${promptTarget(siteUrl)}".`;
