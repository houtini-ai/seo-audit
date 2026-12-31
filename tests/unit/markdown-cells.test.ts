import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('a table cell escapes a backslash as well as a bar, so neither can break the row', () => {
  const cell = (s: string): string => s.replace(/[\\|]/g, '\\$&');
  expect(cell('a|b')).toBe('a\\|b');
  expect(cell('a\\|b')).toBe('a\\\\\\|b');
  const files = execFileSync('git', ['ls-files', 'src'], { encoding: 'utf8' }).split('\n').filter(f => f.endsWith('.ts'));
  expect(files.filter(f => readFileSync(f, 'utf8').includes(String.raw`replace(/\|/g, '\\|')`))).toEqual([]);
});
