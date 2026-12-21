/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// EmptyState - the consistent "no data yet" message, with the command that fixes it.
import { esc } from './h.js';
import { icons } from './icons.js';

export const emptyState = (message: string, command?: string): string =>
  `<div class="empty-state">${icons.info}<span>${esc(message)}${command ? ` <code>${esc(command)}</code>` : ''}</span></div>`;
