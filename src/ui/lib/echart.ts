/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

// EChartWrapper - every chart (including stat bars and gauges) goes through
// here: lifecycle (init/dispose), ResizeObserver, light/dark palette from the
// CSS tokens, axis discipline (M/k labels, whisper dashed gridlines),
// zero-delay tooltips, and echarts.connect() groups for cross-chart crosshair
// sync on the time-series stack.
import { redactChart, redacting } from '../redact.js';
import * as echarts from 'echarts';
import { fmtAxis } from './h.js';

export interface ChartPalette {
  text: string;
  axisText: string;
  muted: string;
  /** The main series: purple. The rest are --chart-context, or the numbered colours in their order. */
  main: string;
  grid: string;
  border: string;
  surface: string;
  success: string;
  danger: string;
  warning: string;
  info: string;
  categorical: string[];
}

const cssVar = (n: string, fb = ''): string =>
  getComputedStyle(document.documentElement).getPropertyValue(n).trim() || fb;

export function chartPalette(): ChartPalette {
  return {
    text: cssVar('--text-primary', '#18181B'),
    axisText: cssVar('--chart-axis', '#5B5B66'),
    muted: cssVar('--text-muted', '#5B5B66'),
    main: cssVar('--chart-categorical-1', '#7C3AED'),
    grid: cssVar('--chart-grid', '#EFEFF1'),
    border: cssVar('--border-standard', '#E4E4E7'),
    surface: cssVar('--bg-surface', '#ffffff'),
    success: cssVar('--intent-success', '#0B7350'),
    danger: cssVar('--intent-danger', '#B42335'),
    warning: cssVar('--mark-warning', '#B7801A'),
    info: cssVar('--intent-info', '#2A62A3'),
    categorical: Array.from({ length: 8 }, (_, i) => cssVar(`--chart-categorical-${i + 1}`, '#5B5B66')),
  };
}

/** The mono stack for axis ticks and figures on the canvas (reads the --font-mono token). */
export const monoFont = (): string => cssVar('--font-mono', 'ui-monospace, monospace');

/** The page's own typeface, for every word on a canvas that is not an axis tick. EChartWrapper sets it for all charts. */
const textFont = (): string => cssVar('--font', 'system-ui, sans-serif');
/** Both typefaces, loaded. Draw no chart before this: a canvas doesn't redraw itself when a font arrives. */
export const chartFonts = (): Promise<unknown> => Promise.race([
  Promise.all([textFont(), monoFont()].flatMap(f => [400, 600].map(w => document.fonts.load(`${w} 13px ${f.split(',')[0]}`, 'Aa0')))).catch(() => null),
  new Promise(r => setTimeout(r, 2000)), // never hold the page for a font
]);

/** Shared axis styling: axis-discipline labels + solid hairline gridlines (dataviz: never dashed). */
export function axisDefaults(col: ChartPalette, opts: { numeric?: boolean } = {}) {
  return {
    axisLine: { lineStyle: { color: col.border } },
    axisLabel: {
      color: col.axisText, fontSize: 13, fontFamily: monoFont(),
      ...(opts.numeric ? { formatter: (v: number) => fmtAxis(v) } : {}),
    },
    nameTextStyle: { color: col.axisText, fontSize: 13 },
    splitLine: { lineStyle: { color: col.grid, type: 'solid' as const, width: 1 } },
  };
}

/** A figure as a tooltip says it: an estimate arrives as 6.856117994163222. A chart with a formatter of its own keeps it. */
export const tipFigure = (v: unknown): string => (v == null || v === '' || v === '-' ? '-' : typeof v === 'number' ? v.toLocaleString('en-GB', { maximumFractionDigits: Math.abs(v) < 1 ? 3 : Math.abs(v) < 100 ? 1 : 0 }) : String(v));
/** Zero-delay themed tooltip (brief pattern #5 - density via tooltips). */
export function tooltipDefaults(col: ChartPalette, trigger: 'axis' | 'item' = 'axis') {
  return {
    trigger,
    showDelay: 0,
    transitionDuration: 0.18,
    valueFormatter: tipFigure,
    backgroundColor: col.surface,
    borderColor: col.border,
    textStyle: { color: col.text, fontSize: 13 },
    extraCssText: 'box-shadow: var(--shadow-sm); border-radius: 8px;',
  };
}

export class EChartWrapper {
  private chart: echarts.ECharts | null = null;
  private ro: ResizeObserver | null = null;
  private el: HTMLElement;
  private group?: string;

  constructor(elOrId: string | HTMLElement, opts: { group?: string } = {}) {
    this.el = typeof elOrId === 'string' ? document.getElementById(elOrId)! : elOrId;
    this.group = opts.group;
  }

  /** (Re)build the chart with a full option. Re-init keeps theme-change simple. */
  setOption(option: echarts.EChartsCoreOption): void {
    this.el.querySelector('.chart-empty')?.remove();
    this.el.classList.remove('chart-is-empty');
    this.chart?.dispose();
    this.chart = echarts.init(this.el);
    const own = option.textStyle as Record<string, unknown> | undefined;
    this.chart.setOption({ ...(redacting() ? redactChart(option) : option), textStyle: { fontFamily: textFont(), ...own } });
    if (this.group) {
      this.chart.group = this.group;
      echarts.connect(this.group); // crosshair/tooltip sync across the stack
    }
    if (!this.ro) {
      this.ro = new ResizeObserver(() => this.resizeIfVisible());
      this.ro.observe(this.el);
    }
  }

  /** Centered muted message for the no-data case (chart canvas kept for layout). */
  /** `button`: HTML of the control that fills the chart, shown under the words. */
  setEmpty(text: string, col: ChartPalette, button = ''): void {
    this.setOption(button ? {} : {
      title: { text, left: 'center', top: 'center', textStyle: { color: col.muted, fontSize: 13, fontWeight: 'normal', width: Math.min(640, (this.el.clientWidth || window.innerWidth - 80) - 48), overflow: 'break', lineHeight: 19 } },
    });
    this.el.classList.add('chart-is-empty');
    if (button) { const d = document.createElement('div'); d.className = 'chart-empty'; d.innerHTML = '<p></p>'; d.firstElementChild!.textContent = text; d.insertAdjacentHTML('beforeend', button); this.el.append(d); }
  }

  on(event: string, handler: (p: any) => void): void {
    this.chart?.off(event);
    this.chart?.on(event, handler);
  }

  resizeIfVisible(): void {
    try {
      if (this.chart && (this.el as HTMLElement).offsetParent !== null) this.chart.resize();
    } catch { /* disposed */ }
  }

  dispose(): void {
    this.ro?.disconnect(); this.ro = null;
    this.chart?.dispose(); this.chart = null;
  }
}
