import Database from 'better-sqlite3';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { _resetDbPathCache, dbPathFor, jobScopeFor, sanitizeProperty } from '../../src/core/paths.js';
import { tmpDir } from './tmp.js';

const root = tmpDir('paths');
const own = (dir: string, file: string, ...sites: string[]): void => { const db = new Database(path.join(dir, file)); db.exec('CREATE TABLE property_meta (site_url TEXT)'); for (const s of sites) db.prepare('INSERT INTO property_meta VALUES (?)').run(s); db.close(); };
const name = (dir: string, s: string): string => path.basename(dbPathFor(dir, s));

describe('a property has a database of its own', () => {
  beforeEach(_resetDbPathCache);
  it('the domain, http and https properties of one site never share a file', () => {
    const files = ['sc-domain:example.com', 'https://example.com/', 'http://example.com/', 'https://www.example.com/', 'https://example.com/shop/'].map(s => name(root, s));
    expect(new Set(files).size).toBe(5); expect(files[0]).toBe('example.com.db');
  });
  it('a name can never climb out of the folder', () => { for (const s of ['sc-domain:../../etc/passwd', 'https://example.com/../../x', '..\\..\\x']) { expect(sanitizeProperty(s)).not.toMatch(/[\\/]/); expect(path.dirname(dbPathFor(root, s))).toBe(root); } });
  it('an old file is kept by the one property it names, and by nobody when it names two', async () => {
    const a = tmpDir('old1'), b = tmpDir('old2');
    own(a, 'example.com.db', 'https://example.com/'); own(b, 'example.com.db', 'https://example.com/', 'sc-domain:example.com');
    expect(name(a, 'https://example.com/')).toBe('example.com.db');
    expect(name(a, 'sc-domain:example.com')).toBe('example.com_domain.db'); // someone else's file is never opened for writing
    expect(name(b, 'https://example.com/')).toBe('example.com_https.db');
    expect(name(b, 'sc-domain:example.com')).toBe('example.com.db');
  });
  it('jobs are filed under the database name, so two programs agree', () => expect(jobScopeFor(root, 'https://example.com/')).toBe('example.com_https.db'));
});
