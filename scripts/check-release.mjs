// Before a release: the tag is this version, and so is every file that names one. `--notes` prints its changelog entry.
//   node scripts/check-release.mjs v1.8.4 [--notes]
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), read = f => readFileSync(path.join(root, f), 'utf8'), json = f => JSON.parse(read(f));
const tag = process.argv[2] ?? '', version = json('package.json').version, server = json('server.json'), wrong = [];
const is = (what, v) => { if (v !== version) wrong.push(`${what} says ${v}`); };
is('the tag', tag.replace(/^v/, '')); is('package-lock.json', json('package-lock.json').version); is('mcpb/manifest.json', json('mcpb/manifest.json').version); is('server.json', server.version); for (const p of server.packages ?? []) is('server.json, packages', p.version);
const notes = read('CHANGELOG.md').replace(/\r\n/g, '\n').split(`\n## [${version}]`)[1]?.split('\n').slice(1).join('\n').split('\n## [')[0].trim();
if (!notes) wrong.push(`CHANGELOG.md has no entry for ${version}`);
if (wrong.length) { console.error(`package.json is ${version}, but:\n- ${wrong.join('\n- ')}`); process.exit(1); }
console.log(process.argv.includes('--notes') ? notes : `${version}: the tag, the files and the changelog agree.`);
