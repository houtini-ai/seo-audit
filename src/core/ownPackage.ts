/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// Two add-ons are optional, so asking for one often finds nothing beside the console. Node then looks in every folder
// above it, up to the root of the disk, where on a shared computer another person may be able to put a package of
// that name. What is found there is not ours to run.
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const INSTALL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Where an add-on may be: the packages the console was installed with, and the user's own home folder. */
export function trustedFolders(install = INSTALL, home = homedir()): string[] {
  const out = [home, path.join(install, 'node_modules')];
  for (let d = install; path.dirname(d) !== d; d = path.dirname(d)) if (path.basename(d) === 'node_modules') out.push(d);
  return out;
}
/** The file Node would load for a package asked for from `from`, or null when there is none or it is somewhere else. */
export function ownPackage(name: string, from: string, folders = trustedFolders()): string | null {
  let at: string; try { at = realpathSync(createRequire(from).resolve(name)); } catch { return null; }
  return folders.some(f => { try { const r = path.relative(realpathSync(f), at); return !r.startsWith('..') && !path.isAbsolute(r); } catch { return false; } }) ? at : null;
}
