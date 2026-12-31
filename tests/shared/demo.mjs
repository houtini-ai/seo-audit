// The invented shop every test above the unit tests runs on: built once, then copied, so no test changes another's.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SITE = 'sc-domain:larchmere.example';
const HOME = path.join(ROOT, 'node_modules', '.cache', 'sac-demo');
const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? (e.name === 'ui' ? [] : walk(path.join(d, e.name))) : /\.js$/.test(e.name) ? [path.join(d, e.name)] : []));

/** Where the demo data is. Made again when the program or the maker changed, or on a new day (its dates run up to today). */
export function demoDir() {
  if (!existsSync(path.join(ROOT, 'dist', 'index.js'))) throw new Error('Run npm run build first.');
  const h = createHash('sha256').update(new Date().toISOString().slice(0, 10));
  for (const f of [path.join(ROOT, 'scripts', 'demo-property.mjs'), ...walk(path.join(ROOT, 'dist')).sort()]) h.update(readFileSync(f));
  const stamp = h.digest('hex'), mark = path.join(HOME, 'made-from');
  if (existsSync(mark) && readFileSync(mark, 'utf8') === stamp) return path.join(HOME, 'data');
  rmSync(HOME, { recursive: true, force: true }); mkdirSync(HOME, { recursive: true });
  const r = spawnSync(process.execPath, ['scripts/demo-property.mjs', '--out', path.join(HOME, 'data'), '--no-ml', '--quick'], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`The demo property could not be made:\n${r.stderr.slice(-3000)}`);
  writeFileSync(mark, stamp); return path.join(HOME, 'data');
}
/** A copy to use and change, with an empty home folder beside it: no settings, no keys, nothing of the user's. */
export function demoCopy(name) {
  const from = demoDir(), base = mkdtempSync(path.join(os.tmpdir(), `sac-${name}-`)), data = path.join(base, 'data'), home = path.join(base, 'home');
  cpSync(from, data, { recursive: true }); mkdirSync(home);
  return { base, data, home, env: cleanEnv(data, home) };
}
/** Once the program using it has ended. */
export const removeCopy = base => { try { rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* the system clears its own temporary files */ } };
/** Nothing of the user's: no keys, no settings, no network. */
export function cleanEnv(data, home) {
  const keep = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|SystemRoot|windir|ComSpec|PATHEXT|TEMP|TMP|TMPDIR|LANG|LC_ALL|PROCESSOR_\w+|NUMBER_OF_PROCESSORS)$/i.test(k)));
  return { ...keep, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'appdata'), LOCALAPPDATA: path.join(home, 'localappdata'), SAC_DATA_DIR: data, SAC_AUTOSERVE: '0', NODE_OPTIONS: `--import ${pathToFileURL(path.join(ROOT, 'tests/shared/no-network.mjs')).href}` };
}
