/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

/** What every download shares: a tab with where it came from, and the contents page that lists them. */
import path from 'node:path';
import type Database from 'better-sqlite3';
import { MAX_ROWS, writeCsvZip, writeWorkbook, type Cell, type Sheet, type SheetColumn } from './workbook.js';

export type ExportFormat = 'xlsx' | 'csv';
/** A tab, and what the contents page says about it. Left out means not known, and the page shows it blank. */
export interface Tab {
  sheet: Sheet; about: string;
  /** The days the figures cover. */
  dates?: string;
  /** When it was read from its source. */
  read?: string;
  source?: string;
  /** Measured, Estimated, Sampled, or a sentence that splits them. */
  basis?: string;
  /** The country it was asked for. */
  place?: string;
}
export interface QueryTab extends Omit<Tab, 'sheet'> { name: string; sql: string; args?: unknown[]; /** The SQLite table that must exist and hold a row, or the tab is left out. */ needs?: string; /** Its column that says when a row was read. */ on?: string }

const KIND: Record<string, SheetColumn['kind']> = { n: 'num', d: 'date', u: 'url' };
/** Column headings live in the SQL as aliases: "Clicks|n" is a number headed Clicks (d = date, u = URL). */
const column = (alias: string): SheetColumn => { const [label, k] = alias.split('|'); return { label, kind: k ? KIND[k] : 'text' }; };
/** Runs the query when its sheet is written, not when the list is built. */
export const lazy = (make: () => Iterable<Cell[]>): Iterable<Cell[]> => ({ [Symbol.iterator]: () => make()[Symbol.iterator]() });
const holds = (db: Database.Database, t: string): boolean => { try { return !!db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get(); } catch { return false; } };

export function queryTab(db: Database.Database, t: QueryTab): Tab | null {
  if (t.needs && !holds(db, t.needs)) return null;
  const st = db.prepare(t.sql).raw(), { name, sql: _sql, args, needs, on, ...says } = t;
  if (on && needs) says.read = (db.prepare(`SELECT MAX(${on}) FROM ${needs}`).pluck().get() as string | null) ?? undefined;
  return { ...says, sheet: { name, columns: st.columns().map(c => column(c.name)), rows: lazy(() => st.iterate(...(args ?? [])) as Iterable<Cell[]>) } };
}
/** The same, read now so its database can close, and left out when it finds nothing: for tables shared by several sites. */
export function queryTabIfAny(db: Database.Database, t: QueryTab): Tab | null {
  const x = queryTab(db, t), rows = x ? [...x.sheet.rows as Iterable<Cell[]>] : [];
  return x && rows.length ? { ...x, sheet: { ...x.sheet, rows } } : null;
}

export const today = (): string => new Date().toISOString().slice(0, 10);

/** The contents page, then every tab. `notes` go under the list: what was left out, and why. */
export function writeTabs(outDir: string, format: ExportFormat, tabs: Tab[], notes: string[]): { file: string; counts: Record<string, number> } {
  const xlsx = format === 'xlsx';
  const contents: Sheet = {
    name: 'Read me',
    columns: [{ label: 'Tab', kind: 'tab', width: 32 }, { label: 'Rows', kind: 'num', width: 10 }, { label: 'What it is', width: 80 }, { label: 'Where it came from', width: 40 }, { label: 'Measured, estimated or sampled', width: 44 }, { label: 'Dates covered', width: 44 }, { label: 'Read on', kind: 'date', width: 12 }, { label: 'Country', width: 18 }],
    rows: counts => [
      ...tabs.map((t): Cell[] => { const n = counts[t.sheet.name]; return [t.sheet.name, n, `${t.about}${xlsx && n >= MAX_ROWS - 1 ? ' CUT SHORT at Excel\'s row limit: the CSV download has every row.' : ''}`, t.source, t.basis, t.dates, t.read?.slice(0, 10), t.place]; }),
      [], ...notes.map(n => [n]), ['An empty cell means not known or not measured. It never means zero.'],
    ],
  };
  // Two tabs with one name would share one row count.
  const used = new Set<string>(['read me']);
  for (const t of tabs) {
    const whole = t.sheet.name.replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim(), base = whole.length <= 31 ? whole || 'Table' : whole.slice(0, 32).replace(/[\s-]*\S*$/, '').slice(0, 31) || whole.slice(0, 31); let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 28)} ${i}`;
    used.add(name.toLowerCase()); t.sheet = { ...t.sheet, name };
  }
  const file = path.join(outDir, `data.${xlsx ? 'xlsx' : 'zip'}`);
  return { file, counts: (xlsx ? writeWorkbook : writeCsvZip)(file, [contents, ...tabs.map(t => t.sheet)]) };
}
