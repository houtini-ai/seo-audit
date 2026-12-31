import Database from 'better-sqlite3';
import { existsSync, mkdirSync, readdirSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { pruneProperty } from '../../src/core/dataStorage.js';
import { launchFault, launchOptions } from '../../src/core/render.js';
import { ownPackage, trustedFolders } from '../../src/core/ownPackage.js';
import { _resetDbPathCache, dbPathFor, expandHome } from '../../src/core/paths.js';
import { ResearchStore } from '../../src/core/research/store.js';
import { saveSchedule, schedules, startDue, startSchedules, type ScheduleDeps } from '../../src/core/siteSchedule.js';
import { sweepExports } from '../../src/core/webServer.js';
import { tmpDir } from './tmp.js';

const A = 'https://larch.example/en/gb/', B = 'https://larch.example/en_gb/', DOMAIN = 'sc-domain:larch.example';
const make = (file: string, ...sites: string[]): string => { const db = new Database(file); db.exec('CREATE TABLE IF NOT EXISTS property_meta (id INTEGER PRIMARY KEY, site_url TEXT, last_synced_at TEXT)'); for (const s of sites) db.prepare("INSERT INTO property_meta (site_url, last_synced_at) VALUES (?, '2026-01-01')").run(s); db.close(); return file; };
const drop = (dir: string, site: string, yes = true): ReturnType<typeof pruneProperty> => pruneProperty(dir, site, 'delete-property', yes, []);
const age = (file: string, days: number): void => { const t = new Date(Date.now() - days * 86400000); utimesSync(file, t, t); };
beforeEach(_resetDbPathCache);

describe('deleting a property', () => {
  it('never takes another one that shares its file, and names it', () => {
    const dir = tmpDir('shared'), file = make(path.join(dir, 'larch.example.db'), DOMAIN, 'https://larch.example/');
    for (const yes of [false, true]) { const r = drop(dir, DOMAIN, yes); expect(r.ok).toBe(false); expect(r.refused).toContain('https://larch.example/'); expect(r.refused).not.toMatch(/needs confirm/); expect(existsSync(file)).toBe(true); }
  });
  it('one address written two ways is one property', () => { const dir = tmpDir('slash'), file = make(path.join(dir, 'larch.example_https.db'), 'https://larch.example/', 'https://Larch.example'); expect(drop(dir, 'https://larch.example/').ok).toBe(true); expect(existsSync(file)).toBe(false); });
  it('takes its schedule, its reports and nobody else\'s, and says so first', () => {
    const dir = tmpDir('whole'), reports = path.join(dir, 'reports'); mkdirSync(reports);
    make(dbPathFor(dir, DOMAIN), DOMAIN); make(dbPathFor(dir, 'sc-domain:birch.example'), 'sc-domain:birch.example');
    for (const f of ['larch.example-dashboard.html', 'larch.example-report-a4.html', 'larch.example-report-a4.pdf', 'birch.example-dashboard.html']) writeFileSync(path.join(reports, f), 'x');
    const s = new ResearchStore(dir); for (const siteUrl of [DOMAIN, 'sc-domain:birch.example']) saveSchedule(s, { siteUrl, every: 'week', day: 1 });
    const asked = drop(dir, DOMAIN, false).refused!; for (const w of ['refresh every week', 'larch.example-dashboard.html', 'larch.example-report-a4.html', 'larch.example-report-a4.pdf']) expect(asked).toContain(w);
    expect(schedules(s)).toHaveLength(2);
    const r = drop(dir, DOMAIN); expect(r.detail).toMatchObject({ scheduleDeleted: true, reportsKept: [] });
    expect(readdirSync(reports)).toEqual(['birch.example-dashboard.html']); expect(schedules(s).map(x => x.siteUrl)).toEqual(['sc-domain:birch.example']); s.close();
  });
  it('leaves reports that go by another property\'s name too', () => {
    const dir = tmpDir('twin'), report = path.join(dir, 'reports', 'larch.example_en_gb_https-dashboard.html'); mkdirSync(path.dirname(report)); writeFileSync(report, 'x');
    make(dbPathFor(dir, A), A); make(dbPathFor(dir, B), B); expect(drop(dir, B).ok).toBe(true); expect(existsSync(report)).toBe(true);
  });
  it('is only for properties: the console\'s own files are refused, a damaged database is not', () => {
    const dir = tmpDir('own'), cache = path.join(dir, 'dataforseo-cache.db'), other = path.join(dir, 'notes.db'), bad = path.join(dir, 'larch.example.db');
    writeFileSync(cache, 'paid answers'); { const db = new Database(other); db.exec('CREATE TABLE a (b)'); db.close(); } writeFileSync(bad, 'not a database at all, and longer than a header of one hundred bytes would be. '.repeat(3));
    for (const s of ['dataforseo-cache', 'notes']) { expect(drop(dir, s).refused).toMatch(/not a property's/); }
    expect(existsSync(cache) && existsSync(other)).toBe(true); expect(drop(dir, DOMAIN).ok).toBe(true); expect(existsSync(bad)).toBe(false);
  });
});
it('a schedule whose data is gone starts nothing and is dropped', () => {
  const dir = tmpDir('gone'), s = new ResearchStore(dir); saveSchedule(s, { siteUrl: DOMAIN, every: 'week', day: 1 });
  const o = { dataDir: () => dir, pick: () => { throw new Error('nothing may start'); }, jobs: {} } as unknown as ScheduleDeps;
  expect(startDue(s, o, new Date(Date.now() + 8 * 86400000))).toEqual([]); expect(schedules(s)).toEqual([]); s.close();
});
describe('two folders whose names come out the same', () => {
  it('each get a file, whichever is asked about first, and after a restart', () => {
    const dir = tmpDir('fold'); expect(dbPathFor(dir, A)).toBe(dbPathFor(dir, B)); // neither is made yet
    const a = make(dbPathFor(dir, A), A), b = dbPathFor(dir, B); expect(path.basename(a)).toBe('larch.example_en_gb_https.db'); expect(b).not.toBe(a);
    make(b, B); _resetDbPathCache(); expect([dbPathFor(dir, A), dbPathFor(dir, B)]).toEqual([a, b]);
  });
  it('a file that is there already keeps its property', () => {
    const file = 'larch.example_en_gb_https.db', both = tmpDir('both'), one = tmpDir('one'), old = tmpDir('old'), blank = tmpDir('blank');
    make(path.join(both, file), A, B); expect([A, B].map(s => path.basename(dbPathFor(both, s)))).toEqual([file, file]);
    make(path.join(one, file), A); expect(['https://larch.example/en/gb', 'https://LARCH.example/en/gb/'].map(s => dbPathFor(one, s).toLowerCase())).toEqual([path.join(one, file), path.join(one, file)].map(x => x.toLowerCase()));
    make(path.join(old, 'larch.example_en_gb.db'), A); expect(path.basename(dbPathFor(old, A))).toBe('larch.example_en_gb.db');
    make(path.join(blank, file)); expect(path.basename(dbPathFor(blank, A))).toBe(file);
  });
});
describe('the browser that opens pages', () => {
  it('keeps its sandbox, except in a container or as root', () => {
    expect(launchOptions(false, false)).toMatchObject({ chromiumSandbox: true }); expect(launchOptions(false, false).args.join()).not.toContain('sandbox');
    expect(launchOptions(true, false).chromiumSandbox).toBe(false); expect(launchOptions(false, true).chromiumSandbox).toBe(false);
  });
  it('says what to do when the sandbox is what stopped it', () => {
    expect(launchFault(new Error('browserType.launch: Chromium sandboxing failed!')).message).toMatch(/sandbox.*Docker/); expect(launchFault(new Error("Executable doesn't exist")).message).toContain('npx playwright install chromium');
  });
});
it('an add-on is taken from the install or the home folder, never from the top of the disk', () => {
  // A disk of its own each time: Node remembers where it found a package.
  const found = (...at: string[]): string | null => {
    const disk = tmpDir('disk'), install = path.join(disk, 'tools', 'node_modules', 'console'), from = path.join(install, 'dist', 'a.js'); mkdirSync(path.dirname(from), { recursive: true }); mkdirSync(path.join(disk, 'home'));
    for (const a of at) { const d = path.join(disk, a, 'node_modules', 'made-up-add-on'); mkdirSync(d, { recursive: true }); writeFileSync(path.join(d, 'index.js'), ''); }
    const file = ownPackage('made-up-add-on', at.includes('home') ? path.join(disk, 'home', 'a.js') : from, trustedFolders(install, path.join(disk, 'home'))); return file && path.relative(realpathSync(disk), file).split(path.sep)[0];
  };
  expect(found()).toBeNull(); expect(found('.')).toBeNull(); expect(found('.', 'tools')).toBe('tools'); expect(found('.', 'tools/node_modules/console')).toBe('tools'); expect(found('.', 'home')).toBe('home');
});
describe('what is left behind', () => {
  it('a file nobody used goes after a day, when the program starts', () => {
    const dir = tmpDir('up'), at = path.join(dir, '_uploads'); mkdirSync(at); for (const f of ['old', 'new']) writeFileSync(path.join(at, f), 'x'); age(path.join(at, 'old'), 2);
    startSchedules({ dataDir: () => dir } as unknown as ScheduleDeps)(); expect(readdirSync(at)).toEqual(['new']);
  });
  it('and so does the folder of a download that was cut off', async () => {
    const dir = tmpDir('exp'); for (const f of ['seo-audit-export-old', 'seo-audit-export-new', 'someone-else']) { mkdirSync(path.join(dir, f)); writeFileSync(path.join(dir, f, 'data.xlsx'), 'x'); }
    age(path.join(dir, 'seo-audit-export-old'), 2); age(path.join(dir, 'someone-else'), 2);
    await sweepExports(dir); expect(readdirSync(dir).sort()).toEqual(['seo-audit-export-new', 'someone-else']);
  });
});
it('"~" is the home folder, and only at the start', () => { expect(expandHome('~/seo')).not.toContain('~'); expect(path.isAbsolute(expandHome('~'))).toBe(true); expect(expandHome('/a/~b')).toBe('/a/~b'); expect(expandHome('~b/c')).toBe('~b/c'); });
