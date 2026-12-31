import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NODE_MINIMUM, tooOld } from '../../src/core/nodeCheck.js';

const json = (f: string): any => JSON.parse(readFileSync(f, 'utf8'));
const num = (v: string): number => { const [a, b = 0, c = 0] = v.split('.').map(Number); return a * 1e6 + b * 1e3 + c; };
/** The lowest version a range takes: ">=22.19.0", "^20.3 || >=22", "20.x || 22.x", "18 || 20". */
const lowest = (range: string): number => Math.min(...range.split('||').map(r => num(/\d+(\.\d+){0,2}/.exec(r)?.[0] ?? '0')));

describe('the Node.js we ask for', () => {
  const asked = json('package.json').engines.node as string;
  it('is one every package we ship accepts', () => {
    const short = Object.entries(json('package-lock.json').packages as Record<string, any>).filter(([k, p]) => k && !p.dev && !p.optional && !p.peer && p.engines?.node && lowest(p.engines.node) > lowest(asked)).map(([k, p]) => `${k} needs ${p.engines.node}`);
    expect(short).toEqual([]);
  });
  it('is the same everywhere we say it', () => {
    expect(asked).toBe(`>=${NODE_MINIMUM}.0`); expect(json('mcpb/manifest.json').compatibility.runtimes.node).toBe(asked);
    for (const f of ['README.md', 'manual/getting-started.md', 'ARCHITECTURE.md']) expect(readFileSync(f, 'utf8'), f).toContain(NODE_MINIMUM);
  });
  it('is explained in plain words, before anything else loads', () => {
    expect(tooOld('v22.12.0')).toMatch(/has v22\.12\.0\. It needs version 24, or 22\.19 or later/); expect(tooOld('v20')).toContain('https://nodejs.org');
    for (const f of ['src/index.ts', 'src/dashboard.ts', 'src/runner.ts']) expect(/^import .*$/m.exec(readFileSync(f, 'utf8'))![0], f).toContain('./core/nodeCheck.js');
  });
});
