/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { lineReader, readLog, type LogRead } from '../../src/core/serverLog.js';

const BOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', HEAD = '203.0.113.9 - - [10/Dec/2026:06:25:24 +0000] "GET /guide HTTP/1.1" 200 1234';
const read = (line: string): Promise<LogRead> => readLog(Readable.from([`${line}\n`.repeat(50)]), { ours: () => true, proof: () => 'real' });

it('finds the crawler wherever the log puts its name', async () => {
  for (const rest of [`"-" "${BOT}"`, `"-" "${BOT}" "-"`, `"https://shop.example/" "${BOT}" "198.51.100.4, 203.0.113.1"`, `"-" "${BOT}" 0.012 "shop.example"`, `"${BOT}"`]) expect((await read(`${HEAD} ${rest}`)).bots.get('Googlebot')?.real, rest).toBe(50);
  expect(lineReader()(`${HEAD} "https://shop.example/googlebot" "-" "203.0.113.1"`)?.agent).toBe('-'); // a page's address is not a name
});
it('says so when a log names nobody, instead of reporting that no crawler came', async () => {
  for (const line of [HEAD, `${HEAD} "https://shop.example/" "-"`, '{"time":"2026-12-10T06:25:24Z","remote_addr":"203.0.113.9","request_uri":"/guide","status":200}']) await expect(read(line), line).rejects.toThrow(/does not say who asked/);
  await expect(readLog(Readable.from([`#Fields: date time cs-uri-stem c-ip sc-status\n${'2026-12-10 06:25:24 /guide 203.0.113.9 200\n'.repeat(9)}`]), { ours: () => true, proof: () => 'real' })).rejects.toThrow(/does not say who asked/);
  await expect(read('hello')).rejects.toThrow(/does not look like/);
});
it('a line made to be slow is not', () => { const t = Date.now(); lineReader()(`${HEAD} ${'"\\'.repeat(16000)}`); lineReader()(`${HEAD} ${'\\"'.repeat(16000)}`); expect(Date.now() - t).toBeLessThan(1700); });
