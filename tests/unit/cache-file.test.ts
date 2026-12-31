/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { dataDirFault, openCache, takeNotices } from '../../src/core/cacheFile.js';
import { DataForSeoClient } from '../../src/core/DataForSeoClient.js';
import { MajesticClient } from '../../src/core/MajesticClient.js';
import { SourceClient } from '../../src/core/sources/SourceClient.js';
import { tmpDir } from './tmp.js';

const RUINED = 'cut off part way '.repeat(400);
beforeEach(() => { takeNotices(); });
describe('a file of stored answers that is damaged', () => {
  const opens: [string, (dir: string, file: string) => unknown][] = [
    ['dataforseo-cache.db', (_d, f) => new DataForSeoClient('u', 'p', f)], ['majestic-cache.db', (_d, f) => new MajesticClient('k', f)], ['_sources.db', d => new SourceClient(d)],
  ];
  for (const [name, open] of opens) it(`${name}: is kept under a dated name, replaced, and mentioned once`, () => {
    const dir = tmpDir('damaged'), file = path.join(dir, name); writeFileSync(file, RUINED); writeFileSync(`${file}-wal`, 'old log'); open(dir, file);
    const kept = readdirSync(dir).filter(f => /\.damaged-\d{4}-\d\d-\d\d$/.test(f)); expect(kept).toHaveLength(1); expect(readFileSync(path.join(dir, kept[0]), 'utf8')).toBe(RUINED);
    expect(readFileSync(file).subarray(0, 15).toString()).toBe('SQLite format 3');
    const said = takeNotices(); expect(said).toHaveLength(1); expect(said[0]).toContain(kept[0]); expect(takeNotices()).toEqual([]);
  });
  it('a second one the same day does not overwrite the first', () => {
    const dir = tmpDir('damaged2'), file = path.join(dir, 'x.db');
    for (const text of ['first ', 'second ']) { writeFileSync(file, text.repeat(400)); openCache(file, db => db.exec('CREATE TABLE IF NOT EXISTS t (a)')).close(); }
    const kept = readdirSync(dir).filter(f => f.includes('.damaged-')); expect(kept.map(f => readFileSync(path.join(dir, f), 'utf8').split(' ')[0]).sort()).toEqual(['first', 'second']);
  });
});
describe('a data folder that cannot be reached', () => {
  const blocked = (): string => { const dir = tmpDir('nofolder'); writeFileSync(path.join(dir, 'file'), 'x'); return path.join(dir, 'file', 'data'); };
  it('is named, with what to do', () => { const at = blocked(); expect(dataDirFault(at)).toContain(`${at} can't be reached`); expect(dataDirFault(at)).toMatch(/restart Claude/); });
  it('does not stop a client opening', () => { const at = blocked(); expect(() => new SourceClient(at)).not.toThrow(); expect(() => new DataForSeoClient('u', 'p', path.join(at, 'c.db'))).not.toThrow(); expect(existsSync(at)).toBe(false); });
  it('is made when it is only missing', () => { const at = path.join(tmpDir('newfolder'), 'a', 'b'); expect(dataDirFault(at)).toBeNull(); expect(existsSync(at)).toBe(true); });
  it('leaves other faults to be told: a folder where the file should be', () => { const file = path.join(tmpDir('isfolder'), 'c.db'); mkdirSync(file); openCache(file, () => { /* no tables */ }).close(); expect(takeNotices()[0]).toMatch(/could not be opened/); });
});
