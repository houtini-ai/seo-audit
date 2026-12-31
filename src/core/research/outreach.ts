/*! SEO Audit Console. Copyright (c) 2024-2026 Houtini Ltd. All rights reserved, except as granted in LICENSE.
 *  Licensed under the Houtini Single User Licence: see LICENSE, or https://github.com/houtini-ai/seo-audit
 *  SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0
 */

import type { Cell, ContactKind, Payload } from './types.js';
import type { ResearchStore } from './store.js';

/** Outreach lists: sites, shows, channels and groups worth contacting, with the reason each is there. Nothing is ever sent from here. */
export const STATUSES = ['To contact', 'Contacted', 'Followed up', 'Replied', 'Agreed', 'Not now'] as const;
const KIND: Record<ContactKind, string> = { site: 'Site', show: 'Podcast', channel: 'YouTube channel', group: 'Community', writer: 'Writer', page: 'Page to fix' };
/** One follow-up, after a week. Writers nobody wrote to are not kept for ever. */
export const FOLLOW_UP_DAYS = 7, WRITER_KEEP_DAYS = 180;
const before = (days: number): string => new Date(Date.now() - days * 86400000).toISOString();
const LINK = ['link', 'article', 'site', 'contact'];
export interface Contact { id: number; kind: string; name: string; link: string | null; contact: string | null; why: string; status: string; note: string; addedAt: string; contactedAt: string | null; /** Written to a week ago or more, with no answer noted. */ followUp: boolean }
export interface OutreachList { id: number; name: string; createdAt: string; updatedAt: string; contacts: number; toContact: number }

