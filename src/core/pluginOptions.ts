/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Claude plugin options → the env names the server already reads.
 *
 * Anthropic's plugin directory only lets a plugin hand values to an MCP server under the name
 * `CLAUDE_PLUGIN_OPTION_<KEY>` (its `userConfig` key, upper-cased), e.g.
 * `"CLAUDE_PLUGIN_OPTION_DATAFORSEO_USERNAME": "${user_config.dataforseo_username}"`.
 * This runs once at start-up, before anything reads process.env, and copies each plugin option
 * onto the name the rest of the code (and google-auth-library) uses. A real value already set
 * under the usual name wins; a blank, placeholder or unsubstituted one is replaced.
 */
import { placeholderReason } from './secrets.js';

/** userConfig key (upper-cased) → the env name the server reads. */
export const PLUGIN_OPTION_ENV = {
  GOOGLE_CREDENTIALS_FILE: 'GOOGLE_APPLICATION_CREDENTIALS',
  DATAFORSEO_USERNAME: 'DATAFORSEO_USERNAME',
  DATAFORSEO_PASSWORD: 'DATAFORSEO_PASSWORD',
  MAJESTIC_API_KEY: 'MAJESTIC_API_KEY',
  CRUX_API_KEY: 'CRUX_API_KEY',
  GEMINI_API_KEY: 'GEMINI_API_KEY',
  MERCHANT_CREDENTIALS_FILE: 'MERCHANT_CREDENTIALS_FILE',
} as const;

/** Copies usable CLAUDE_PLUGIN_OPTION_* values onto their env names. Returns the names it set. */
export function applyPluginOptions(env: NodeJS.ProcessEnv = process.env): string[] {
  const set: string[] = [];
  for (const [key, target] of Object.entries(PLUGIN_OPTION_ENV)) {
    const opt = env[`CLAUDE_PLUGIN_OPTION_${key}`];
    if (placeholderReason(opt) !== null) continue;          // option missing, blank or a template
    if (placeholderReason(env[target]) === null) continue;  // a real value is already set: keep it
    env[target] = opt!.trim();
    set.push(target);
  }
  return set;
}

applyPluginOptions();
