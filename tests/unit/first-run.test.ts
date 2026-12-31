import path from 'node:path';
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AuditDatabase } from '../../src/core/AuditDatabase.js';
import { afterListing, notAudited, readable } from '../../src/core/firstRun.js';
import { NO_DATA, noDataYet } from '../../src/core/firstRunText.js';
import { dbPathFor } from '../../src/core/paths.js';
import { buildWebCallHandlers } from '../../src/core/webHandlers.js';
import { tmpDir } from './tmp.js';

const MINE = 'sc-domain:mine.example', OTHER = 'https://www.other.example/';
describe('after the sites are listed', () => {
  it('a new user is offered a first audit, by name when there is one site', () => {
    expect(afterListing([MINE], [MINE])).toMatch(/^NEXT: nothing has been audited here yet\. Offer the user a first audit of mine\.example\. It is free/);
    expect(afterListing([MINE, OTHER], [MINE, OTHER])).toMatch(/Ask the user which site to audit first/);
  });
  it('someone with data is offered the dashboard, and the sites still without any', () => { const t = afterListing([MINE, OTHER], [OTHER]); expect(t).toMatch(/dashboard/); expect(t).toMatch(/first audit of one with none yet: www\.other\.example|other\.example/); expect(afterListing([MINE], [])).toMatch(/new audit/); });
  it('no sites is left to the advice on adding the key', () => expect(afterListing([], [])).toBe(''));
  it('a long list is cut, and says so', () => expect(afterListing(['sc-domain:a.example', ...Array.from({ length: 30 }, (_, i) => `sc-domain:s${i}.example`)], Array.from({ length: 30 }, (_, i) => `sc-domain:s${i}.example`))).toMatch(/and 20 more/));
  it('a site nobody verified is not offered', () => expect(readable([{ siteUrl: MINE, permissionLevel: 'siteOwner' }, { siteUrl: OTHER, permissionLevel: 'siteUnverifiedUser' }])).toEqual([MINE]));
});
describe('the dashboard of a new user', () => {
  const dir = tmpDir('first-run'), started: [string, any][] = []; let asked = 0;
  const jobs: any = { external: false, list: () => [], canCancel: () => false, submit: (kind: string, args: any) => { started.push([kind, args]); return 'job1'; } };
  const h = buildWebCallHandlers({ dataDir: () => dir, apiKeys: () => ({ dataforseo: false, majestic: false }), jobs: { pick: () => jobs, deps: {} as never, gsc: () => true, sites: async () => { asked++; return [MINE, OTHER]; } } });
  it('lists what Search Console has and this computer does not', async () => {
    expect(await h.sites_to_audit({})).toMatchObject({ sites: [MINE, OTHER], connected: true });
    const db = new AuditDatabase(dbPathFor(dir, MINE)); db.upsertProperty(MINE, 'apex'); db.db.prepare("UPDATE property_meta SET last_synced_at = datetime('now')").run(); db.close(); // synced, so it is held
    expect(notAudited(dir, [MINE, OTHER])).toEqual([OTHER]); expect((await h.sites_to_audit({}) as any).sites).toEqual([OTHER]); expect(asked).toBe(1);
  });
  it('says what to do about a site with nothing, in place of a fault', async () => { await expect(h.get_dashboard_data({ siteUrl: OTHER })).rejects.toThrow(/^No data for .*other\.example yet\. Run its first audit/); expect(noDataYet(OTHER).startsWith(NO_DATA)).toBe(true); });
  it('starts the free audit, and never the paid history', async () => { expect(await h.first_audit({ siteUrl: OTHER })).toMatchObject({ jobId: 'job1' }); expect(started).toEqual([['refresh', { siteUrl: OTHER, ranks: false }]]); });
  it('refuses a site the key cannot read, and makes nothing for it', async () => {
    const before = readdirSync(dir).length;
    for (const siteUrl of ['sc-domain:stranger.example', 'http://169.254.169.254/', '', 'other.example']) await expect(h.first_audit({ siteUrl })).rejects.toThrow(/not in your Search Console/);
    expect(started).toHaveLength(1); expect(readdirSync(dir)).toHaveLength(before); expect(path.isAbsolute(dir)).toBe(true);
  });
  it('without a key, says so rather than failing', async () => { const bare = buildWebCallHandlers({ dataDir: () => dir, apiKeys: () => ({ dataforseo: false, majestic: false }), jobs: { pick: () => jobs, deps: {} as never, gsc: () => false } }); expect(await bare.sites_to_audit({})).toEqual({ sites: [], connected: false }); await expect(bare.first_audit({ siteUrl: MINE })).rejects.toThrow(/not in your Search Console/); });
});
