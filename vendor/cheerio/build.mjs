// Builds cheerio into the program: one file, from the exact versions in package-lock.json, with the parts that
// cheerio 1.2.0 itself still asks for in versions with known faults replaced ("overrides" in package.json; those
// would not reach a user's own install, a built-in copy does). Run by every build; nothing it writes is committed.
//   src/vendor/cheerio.js            for the unit tests, which read src/
//   dist/vendor/cheerio.js           the one that ships, with
//   dist/vendor/cheerio.versions.json   what is in it (tests/install/built-in.mjs checks these for advisories)
//   dist/vendor/cheerio.licences.txt    and every notice
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../..');
const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages;
const r = await build({
  absWorkingDir: root, entryPoints: [path.join(here, 'entry.mjs')], bundle: true, platform: 'node', format: 'esm', target: 'node22', write: false, metafile: true, legalComments: 'none', logLevel: 'error',
  banner: { js: '// Cheerio and the packages it needs, built into one file. What and which: cheerio.versions.json. Notices: cheerio.licences.txt.' },
  plugins: [{ name: 'domutils', setup: b => b.onResolve({ filter: /^domutils$/ }, a => (/[\\/]node_modules[\\/](cheerio|cheerio-select|css-select)[\\/]/.test(a.importer) ? { path: path.join(here, 'domutils.mjs') } : undefined)) }],
});
const at = new Set(Object.keys(r.metafile.inputs).map(f => /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(f.replace(/\\/g, '/'))?.[1]).filter(Boolean));
const parts = [...at].sort().map(dir => {
  const p = JSON.parse(readFileSync(path.join(root, dir, 'package.json'), 'utf8')), locked = lock[dir]?.version;
  if (p.version !== locked) throw new Error(`${dir} is ${p.version}, but package-lock.json says ${locked}: run npm ci.`);
  const own = readdirSync(path.join(root, dir)).find(f => /^licen[cs]e/i.test(f)), kept = path.join(here, 'notices', `${p.name}.txt`), notice = own ? path.join(root, dir, own) : existsSync(kept) ? kept : null;
  if (!notice) throw new Error(`${p.name} ${p.version} has no licence file to pass on.`);
  return { name: p.name, version: p.version, licence: p.license, notice: readFileSync(notice, 'utf8').trim() };
});
const outside = Object.values(r.metafile.outputs)[0].imports.filter(i => i.external && !/^(node:|buffer$|stream$|util$)/.test(i.path));
if (outside.length) throw new Error(`The built file still needs ${outside.map(i => i.path).join(', ')}.`);
const put = (f, text) => { mkdirSync(path.dirname(f), { recursive: true }); if (!existsSync(f) || readFileSync(f, 'utf8') !== text) writeFileSync(f, text); };
const js = r.outputFiles[0].text, out = path.join(root, 'dist/vendor');
put(path.join(root, 'src/vendor/cheerio.js'), js); put(path.join(out, 'cheerio.js'), js);
put(path.join(out, 'cheerio.versions.json'), `${JSON.stringify(Object.fromEntries(parts.map(p => [p.name, p.version])), null, 2)}\n`);
put(path.join(out, 'cheerio.licences.txt'), `cheerio.js holds code from these packages, under their own licences.\n\n${parts.map(p => `${'='.repeat(70)}\n${p.name} ${p.version} (${p.licence})\n${'='.repeat(70)}\n\n${p.notice}\n`).join('\n')}`);
