/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { KEYS } from './keys.js';

/**
 * Which files on this computer hold the console's settings, so the Settings page can say where a key goes.
 * Read only. Out of each file come the entry's name and which of our own setting names it has: never a value,
 * and a name we don't know is only counted, in case someone pasted a key where the name belongs.
 */
export interface ConfigEntry { name: string; project: string | null; settings: string[]; others: number }
export interface ConfigFile { app: 'Claude Code' | 'Claude Code, one project' | 'Claude Desktop'; file: string; exists: boolean; unreadable: boolean; entries: ConfigEntry[] }

const OURS = new Set([...KEYS.flatMap(k => k.settings), 'SAC_DATA_DIR', 'DATAFORSEO_CACHE_DAYS', 'MAJESTIC_CACHE_DAYS', 'SAC_JOB_RUNNER']);
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : {});

function entriesIn(servers: unknown, project: string | null): ConfigEntry[] {
  return Object.entries(obj(servers)).filter(([name, e]) => /seo-?audit/i.test(name) || [obj(e).command, ...(Array.isArray(obj(e).args) ? obj(e).args : [])].some(a => typeof a === 'string' && /seo-audit/i.test(a)))
    .map(([name, e]) => { const names = Object.keys(obj(obj(e).env)); return { name: name.slice(0, 60), project, settings: names.filter(n => OURS.has(n)), others: names.filter(n => !OURS.has(n)).length }; });
}
const read = (file: string): Record<string, any> | null => { try { return obj(JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))); } catch { return null; } };

export interface Where { home?: string; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; container?: boolean; cwd?: string }
export function configFiles(o: Where = {}): { container: boolean; files: ConfigFile[] } {
  const home = o.home ?? homedir(), env = o.env ?? process.env, platform = o.platform ?? process.platform;
  if (o.container ?? existsSync('/.dockerenv')) return { container: true, files: [] };
  const files: ConfigFile[] = [];
  const add = (app: ConfigFile['app'], file: string, only: boolean): Record<string, any> | null => {
    if (files.some(f => f.file === file)) return null;
    const exists = existsSync(file), d = exists ? read(file) : null;
    const entries = [...entriesIn(d?.mcpServers, null), ...Object.entries(obj(d?.projects)).flatMap(([p, v]) => entriesIn(obj(v).mcpServers, p))];
    if (!only || entries.length) files.push({ app, file, exists, unreadable: exists && !d, entries });
    return d;
  };
  const user = add('Claude Code', path.join(env.CLAUDE_CONFIG_DIR?.trim() || home, '.claude.json'), false);
  // A project keeps its own in .mcp.json: the ones Claude Code has been opened in.
  for (const p of [o.cwd ?? process.cwd(), ...Object.keys(obj(user?.projects)).slice(0, 500)]) add('Claude Code, one project', path.resolve(p, '.mcp.json'), true);
  if (platform === 'win32') {
    add('Claude Desktop', path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json'), false);
    // The Microsoft Store copy of Claude keeps its files apart.
    const packages = path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Packages');
    let names: string[] = []; try { names = readdirSync(packages).filter(n => /^Claude_/i.test(n)); } catch { /* none */ }
    for (const n of names) { const f = path.join(packages, n, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json'); if (existsSync(f)) add('Claude Desktop', f, false); }
  } else if (platform === 'darwin') add('Claude Desktop', path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'), false);
  return { container: false, files };
}
