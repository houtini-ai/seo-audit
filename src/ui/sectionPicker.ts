/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Which part of the site a list is narrowed to. One choice for Crawl and Issues, kept while the tab is open.
import { esc } from './lib/index.js';

const key = (siteUrl: string): string => `sac-section:${siteUrl}`;
export const rememberedSection = (siteUrl: string): string => { try { return sessionStorage.getItem(key(siteUrl)) ?? ''; } catch { return ''; } };
export const rememberSection = (siteUrl: string, name: string): void => { try { if (name) sessionStorage.setItem(key(siteUrl), name); else sessionStorage.removeItem(key(siteUrl)); } catch { /* the choice lasts for this page only */ } };
export function sectionPicker(names: string[] | undefined, siteUrl: string, chosen = rememberedSection(siteUrl)): string {
  if (!names?.length) return '';
  return `<label class="sec-pick">Section <select class="field-in"><option value="">Whole site</option>${names.map(n => `<option${n === chosen ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
}
