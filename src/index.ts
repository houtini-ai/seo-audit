#!/usr/bin/env node
/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// seo-audit-console — MCP server entry point.
import './core/nodeCheck.js'; // first: an old Node can't load the rest
// Next: maps Claude plugin options (CLAUDE_PLUGIN_OPTION_*) onto the usual env names
// before any module reads process.env.
import './core/pluginOptions.js';
import { createServer } from './server.js';

try { await createServer().run(); } catch (err) {
  console.error('[seo-audit-console] could not start:', err instanceof Error ? err.message : err);
  process.exit(1);
}
