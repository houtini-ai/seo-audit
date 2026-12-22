// Provenance: reports name the Software that made them. The A4 HTML carries <meta name="generator">,
// and stampPdfInfo sets a PDF's Creator by appending an incremental update, keeping the old Info
// entries and touching none of the original bytes. Unreadable PDFs come back null (left as they were).
// Run: npm run build:server && node scripts/probe-provenance.mjs
import { stampPdfInfo } from '../dist/core/pdfInfo.js';
import { generatorString } from '../dist/core/provenance.js';
import { buildPrintReport } from '../dist/core/printReport.js';
import { pdfFromHtml, RendererUnavailableError } from '../dist/core/render.js';
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name} :: ${detail}`); } };

// A minimal PDF laid out the way Chromium (Skia) writes one: Info as object 1, a classic xref table.
function skiaLikePdf(infoDict = '<</Title (a \\(nested\\) (title))\n/Creator (Chromium)\n/Producer (Skia/PDF m158)>>') {
  const objs = [
    `1 0 obj\n${infoDict}\nendobj\n`,
    '2 0 obj\n<</Type /Pages /Kids [3 0 R] /Count 1>>\nendobj\n',
    '3 0 obj\n<</Type /Page /Parent 2 0 R /MediaBox [0 0 595 842]>>\nendobj\n',
    '4 0 obj\n<</Type /Catalog /Pages 2 0 R>>\nendobj\n',
  ];
  let s = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offs = [];
  for (const o of objs) { offs.push(s.length); s += o; }
  const xref = s.length;
  s += `xref\n0 5\n0000000000 65535 f \n${offs.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  s += `trailer\n<</Size 5\n/Root 4 0 R\n/Info 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(s, 'latin1');
}
const hex = s => `<FEFF${[...s].map(c => c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')).join('')}>`;

const gen = generatorString('9.9.9');
check('the generator string names the product, version, owner and source', gen === 'SEO Audit Console 9.9.9 by Houtini Ltd (https://github.com/houtini-ai/seo-audit)', gen);
check('the version is left out when unknown', generatorString(null) === 'SEO Audit Console by Houtini Ltd (https://github.com/houtini-ai/seo-audit)', generatorString(null));

const orig = skiaLikePdf();
const out = stampPdfInfo(orig, { Creator: gen });
const text = out ? out.toString('latin1') : '';
check('a Chromium-style PDF is stamped', out !== null, 'returned null');
check('the original bytes are untouched (append only)', out && out.subarray(0, orig.length).equals(orig), 'prefix differs');
check('the new Info object carries the Creator as UTF-16 hex', text.includes(`/Creator ${hex(gen)}`), text.slice(orig.length));
check('Title (with nested parentheses) and Producer carry over', text.includes('/Title (a \\(nested\\) (title))') && text.includes('/Producer (Skia/PDF m158)'), text.slice(orig.length));
check('the old Creator is replaced, not duplicated', (text.slice(orig.length).match(/\/Creator/g) ?? []).length === 1, text.slice(orig.length));
const tr = /trailer\n<<([\s\S]*?)>>\nstartxref\n(\d+)\n%%EOF\n$/.exec(text);
check('the new trailer points at the new Info, the old xref and the same Root', tr && /\/Size 6\b/.test(tr[1]) && /\/Info 5 0 R/.test(tr[1]) && /\/Root 4 0 R/.test(tr[1]) && new RegExp(`/Prev ${orig.toString('latin1').match(/startxref\n(\d+)/)[1]}\\b`).test(tr[1]), tr?.[1]);
const xrefAt = tr ? Number(tr[2]) : -1;
const entry = /xref\n0 1\n0000000000 65535 f \n5 1\n(\d{10}) 00000 n \n/.exec(text.slice(xrefAt));
check('startxref and the xref entry hold exact byte offsets', text.startsWith('xref', xrefAt) && entry && text.startsWith('5 0 obj', Number(entry[1])), `${xrefAt} ${entry?.[1]}`);
const twice = stampPdfInfo(out, { Creator: 'Second' });
check('a stamped PDF can be stamped again', twice && twice.toString('latin1').includes(`/Creator ${hex('Second')}`) && twice.toString('latin1').includes('/Producer (Skia/PDF m158)'), 'second stamp failed');
check('non-ASCII text survives', stampPdfInfo(orig, { Title: 'münchen.de SEO report' })?.toString('latin1').includes(hex('münchen.de SEO report')), 'missing');

check('a PDF with a cross-reference stream is left alone', stampPdfInfo(Buffer.from('%PDF-1.7\n1 0 obj\n<</Type /XRef>>\nstream\nendstream\nendobj\nstartxref\n9\n%%EOF\n', 'latin1'), { Creator: 'x' }) === null, 'stamped');
check('an encrypted PDF is left alone', stampPdfInfo(Buffer.from(orig.toString('latin1').replace('/Info 1 0 R>>', '/Info 1 0 R\n/Encrypt 9 0 R>>'), 'latin1'), { Creator: 'x' }) === null, 'stamped');
check('an Info dictionary it cannot read is left alone', stampPdfInfo(skiaLikePdf('<</Title (unbalanced>>'), { Creator: 'x' }) === null, 'stamped');
check('junk is left alone', stampPdfInfo(Buffer.from('not a pdf'), { Creator: 'x' }) === null, 'stamped');

const data = { siteUrl: 'sc-domain:example.com' };
let html = '';
try { html = buildPrintReport({ data, portfolio: null, domain: 'example.com', version: '9.9.9' }); } catch (e) { html = `threw: ${e.message}`; }
check('the A4 report HTML carries the generator meta tag', html.includes(`<meta name="generator" content="${gen}">`), html.slice(0, 400));

// Every source file opens with the licence header, so a new file can't ship without it.
const srcDir = new URL('../src/', import.meta.url);
const bare = readdirSync(srcDir, { recursive: true }).map(f => String(f).replace(/\\/g, '/'))
  .filter(f => /\.(ts|css|html)$/.test(f))
  .filter(f => !readFileSync(new URL(f, srcDir), 'utf8').slice(0, 600).includes('SPDX-License-Identifier: LicenseRef-Houtini-SUL-1.0'));
check('every .ts, .css and .html file under src/ has the licence header', bare.length === 0, bare.join(', '));

// End to end through real Chromium, when the optional browser is installed (skipped otherwise).
const dir = mkdtempSync(path.join(tmpdir(), 'sac-prov-'));
try {
  const file = path.join(dir, 'r.pdf');
  await pdfFromHtml(html, file, 'example.com SEO report', { Title: 'example.com SEO report', Creator: gen });
  const pdf = readFileSync(file).toString('latin1');
  check('a real Chromium PDF ends with the stamped Creator', pdf.includes(`/Creator ${hex(gen)}`) && /\/Prev \d+>>\nstartxref\n\d+\n%%EOF\n$/.test(pdf), pdf.slice(-300));
  console.log(`      (real PDF kept for inspection: ${process.env.KEEP_PDF ? file : 'set KEEP_PDF=1'})`);
} catch (e) {
  if (e instanceof RendererUnavailableError) console.log('  skip  real Chromium PDF (optional browser not installed)');
  else check('a real Chromium PDF is written', false, e.message);
} finally { if (!process.env.KEEP_PDF) rmSync(dir, { recursive: true, force: true }); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