export const outreachLists = (s: ResearchStore): OutreachList[] => s.db.prepare(`SELECT id, name, created_at createdAt, updated_at updatedAt, (SELECT COUNT(*) FROM outreach_contact c WHERE c.list_id = l.id) contacts, (SELECT COUNT(*) FROM outreach_contact c WHERE c.list_id = l.id AND c.status = 'To contact') toContact FROM outreach_list l ORDER BY updated_at DESC`).all() as OutreachList[];
/** Also run on a timer while the console is open: a list nobody opens must not keep them longer. */
export const forgetWriters = (s: ResearchStore): void => { s.db.prepare("DELETE FROM outreach_contact WHERE kind = 'Writer' AND status = 'To contact' AND added_at < ?").run(before(WRITER_KEEP_DAYS)); };
export function outreachList(s: ResearchStore, id: number): { list: OutreachList; contacts: Contact[]; statuses: readonly string[]; never: { key: string; name: string }[]; keepDays: number } {
  forgetWriters(s);
  const list = outreachLists(s).find(l => l.id === id);
  if (!list) throw new Error('That list no longer exists.');
  const due = before(FOLLOW_UP_DAYS), contacts = (s.db.prepare('SELECT id, kind, name, link, contact, why, status, note, added_at addedAt, contacted_at contactedAt FROM outreach_contact WHERE list_id = ? ORDER BY id').all(id) as Contact[]).map(c => ({ ...c, followUp: c.status === 'Contacted' && !!c.contactedAt && c.contactedAt <= due }));
  return { list, statuses: STATUSES, contacts, never: s.db.prepare('SELECT key, name FROM outreach_never ORDER BY added_at DESC').all() as { key: string; name: string }[], keepDays: WRITER_KEEP_DAYS };
}
const touch = (s: ResearchStore, id: number): void => { s.db.prepare('UPDATE outreach_list SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), id); };

/** Rows of a saved result, by name. The reason and links come from the result, never from the page. */
export function addContacts(s: ResearchStore, o: { listId?: number; name?: string; resultId: number; table: string; names: string[] }): { listId: number; name: string; added: number; already: number; never: number } {
  const r = s.result(o.resultId), t = (r?.payload as Payload | undefined)?.tables.find(x => x.id === o.table);
  if (!r || !t?.contacts) throw new Error('That result no longer exists.');
  const at = (k: string): number => t.columns.findIndex(c => c.key === k), want = new Set(o.names), rows = t.rows.filter(x => want.has(String(x[0])));
  if (!rows.length) throw new Error('Choose some rows first.');
  let id = o.listId ?? 0;
  if (id) outreachList(s, id);
  else {
    const name = String(o.name ?? '').trim().slice(0, 100), now = new Date().toISOString();
    if (!name) throw new Error('Give the list a name.');
    id = Number(s.db.prepare('INSERT INTO outreach_list (name, created_at, updated_at) VALUES (?,?,?)').run(name, now, now).lastInsertRowid);
  }
  const url = (x: Cell[], keys: string[]): string | null => { for (const k of keys) { const v = at(k) >= 0 ? x[at(k)] : null; if (typeof v === 'string' && /^https?:\/\//.test(v)) return v; } return null; };
  const why = (x: Cell[]): string => [`${r.title}`, ...t.columns.map((c, i) => (i > 0 && ['num', 'pct'].includes(c.kind) && x[i] ? `${c.label[0].toLowerCase()}${c.label.slice(1)}: ${x[i]}${c.kind === 'pct' ? '%' : ''}` : '')).filter(Boolean).slice(0, 3), ...(at('freelance') >= 0 && /^Yes/.test(String(x[at('freelance')])) ? ['may be freelance'] : [])].join('; ');
  const put = s.db.prepare('INSERT OR IGNORE INTO outreach_contact (list_id, key, kind, name, link, contact, why, added_at) VALUES (?,?,?,?,?,?,?,?)');
  const refused = s.db.prepare('SELECT 1 FROM outreach_never WHERE key = ?');
  let added = 0, never = 0;
  s.db.transaction(() => { for (const x of rows) { const name = String(x[0]), key = `${t.contacts}:${name.toLowerCase()}`; if (refused.get(key)) { never++; continue; } added += put.run(id, key, KIND[t.contacts!], name, t.contacts === 'site' ? `https://${name}/` : url(x, LINK), url(x, ['contact', 'pitch']), why(x), new Date().toISOString()).changes; } })();
  touch(s, id);
  return { listId: id, name: outreachList(s, id).list.name, added, already: rows.length - added - never, never };
}

/** A result without anyone who must not be contacted: on the page, and in every file made from it. */
export function withoutNever(s: ResearchStore, p: Payload): Payload {
  if (!p.tables?.some(t => t.contacts)) return p;
  const never = new Set(s.db.prepare('SELECT key FROM outreach_never').pluck().all() as string[]);
  if (!never.size) return p;
  return { ...p, tables: p.tables.map(t => {
    if (!t.contacts) return t;
    const rows = t.rows.filter(r => !never.has(`${t.contacts}:${String(r[0] ?? '').toLowerCase()}`)), off = t.rows.length - rows.length;
    return off ? { ...t, rows, about: `${t.about ? `${t.about} ` : ''}${off} left out: on your "never contact" list.` } : t;
  }) };
}

export interface ContactEdit { rename?: string; status?: { id: number; to: string }; note?: { id: number; to: string }; remove?: number[]; /** Take off every list, and keep off them. */ never?: number; /** Undo that. */ allow?: string }
export function editOutreach(s: ResearchStore, id: number, e: ContactEdit): void {
  outreachList(s, id);
  if (e.rename !== undefined) { const n = String(e.rename).trim().slice(0, 100); if (!n) throw new Error('Give the list a name.'); s.db.prepare('UPDATE outreach_list SET name = ? WHERE id = ?').run(n, id); }
  if (e.status) { if (!(STATUSES as readonly string[]).includes(e.status.to)) throw new Error('No such status.'); s.db.prepare("UPDATE outreach_contact SET status = @to, contacted_at = CASE WHEN @to = 'Contacted' THEN @now WHEN @to = 'To contact' THEN NULL ELSE contacted_at END WHERE id = @c AND list_id = @id").run({ to: e.status.to, now: new Date().toISOString(), c: Number(e.status.id), id }); }
  if (e.note) s.db.prepare('UPDATE outreach_contact SET note = ? WHERE id = ? AND list_id = ?').run(String(e.note.to).slice(0, 500), Number(e.note.id), id);
  if (e.never) s.db.transaction(() => {
    const c = s.db.prepare('SELECT key, name FROM outreach_contact WHERE id = ? AND list_id = ?').get(Number(e.never), id) as { key: string; name: string } | undefined;
    if (!c) return;
    s.db.prepare('INSERT OR IGNORE INTO outreach_never (key, name, added_at) VALUES (?,?,?)').run(c.key, c.name, new Date().toISOString());
    s.db.prepare('DELETE FROM outreach_contact WHERE key = ?').run(c.key);
  })();
  if (e.allow) s.db.prepare('DELETE FROM outreach_never WHERE key = ?').run(String(e.allow));
  for (const c of e.remove ?? []) s.db.prepare('DELETE FROM outreach_contact WHERE id = ? AND list_id = ?').run(Number(c), id);
  touch(s, id);
}
export const deleteOutreach = (s: ResearchStore, id: number): boolean => s.db.prepare('DELETE FROM outreach_list WHERE id = ?').run(id).changes > 0;
