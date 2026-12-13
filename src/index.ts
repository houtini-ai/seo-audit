#!/usr/bin/env node
// Copyright (c) 2024-2026 Houtini Ltd — Houtini Single User Licence (see LICENSE)
// seo-audit-console — MCP server entry point.
// First import: maps Claude plugin options (CLAUDE_PLUGIN_OPTION_*) onto the usual env names
// before any module reads process.env.
import './core/pluginOptions.js';
import { createServer } from './server.js';

const { run } = createServer();
run().catch((err: unknown) => {
  console.error('[seo-audit-console] fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
