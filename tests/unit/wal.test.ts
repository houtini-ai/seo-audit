import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const run = promisify(execFile);
describe('useWal', () => {
  it('lets many processes open the same new file at once', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'wal-'));
    // All wait for the same moment, then open the same file for the first time.
    const code = `import D from 'better-sqlite3'; import { useWal } from './dist/core/wal.js';
      const [f, at] = process.argv.slice(1); while (Date.now() < Number(at)); 
      for (let i = 0; i < 25; i++) { const d = new D(f + i); useWal(d); d.exec('CREATE TABLE IF NOT EXISTS t (a)'); d.close(); }`;
    const at = String(Date.now() + 1500);
    await Promise.all(Array.from({ length: 6 }, () => run(process.execPath, ['--input-type=module', '-e', code, path.join(dir, 'x'), at], { cwd: process.cwd() })));
    expect(true).toBe(true); // any process that failed has already thrown
  }, 30_000);
});
