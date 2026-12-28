import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VIEWS } from '../../src/core/research/views.js';

const page = readFileSync('FEATURES.md', 'utf8');
describe('FEATURES.md', () => {
  it('lists every Research report, its question and whether it costs money', () => {
    for (const v of Object.values(VIEWS)) expect(page, v.label).toContain(`| ${v.label} | ${v.question}${v.free ? '' : ' **Paid**'} |`);
  });
  it('names no tools: it is for people', () => {
    expect(page).not.toMatch(/`[a-z]+_[a-z_]+`/);
  });
});
