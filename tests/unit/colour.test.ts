import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.resolve(import.meta.dirname, '../../src/ui/tokens.css'), 'utf8'), print = readFileSync(path.resolve(import.meta.dirname, '../../src/core/printReport.ts'), 'utf8');
const read = (s: string): Record<string, string> => Object.fromEntries([...s.matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map(m => [m[1], m[2]]));
const at = css.indexOf(':root.dark'), light = read(css.slice(0, at)), themes = { light, dark: { ...light, ...read(css.slice(at)) } };
const lum = (h: string): number => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: string, b: string): number => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe.each(Object.entries(themes))('%s theme', (_, t) => {
  const least = (n: number, fore: string[], back: string[]): void => { for (const f of fore) for (const b of back) { expect(t[f], f).toBeTruthy(); expect(t[b], b).toBeTruthy(); expect(ratio(t[f], t[b]), `${f} on ${b}`).toBeGreaterThanOrEqual(n); } };
  const grounds = ['bg-canvas', 'bg-surface', 'bg-inset', 'bg-surface-hover', 'bg-sidebar'];
  it('words can be read on every ground', () => least(4.5, ['text-primary', 'text-secondary', 'text-muted', 'text-faint', 'accent', 'accent-strong'], [...grounds, 'accent-bg']));
  it('white can be read on a purple button, also under the pointer', () => least(4.5, ['accent-on'], ['accent-button', 'accent-button-hover']));
  it('each state can be read on a card and on its own tint', () => { for (const s of ['success', 'danger', 'warning', 'info']) least(4.5, [`intent-${s}`], ['bg-surface', `intent-${s}-bg`]); });
  it('controls, focus and chart marks stand out from the card', () => least(3, ['border-control', 'focus', 'mark-warning', 'chart-categorical-1', 'chart-categorical-2', 'chart-categorical-3', 'chart-categorical-4', 'chart-categorical-5', 'chart-categorical-6'], ['bg-surface']));
  it('the axis of a chart can be read', () => least(4.5, ['chart-axis'], ['bg-surface']));
});
it('purple is never also "good"', () => { for (const t of Object.values(themes)) for (const p of ['accent', 'accent-button', 'brand', 'chart-categorical-1']) for (const g of ['intent-success', 'intent-info']) expect(t[p]).not.toBe(t[g]); });
it('the printed report uses the same colours', () => { const p = read(/:root \{[^}]*\}/.exec(print)![0]); expect([p.accent, p.main, p.wash, p.good, p.crit, p.warn, p.muted]).toEqual(['accent', 'chart-categorical-1', 'accent-bg', 'intent-success', 'intent-danger', 'intent-warning', 'text-muted'].map(k => light[k])); });
