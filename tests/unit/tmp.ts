import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

/** A folder of its own for one test file, removed when the file is done. */
export function tmpDir(name: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), `sac-unit-${name}-`));
  afterAll(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* the system clears its own temporary files */ } });
  return dir;
}
export const code = (f: () => unknown): string => { try { f(); return ''; } catch (e) { return (e as Error).message; } };
