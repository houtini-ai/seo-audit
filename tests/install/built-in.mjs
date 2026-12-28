// npm audit can't look inside a built file, so this asks npm about each version that went into dist/vendor/cheerio.js.
// Fails on a high or critical advisory. To clear one: raise the version under "overrides" in package.json, npm install.
//   node tests/install/built-in.mjs [versions.json]
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../shared/demo.mjs';

const file = process.argv[2] ?? path.join(ROOT, 'dist/vendor/cheerio.versions.json');
if (!existsSync(file)) { console.error('Run npm run build:server first.'); process.exit(1); }
const versions = JSON.parse(readFileSync(file, 'utf8')); let found, why;
for (let i = 0; i < 3 && !found; i++) try {
  const r = await fetch('https://registry.npmjs.org/-/npm/v1/security/advisories/bulk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.fromEntries(Object.entries(versions).map(([n, v]) => [n, [v]]))), signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`npm answered ${r.status}`); found = await r.json();
} catch (e) { why = e; await new Promise(r => setTimeout(r, 2000)); }
if (!found) { console.error(`npm could not be asked: ${why.message}`); process.exit(1); }
const all = Object.entries(found).flatMap(([n, l]) => l.map(a => ({ n, ...a }))), bad = all.filter(a => /high|critical/.test(a.severity));
for (const a of all) console.log(`${a.severity.toUpperCase()} ${a.n} ${versions[a.n]}: ${a.title} ${a.url}`);
console.log(`${Object.keys(versions).length} built-in packages, ${all.length} advisories, ${bad.length} high or critical.`); process.exit(bad.length ? 1 : 0);
