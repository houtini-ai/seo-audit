/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// The package that runs the two small language models on this computer. It is 466 MB and most of the console never
// uses it, so it is not installed with it. It is loaded on first use, from beside the console (npm install in a
// checkout) or from a folder of our own, which outlives npx's: that is where the command below puts it.
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { ownPackage, trustedFolders } from './ownPackage.js';

const PACKAGE = '@huggingface/transformers', VERSION = '4.3.1';
export const modelDir = (): string => path.join(homedir(), '.seo-audit-console', 'model');
export const modelInstall = (): string => `npm install --prefix "${modelDir()}" ${PACKAGE}@${VERSION}`;
/** What to tell someone who asked for something only the model can do. The command comes last, and nothing may follow it: people copy to the end. */
export class ModelMissingError extends Error {
  constructor(why = 'This needs the add-on that reads text on your own computer, which is not installed.') {
    super(`${why} To add it (free, about 470 MB), run this in a terminal and try again: ${modelInstall()}`); this.name = 'ModelMissingError';
  }
}

/** Beside the console, then in the folder of our own. */
const places = (dir: string): [string | null, string | null] => [ownPackage(PACKAGE, import.meta.url), ownPackage(PACKAGE, path.join(dir, 'package.json'), [...trustedFolders(), dir])];
type Transformers = typeof import('@huggingface/transformers');
let loaded: Transformers | null = null;
/** `dir` is for tests. */
export async function transformers(dir = modelDir()): Promise<Transformers> {
  if (loaded) return loaded;
  const [beside, apart] = places(dir);
  let broken: unknown = null, found: Transformers | null = null;
  for (const get of [beside && ((): Promise<Transformers> => import(PACKAGE) as Promise<Transformers>), apart && (async (): Promise<Transformers> => createRequire(apart)(apart) as Transformers)]) {
    if (get) try { found = await get(); break; } catch (e) { broken = e; }
  }
  if (!found) {
    if (!broken) throw new ModelMissingError();
    console.error('[model] could not start:', broken);
    throw new ModelMissingError(`The add-on that reads text on your own computer is installed but would not start (${(broken instanceof Error ? broken.message : String(broken)).split('\n')[0].slice(0, 160)}).`);
  }
  found.env.cacheDir = path.join(homedir(), '.cache', 'seo-audit-console-models');
  found.env.allowLocalModels = false;
  return (loaded = found);
}
/** The model itself comes from the internet once. Says so when it can't be had, in place of "fetch failed". */
export const notFetched = (e: unknown): unknown => (/fetch failed|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|network/i.test(`${String(e)} ${String((e as { cause?: unknown })?.cause ?? '')}`)
  ? new Error('The small model that reads your pages could not be downloaded. It is fetched once, so check the internet connection and try again.') : e);
/** Is it there? Looks without loading it. */
export const modelInstalled = (dir = modelDir()): boolean => places(dir).some(Boolean);
