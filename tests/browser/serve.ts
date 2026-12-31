import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { removeCopy } from '../shared/demo.mjs';

export interface Served { url: string; asked: string; site: string; stop: () => Promise<void> }
/** A dashboard of its own, on its own copy of the demo data. */
export function serve(args: string[] = []): Promise<Served> {
  return new Promise((ok, no) => {
    const child: ChildProcess = spawn(process.execPath, ['--import', pathToFileURL(path.join(import.meta.dirname, '../shared/no-network.mjs')).href, path.join(import.meta.dirname, 'server.mjs'), ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stderr!.on('data', d => { err += d; });
    child.stdout!.on('data', d => { out += d; const l = out.split('\n').find(x => x.startsWith('{')); if (l && out.endsWith('\n')) { const s = JSON.parse(l) as Served & { base: string }; ok({ ...s, stop: () => new Promise(done => { child.once('exit', () => { removeCopy(s.base); done(); }); child.stdin!.end(); }) }); } });
    child.on('exit', c => no(new Error(`the dashboard did not start (${c}):\n${err.slice(-3000)}`)));
  });
}
