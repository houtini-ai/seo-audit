import path from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { DataForSeoClient } from '../../src/core/DataForSeoClient.js';
import { keepLookup, KEPT, readings } from '../../src/core/resultHistory.js';
import { placeMoved } from '../../src/ui/lib/kpi.js';
import { tmpDir } from './tmp.js';

const dir = tmpDir('history');
it('keeps every reading, however the newest is written', () => {
  const file = path.join(dir, 'a.db'); let adb = new AuditDatabase(file);
  const put = (score: number, at: string): void => { adb.db.prepare(`INSERT INTO agent_readiness (origin, score, level, checks, by_category, bots, checked_at) VALUES ('https://a.test', ?, 'Fair', '[]', '[]', NULL, ?) ON CONFLICT(origin) DO UPDATE SET score = excluded.score, checked_at = excluded.checked_at`).run(score, at); };
  put(40, '2026-11-01 09:00:00'); put(50, '2026-12-01 09:00:00'); put(60, '2026-12-01 09:00:00'); // twice in one second: the later stands
  adb.db.prepare(`INSERT OR REPLACE INTO near_duplicates VALUES ('a', 'b', 0.93, '2026-11-01')`).run(); adb.db.exec('DELETE FROM near_duplicates');
  adb.close(); adb = new AuditDatabase(file); // opening again adds nothing
  try {
    expect(readings<{ score: number }>(adb.db, 'AI agent readiness', 'https://a.test').map(r => [r.at.slice(0, 10), r.data.score])).toEqual([['2026-12-01', 60], ['2026-11-01', 40]]);
    expect(readings(adb.db, 'Similar pages')).toHaveLength(1); // a wipe of the newest leaves the history
    keepLookup(adb.db, 'News lookup', 'kettles', [{ title: 'x' }]); expect(readings(adb.db, 'News lookup')).toHaveLength(1);
  } finally { adb.close(); }
});
it('takes in what an older database already holds, and every kept table can be written', () => {
  const file = path.join(dir, 'b.db'); let adb = new AuditDatabase(file);
  adb.db.exec(`DROP TRIGGER keep_page_cwv_ins; DROP TRIGGER keep_page_cwv_upd; DELETE FROM result_history`);
  adb.db.prepare(`INSERT INTO page_cwv (url_key, url, performance, fetched_at) VALUES ('k', 'u', 0.5, '2026-10-01 00:00:00')`).run(); adb.close();
  adb = new AuditDatabase(file);
  try {
    expect(readings<{ performance: number }>(adb.db, 'Page speed test')[0].data.performance).toBe(0.5);
    for (const k of KEPT) { const n = (adb.db.prepare(`SELECT name FROM pragma_table_info('${k.table}')`).pluck().all() as string[]); for (const f of [...k.fields, ...(k.json ?? []), k.at]) expect(n, `${k.table}.${f}`).toContain(f); }
    expect(JSON.stringify(KEPT)).not.toContain('contact');
  } finally { adb.close(); }
});
it('never throws away an answer that was paid for', async () => {
  const file = path.join(dir, 'dfs.db'); let n = 0;
  const open = (): DataForSeoClient => new DataForSeoClient('u', 'p', file, 20, { fetchImpl: (async () => new Response(JSON.stringify({ status_code: 20000, cost: 0.01, tasks: [{ status_code: 20000, result: [{ n: ++n }] }] }))) as typeof fetch });
  const c = open(); await c.call('/x', [{ a: 1 }]); await c.call('/x', [{ a: 1 }], { maxAgeDays: 0 });
  expect(c.earlier('/x', [{ a: 1 }]).map(e => e.tasks[0].result[0].n)).toEqual([1]);
  const db = new Database(file); db.exec(`UPDATE dataforseo_cache SET fetched_at = datetime('now', '-60 days')`); db.close();
  const later = open(), left = new Database(file); expect(left.prepare('SELECT COUNT(*) FROM dataforseo_cache').pluck().get()).toBe(0); left.close();
  expect(later.earlier('/x', [{ a: 1 }]).map(e => e.tasks[0].result[0].n).sort()).toEqual([1, 2]);
});
it('a position says which way it moved, and nothing when it held still', () => {
  expect(placeMoved(4, 7)).toMatch(/^4\.0 .*chg up/); expect(placeMoved(7, 4)).toMatch(/chg down/); expect(placeMoved(4, 4.1)).toBe('4.0'); expect(placeMoved(4, null)).toBe('4.0');
});
