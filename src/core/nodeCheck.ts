/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/**
 * Says so when Node.js is too old, before anything else loads. Imported first by every program here. Without it the
 * network library stops on "Cannot read properties of undefined", which tells a newcomer nothing.
 * It looks for the part that library needs, so it only turns away a Node that really can't run this.
 */
import { writeSync } from 'node:fs';
import * as zlib from 'node:zlib';

/** What package.json asks for: kept the same by tests/unit/node-version.test.ts. */
export const NODE_MINIMUM = '22.19';
export const tooOld = (version: string): string =>
  `SEO Audit Console needs a newer Node.js. This computer has ${version}. It needs version 24, or ${NODE_MINIMUM} or later in the 22 series.\n`
  + 'Download the version marked LTS from https://nodejs.org, install it, then restart Claude.\n';

if (typeof (zlib as { createZstdDecompress?: unknown }).createZstdDecompress !== 'function') { writeSync(2, tooOld(process.version)); process.exit(1); }
