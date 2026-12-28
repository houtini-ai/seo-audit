// "What to do next": reading an AI answer, whether the site's own passages answer a question, repeated
// follow-up searches, steady gaps, the queue and its order, AI winners and losers, and the fact checker's
// rules. Made-up site, stand-in models: no network, no key, no cost.
import { mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { factKinds, isForum, readAnswer, wrongMoney } from '../dist/core/aiAnswer.js';
import { AuditDatabase } from '../dist/core/AuditDatabase.js';
import { checkClaims, excerpt, geminiReader, isOfficial, refuse, volatileClaims } from '../dist/core/factCheck.js';
import { ensureSurfaceSchema } from '../dist/core/gscSurfaces.js';
import { dbPathFor } from '../dist/core/paths.js';
import { coreWords, nearestSearch, openIn, recurring, steadyGaps } from '../dist/core/research/aigaps.js';
import { aipages, moveOf } from '../dist/core/research/aipages.js';
import { bandOf, modelReady, OwnPassages } from '../dist/core/research/coverage.js';
import { facts, pagesToCheck, sourcesOf } from '../dist/core/research/facts.js';
import { shortTitle } from '../dist/core/research/base.js';
import { words } from '../dist/core/research/lists.js';
import { buildQueue, earns, next, notAQuestion, whyFell } from '../dist/core/research/next.js';
import { ResearchStore } from '../dist/core/research/store.js';

if (!process.env.PROBE_NEXT_DIR) {
  const d = mkdtempSync(path.join(os.tmpdir(), 'next-'));
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { stdio: 'inherit', env: { ...process.env, PROBE_NEXT_DIR: d } });
  rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  process.exit(r.status ?? 1);
}
let pass = 0, fail = 0;
const ok = (m, c, d = '') => { if (c) { pass++; console.log(`  ok  ${m}`); } else { fail++; console.log(`FAIL  ${m} ${typeof d === 'string' ? d : JSON.stringify(d)?.slice(0, 900)}`); } };
const err = async p => { try { await p; return ''; } catch (e) { return e.message; } };
globalThis.fetch = u => Promise.reject(new Error(`network: ${u}`));
const dir = process.env.PROBE_NEXT_DIR, site = 'sc-domain:myshoes.test', year = new Date().getUTCFullYear();
/** Scores a passage by the share of the question's words it holds. */
const score = async (q, l) => l.map(t => { const w = [...words(q)], p = words(t), n = w.filter(x => p.has(x)).length / Math.max(1, w.length); return n > 0.9 ? 5 : n >= 0.6 ? 1 : -5; });

// 1. Reading an AI answer.
{
  const R = [{ url: 'https://a.test/x', domain: 'a.test', title: `Shoe prices ${year - 3}` }, { url: 'https://www.reddit.com/r/run', domain: 'www.reddit.com', source: 'Reddit', title: 'Thread' }];
  const a = readAnswer(`## Cost
Most pairs cost between $90 and $160 at the big shops today.

Look for these things before you buy a pair:
- A pair weighs around 250 g and drops 8 mm from heel to toe.
- The foam lasts for about 500 miles on ordinary roads. [[1]](https://a.test/x)

\`\`\`
npm install shoes-and-more-shoes-and-more-shoes@3.1.0
\`\`\`
YouTube · Runner Jane 1.2K views · 3 months ago and more of the caption
If you share the following I can suggest a pair for you:
- Your weight in kilograms, and how far you run in a week
`, R);
  ok('statements carry their heading, and code, captions and chat are left out', a.statements.length === 4 && a.statements.every(s => s.heading === 'Cost') && !a.statements.some(s => /npm|views|kilograms|suggest/.test(s.text)), a.statements);
  ok("a list's sources stand for every point in it, and for nothing before it", a.statements[0].cites.length === 0 && a.statements.slice(1).every(s => s.cites.join() === '0'), a.statements);
  ok('a source shows the latest year in its title, and none is null', a.sources[0].year === year - 3 && a.sources[1].year === null, a.sources);
  ok('figures that change are told from plain words', factKinds('It costs $149.').includes('price') && factKinds('LM Studio 0.4.30 is out').includes('version') && factKinds('Nothing here changes.').length === 0);
  ok('a size is an amount, not a version', factKinds('The process took 3.6 GB at once').join() === 'amount' && factKinds('That is 0.5-0.6 GB a session, and 2.8 GB for all five').join() === 'amount');
  ok('a forum is told by its host, never by part of a name', isForum('old.reddit.com') && isForum('community.adobe.com') && !isForum('netflix.com') && !isForum(null));
  const m = t => ({ statements: [{ heading: '', text: t, cites: [] }], sources: [] });
  ok('prices in the wrong money are a gap; right money, no price or a shared sign are not', wrongMoney(m('It costs £90'), 2840)?.want === 'dollars' && !wrongMoney(m('It costs $90'), 2840) && !wrongMoney(m('It is cheap'), 2840) && !wrongMoney(m('It costs £90'), 2036));

  const page = { questions: [{ question: 'Can I wash them?' }, { question: 'What do pairs cost at shops?' }], organic: [{ position: 4, host: 'myshoes.test' }], ai: { repaired: false } };
  const o = { locationCode: 2840, domain: 'myshoes.test', brands: ['My Shoes'], keyword: 'k', answers: score };
  const f = await openIn(page, a, o), t = x => f.filter(y => y.type === x);
  ok('a question is a gap only when no statement is about it', t('question').map(x => x.text).join() === 'Can I wash them?', t('question'));
  ok('a figure with no source is a gap, one with a source is not', t('source').length === 1 && /\$90/.test(t('source')[0].text), t('source'));
  ok('an old source behind a changing figure is a gap', t('old').length === 1);
  ok('ranking without being a source is a gap', t('missing').length === 1);
  const named = { ...a, sources: [...a.sources, { host: null, name: 'My Shoes', url: null, title: '', year: null }] }, unknown = { ...a, sources: [...a.sources, { host: null, name: null, url: null, title: '', year: null }] };
  ok('a source shown only by our name is us, and one with no name settles nothing', !(await openIn(page, named, o)).some(x => x.type === 'missing') && !(await openIn(page, unknown, o)).some(x => x.type === 'missing'));
  const g = steadyGaps([[{ type: 'source', key: 'most pairs cost between $90 and $160 today', text: 'x', detail: '' }], [{ type: 'source', key: 'today most pairs cost between $90 and $170', text: 'y', detail: '' }, { type: 'question', key: 'q', text: 'q', detail: '' }]]);
  ok('a reworded gap counts as the same one; a gap seen once stays at one', g[0].seen === 2 && g.length === 2 && g[1].seen === 1, g);
}

// 2. What ChatGPT looks up.
{
  const asked = [1, 2, 3].map(run => ({ prompt: 'best shoes for flat feet', run, hosts: [], searches: [['how often to replace running shoes'], ['replace running shoes how often official guide'], ['ghost lacing patents']][run - 1] })).concat([{ prompt: 'best shoes for flat feet', run: 1, hosts: [], searches: ['best shoes flat feet 2026'] }]);
  const r = recurring(asked), top = r.find(x => /replace/.test(x.query));
  ok('the same search worded twice is one, and is steady', top.runs === 2 && top.steady && top.variants.length === 2 && !top.same, r);
  ok('a search seen once is not steady, and repeating the question is marked', !r.find(x => /ghost/.test(x.query)).steady && r.find(x => /flat/.test(x.query)).same);
  ok('words that only steer a machine are dropped, unless nothing is left', !coreWords('shoes official docs').has('official') && coreWords('official documentation').size > 0);
  const s = ['running shoes', 'how often replace running shoes', 'replace running shoes laces', 'shoes'].map((query, i) => ({ query, w: words(query), n: 100 - i }));
  ok('the nearest search has only words of the machine\'s, and enough of them', nearestSearch(top.core, s) === 'how often replace running shoes' && nearestSearch(words('running shoes for flat feet at night'), s) === null && nearestSearch(words('running shoes'), s) === 'running shoes', nearestSearch(top.core, s));
}

// 3. A made-up site.
const day = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10), U = p => `https://myshoes.test${p}`;
{
  const a = new AuditDatabase(dbPathFor(dir, site)); a.upsertProperty(site, 'apex');
  a.db.prepare(`UPDATE property_meta SET last_synced_at = datetime('now')`).run();
  a.db.prepare(`INSERT INTO crawl_metadata (crawl_id, base_url, base_domain, status) VALUES ('c', 'https://myshoes.test', 'myshoes.test', 'completed')`).run();
  const page = a.db.prepare(`INSERT INTO pages (crawl_id, url, url_key, status_code, indexable, is_internal, title, h1, body_chunks, json_ld) VALUES ('c', ?, ?, 200, ?, 1, ?, ?, ?, ?)`);
  const add = (p, title, chunks, dated = null, idx = 1) => page.run(U(p), U(p), idx, title, title, JSON.stringify(chunks), dated ? JSON.stringify([JSON.stringify({ '@type': 'Article', dateModified: dated })]) : null);
  add('/trail', 'Trail running shoes', [{ heading: 'Grip', text: 'Trail running shoes have deep lugs that hold on to mud and loose stones.' }, { heading: 'Cost', text: 'The Acme Trail 3 costs $149 from the maker. I wore mine for 300 miles.' }], '2024-01-10');
  add('/care', 'Looking after shoes', [{ heading: 'Drying', text: 'Dry running shoes slowly, away from a heater, or the glue will crack.' }]);
  add('/black-friday-shoes', 'Black Friday shoes', [{ heading: 'x', text: 'Deals on shoes for one week in November only.' }]);
  add('/hidden', 'Hidden', [{ heading: 'x', text: 'The hidden page costs $1,000 and nobody can find it in a search.' }], null, 0);
  const g = a.db.prepare(`INSERT INTO search_analytics (date, query, page, page_key, clicks, impressions, ctr, position, country, device) VALUES (?, ?, ?, ?, ?, ?, 0.1, ?, NULL, NULL)`), tot = a.db.prepare(`INSERT INTO gsc_page_totals (date, page, page_key, clicks, impressions, position) VALUES (?, ?, ?, ?, ?, ?)`);
  for (let d = 3; d < 63; d++) {
    const late = d < 31, row = (q, p, c, i, pos) => g.run(day(d), q, U(p), U(p), c, i, pos);
    row('black friday shoes', '/black-friday-shoes', late ? 0 : 9, 100, late ? 20 : 4); tot.run(day(d), U('/black-friday-shoes'), U('/black-friday-shoes'), late ? 0 : 9, 100, late ? 20 : 4);
    row('trail running shoes', '/trail', late ? 2 : 9, 100, late ? 9 : 4);   // lost its place
    row('drying running shoes heater', '/care', 1, 40, 6);                   // answered already
    row('resole running shoes yourself', '/care', 0, 60, 14);                // shown, not answered
    row('myshoes official website', '/care', 0, 900, 12);                    // looking for a site
    tot.run(day(d), U('/trail'), U('/trail'), late ? 2 : 9, 100, late ? 9 : 4); tot.run(day(d), U('/care'), U('/care'), 1, 1000, 9);
  }
  ensureSurfaceSchema(a.db);
  const ai = a.db.prepare(`INSERT INTO gsc_surface_totals (surface, date, page, page_key, clicks, impressions) VALUES ('ai_web', ?, ?, ?, ?, ?)`);
  for (let d = 3; d < 63; d++) { ai.run(day(d), U('/trail'), U('/trail'), 1, d < 31 ? 10 : 40); ai.run(day(d), U('/care'), U('/care'), 0, d < 31 ? 30 : 10); ai.run(day(d), U('/tiny'), U('/tiny'), 0, d < 31 ? 1 : 0); }
  a.db.prepare(`INSERT INTO links (crawl_id, source_url, source_key, target_url, target_key, is_internal, placement) VALUES ('c', ?, ?, ?, ?, 0, ?)`);
  const cols = a.db.prepare('PRAGMA table_info(links)').all().map(c => c.name);
  const link = (t, placement = 'body') => a.db.prepare(`INSERT INTO links (${cols.includes('crawl_id') ? 'crawl_id, ' : ''}source_url, source_key, target_url, target_key, is_internal, placement) VALUES (${cols.includes('crawl_id') ? `'c', ` : ''}?, ?, ?, ?, 0, ?)`).run(U('/trail'), U('/trail'), t, t, placement);
  link('https://www.runningworld.test/acme-trail-3-review'); link('https://acme.test/trail-3'); link('https://www.reddit.com/r/running/1'); link('https://www.amazon.co.uk/dp/1');
  link('https://chatgpt.com/?q=Summarise%20https%3A%2F%2Fmyshoes.test%2Ftrail'); link('https://github.com/myshoes/tools'); link('https://acme.test/'); link('https://maker.test/spec', 'footer'); link('https://bad.test/?q=%FF%zz');
  a.close();
}

// 4. Does the site answer it?
{
  const a = new AuditDatabase(dbPathFor(dir, site));
  try {
    const own = new OwnPassages(a, score);
    ok('only pages that can rank are read', own.size === 3 && !own.has(U('/hidden')));
    const y = await own.best('drying running shoes heater'), n = await own.best('resole running shoes yourself');
    ok('the best passage names its page and heading', y.state === 'yes' && y.page === U('/care') && y.heading === 'Drying', y);
    ok('a search no passage is about is not answered', n.state === 'no', n);
    { const q = await own.best('quantum physics lecture'); ok('a search nothing comes near is not answered, and no page is named for it', q?.state === 'no' && q.page === null && q.score === null, q); }
    ok('the bands are the audit\'s', bandOf(3) === 'yes' && bandOf(0) === 'partly' && bandOf(-0.1) === 'no');
    ok('a model that will not load stops the run before anything is paid', /could not be loaded/.test(await err(modelReady(async () => { throw new Error('offline'); }))) && await err(modelReady(score)) === '');
    const p = pagesToCheck(a);
    ok('pages to check hold a fact that changes, and what the writer did is left out', p.length === 1 && p[0].page === U('/trail') && p[0].claims.length === 1 && p[0].claims[0].kinds.includes('price') && p[0].dated === '2024-01-10', p);
    const s = sourcesOf(a, U('/trail'), 'myshoes.test', 'The Acme Trail 3 costs $149');
    ok("sources: the maker's first; no forum, shop, share button, home page, footer or account of the site's own", s[0] === 'https://acme.test/trail-3' && s.includes('https://www.runningworld.test/acme-trail-3-review') && !s.some(u => /reddit|amazon|chatgpt|github|maker|acme\.test\/$/.test(u)), s);
  } finally { a.close(); }
}

// 5. The queue.
ok('a title loses the site name, and is never cut inside a bracket', shortTitle('Best wheels - My Shoes') === 'Best wheels' && shortTitle('Best wheels (2026 - tested)') === 'Best wheels (2026 - tested)');
const store = new ResearchStore(dir), gap = o => ({ kind: 'ai', query: 'trail running shoes', what: 'W', why: 'Y', page: U('/care'), volume: 1000, seen: 2, of: 3, state: null, needs: null, ...o });
{
  ok('a place lost is work for the page; fewer searches or fewer clicks are not', whyFell({ impressions: 100, position: 9 }, { impressions: 100, position: 4 }).content && !whyFell({ impressions: 50, position: 4 }, { impressions: 100, position: 4 }).content && !whyFell({ impressions: 100, position: 4.2 }, { impressions: 100, position: 4 }).content);
  ok('looking for a site or giving an order is not a question to answer', ['myshoes official website', 'shoes', 'write me a long essay about running shoes and socks'].every(notAQuestion) && !['resole running shoes yourself', 'use of running shoes'].some(notAQuestion));
  ok('the estimate is scaled down to what the site earns, never up', earns([{ impressions: 1000, clicks: 1, position: 1 }]) < 0.05 && earns([{ impressions: 10, clicks: 10, position: 30 }]) === 1 && earns([]) === 1);
  store.saveGaps(site, 'aigaps', 'k', [gap({ what: 'Fill it' }), gap({ query: 'other', what: 'Prove it', needs: 'Your own test' })]);
  store.saveGaps(site, 'followups', 'k', [gap({ kind: 'followup', what: 'Unmeasured', volume: null })]);
  store.saveGaps(site, 'facts', U('/trail'), [gap({ kind: 'fact', what: 'Correct a fact', page: U('/trail'), volume: null, seen: 1, of: 1 })]);
  const q = await buildQueue(dir, site, store, { score }), all = [...q.rows, ...q.small], find = r => all.find(x => r.test(x.what));
  ok('update: the page that lost its place, with both figures as evidence', find(/^Bring "Trail running shoes"/)?.type === 'Update' && /clicks, then/.test(find(/^Bring/).evidence), all.map(r => r.what));
  ok('a page about a time of year is not called out of date after it', !all.some(r => r.page === U('/black-friday-shoes') && r.type === 'Update') && q.left.some(l => /time of year/.test(l.why)), q.left);
  ok('extend: shown for a search that nothing on the page answers', find(/resole running shoes yourself/)?.type === 'Extend' && find(/resole/).page === U('/care'));
  ok('nothing is suggested for a search already answered, or for finding a site', !all.some(r => /heater|official/.test(r.what)), all.map(r => r.what));
  ok('an AI gap joins the queue; one that needs evidence waits', find(/Fill it/)?.type === 'Fill an AI gap' && !find(/Prove it/) && q.waiting.some(w => w.what === 'Prove it' && w.needs === 'Your own test'), q.waiting);
  ok('a wrong fact is an update worth a share of the page\'s clicks', find(/Correct a fact/)?.type === 'Update' && Math.abs(find(/Correct a fact/).clicks - 5.6) < 0.01 && /Facts to check/.test(find(/Correct a fact/).from), find(/Correct a fact/));
  ok('no search volume is not measured, never zero, and goes last', find(/Unmeasured/).clicks === null && find(/Unmeasured/).score === null && q.rows.at(-1).what === 'Unmeasured');
  ok('best return for the time first, and under a click a month is small', q.rows.filter(r => r.score != null).every((r, i, l) => !i || l[i - 1].score >= r.score) && q.small.every(r => r.clicks < 1) && q.rows.every(r => r.clicks == null || r.clicks >= 1));
  store.saveGaps(site, 'facts', U('/trail'), []);
  ok('a check that finds nothing wrong takes the old job away', !(await buildQueue(dir, site, store, { score })).rows.some(r => /Correct a fact/.test(r.what)));
  const v = await next.run({ siteUrl: site, locationCode: 2840 }, { dataDir: dir, store, score, say() {} });
  ok('the screen: every row fits its columns, and the first job is the first sentence', v.tables.every(t => t.rows.every(r => r.length === t.columns.length)) && /^Start here: /.test(v.verdict), v.verdict);
  ok('no tool names and no long dashes on the screen', !/—|–|run_audit|sync_gsc|start_crawl/.test(JSON.stringify([v.verdict, v.notes, v.tables.map(t => [t.label, t.about, t.columns])])));
}

// 6. AI winners and losers.
{
  ok('a move needs enough views and a fifth of change', moveOf({ aiImpressions: 300, prevAiImpressions: 200 }) === 'Up' && moveOf({ aiImpressions: 100, prevAiImpressions: 200 }) === 'Down' && moveOf({ aiImpressions: 210, prevAiImpressions: 200 }) === 'About the same' && moveOf({ aiImpressions: 40, prevAiImpressions: 1 }) === 'Too few to say' && moveOf({ aiImpressions: 200, prevAiImpressions: 0 }) === 'New' && moveOf({ aiImpressions: 200, prevAiImpressions: null }) === null);
  const v = await aipages.run({ siteUrl: site, locationCode: 2840 }, { dataDir: dir, store, score, say() {} }), t = v.tables[0], row = p => t.rows.find(r => r[0] === U(p));
  ok('up, down and too few, each with both figures', row('/care')[1] === 'Up' && row('/trail')[1] === 'Down' && row('/tiny')[1] === 'Too few to say' && row('/care')[2] === 840 && row('/care')[3] === 280, t.rows);
  ok('a losing page shows the job waiting for it', /Bring "Trail/.test(row('/trail').at(-1)), row('/trail'));
  ok('with no stored answers, citations are not measured', row('/care')[8] === null && v.facts.at(-1).value === null, v.facts);
  const none = 'sc-domain:empty.test'; { const a = new AuditDatabase(dbPathFor(dir, none)); a.upsertProperty(none, 'apex'); a.close(); }
  ok('a site with no AI figures says how to get them', /free/.test(await err(aipages.run({ siteUrl: none, locationCode: 2840 }, { dataDir: dir, store, score, say() {} }))));
}

// 7. The fact checker's rules.
{
  const C = volatileClaims([{ heading: 'Cost', text: "The Acme Trail 3 costs $149 from the maker. I paid $120 for mine last year. We've measured 250 g on our scale. Is it worth $149 to you now? The best shoe is probably this one here." }, { heading: 'Fit', text: 'The Acme Trail 3 supports wide insoles in every size.' }]);
  ok('claims: a figure or a named support; no first person, question or opinion', C.length === 2 && C[0].kinds.join() === 'price' && C[1].kinds.join() === 'compatibility', C);
  const page = { title: 'Acme Trail 3 review', domain: 'myshoes.test' }, S = (host, text, title = 'Acme Trail 3') => ({ url: `https://${host}/p`, host, title, text: `${text} ${'Other words about the shoe. '.repeat(6)}` });
  const maker = S('acme.test', 'The Acme Trail 3 now costs $169 in every colour.'), shopA = S('runner.test', 'The Acme Trail 3 now costs $169 at most shops.'), shopB = S('jogger.test', 'We found that the Acme Trail 3 costs $169 this month.');
  const f = (o = {}) => ({ claim: 1, subject: 'Acme Trail 3', relation: 'superseded', source: 1, quote: 'Acme Trail 3 now costs $169', correct_value: '$169', ...o });
  const why = (o, s = [maker]) => refuse(f(o), page, C, s);
  ok('a finding with its quote in the source stands', why({}) === null, String(why({})));
  ok('a made-up quote is refused', /not in the source/.test(why({ quote: 'Acme Trail 3 was cut to $99' })));
  ok('another model is refused, on either side', /claim does not name/.test(why({ subject: 'Acme Trail 4' })) && /source does not name/.test(why({ quote: 'this one now costs $169' }, [S('acme.test', 'The Acme Trail 4 is here: this one now costs $169.', 'Acme Trail 4')])));
  ok('the site itself and a forum are never a source', /own site or a forum/.test(why({}, [S('myshoes.test', 'The Acme Trail 3 now costs $169')])) && /own site or a forum/.test(why({}, [S('old.reddit.com', 'The Acme Trail 3 now costs $169')])));
  ok('a value missing from the quote, or already on the page, is refused', /not in the quote/.test(why({ correct_value: '$179' })) && /already gives/.test(why({ quote: 'Acme Trail 3 now costs $169', correct_value: '$149' }, [S('acme.test', 'The Acme Trail 3 now costs $169')]) ?? '') === false && /already gives/.test(refuse(f({ quote: 'Acme Trail 3 costs $149.00', correct_value: '$149.00' }), page, C, [S('acme.test', 'The Acme Trail 3 costs $149.00')])));
  ok('an answer in the wrong shape is refused, not trusted', /shape/.test(why({ quote: null })) && /shape/.test(why({ relation: 'guilty' })) && /not given/.test(why({ claim: 9 })) && /shape/.test(refuse(null, page, C, [maker])));
  ok("the maker's site is told by whole words", isOfficial('lmstudio.ai', 'LM Studio 0.4') && isOfficial('www.acme.co.uk', 'Acme Trail 3') && !isOfficial('purepc.pl', 'Pure 3.10') && !isOfficial('acmeshop.test', 'Acme Trail 3'));
  const read = (findings, both = false) => { let n = 0; return Object.assign(async p => (n++ === 0 ? { findings } : { same_subject: true, both_can_be_true: typeof both === 'function' ? both(p) : both, reason: '' }), { count: () => n }); };
  const run = (l, s, both) => checkClaims(read(l, both), page, C, s, '2026-12-22');
  const v = async (...a) => (await run(...a)).verdicts[0];
  const one = await v([f()], [maker]);
  ok("the maker's word is enough: out of date, with its quote", one.state === 'Out of date' && one.value === '$169' && /169/.test(one.quote) && one.source === maker.url, one);
  ok('one other site is not enough, two that agree are', (await v([f()], [shopA])).state === 'Could not check' && (await v([f(), f({ source: 2, quote: 'Acme Trail 3 costs $169 this month' })], [shopA, shopB])).state === 'Out of date');
  ok('two that give different values settle nothing', (await v([f(), f({ source: 2, quote: 'Acme Trail 3 costs $159 this', correct_value: '$159' })], [shopA, S('jogger.test', 'The Acme Trail 3 costs $159 this month.')])).state === 'Could not check');
  ok('when a second reading says both can be true, nothing is called wrong', (await v([f()], [maker], true)).state === 'Could not check');
  ok('sources that disagree with each other settle nothing', (await v([f(), f({ source: 2, relation: 'agrees', quote: 'Acme Trail 3 costs $149 here', correct_value: '' })], [maker, S('runner.test', 'The Acme Trail 3 costs $149 here.')])).state === 'Could not check');
  ok('with no figure against a figure it is only "may be wrong"', (await run([f({ claim: 2, relation: 'contradicts', quote: 'Acme Trail 3 does not take wide insoles', correct_value: 'It does not take wide insoles' })], [S('acme.test', 'The Acme Trail 3 does not take wide insoles.')])).verdicts[1].state === 'May be wrong');
  ok('silence is "could not check", never agreement', (await v([], [maker])).state === 'Could not check' && (await v([], [])).why === 'No source could be read.');
  const e = excerpt(`${'padding words '.repeat(400)}Acme Trail 3 costs $169.${' more padding'.repeat(400)}`, C, 2400);
  ok('a long source is cut to the parts that share words with the claims', e.length < 2500 && /costs \$169/.test(e) && e.includes('[...]'), e.length);

  // With the user's own key: the documented request, no search tool, and its errors in plain words.
  let sent; const reply = (status, body) => async (u, i) => { sent = { u, i, b: JSON.parse(i.body) }; return new Response(JSON.stringify(body), { status }); };
  const got = await geminiReader('KEY', reply(200, { candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: '{"a":1}' }] } }] }))('P', { type: 'object' });
  ok('Gemini: key in the header and never in the address, a schema, and no search tool', got.a === 1 && sent.i.headers['x-goog-api-key'] === 'KEY' && !sent.u.includes('KEY') && !('tools' in sent.b) && sent.b.generationConfig.responseFormat.text.schema.type === 'object', sent);
  ok('Gemini: a used-up limit, a refused key and a cut-off answer are said plainly', /limit/.test(await err(geminiReader('K', reply(429, {}))('p', {}))) && /GEMINI_API_KEY/.test(await err(geminiReader('K', reply(403, {}))('p', {}))) && /could not be read/.test(await err(geminiReader('K', reply(200, { candidates: [{ content: { parts: [{ text: '{"a":' }] } }] }))('p', {}))));

  // The screen.
  let today = 'The Acme Trail 3 costs $149 from the maker. I wore mine for 300 miles.';
  const ctx = { dataDir: dir, store, score, say() {}, visitOwn: async u => ({ url: u, status: 200, type: 'text/html', text: `<html><body><main><h2>Cost</h2><p>${today}</p></main></body></html>` }), reader: read([f()]), readPage: async u => { if (!/acme/.test(u)) throw new Error('404'); return { title: 'Acme Trail 3', content: maker.text }; } }, ask = pages => ({ siteUrl: site, locationCode: 2840, country: 'US', pages });
  const list = await facts.run(ask('0'), { ...ctx, reader: null, readPage: () => { throw new Error('no fetch'); } });
  ok('listing needs no key and fetches nothing', list.facts[1].value === 1 && list.tables[0].id === 'pages');
  ok('checking without a key says what to do', /GEMINI_API_KEY/.test(await err(facts.run(ask('3'), { ...ctx, reader: null }))));
  const done = await facts.run(ask('3'), ctx);
  ok('checking shows both quotes and the source, and the correction joins the queue', done.tables[0].rows[0][0] === 'Out of date' && done.tables[0].rows[0][4] === 'https://acme.test/trail-3' && done.tables.every(t => t.rows.every(r => r.length === t.columns.length)) && (await buildQueue(dir, site, store, { score })).rows.some(r => /Correct a fact on "Acme|Correct a fact on "Trail/.test(r.what)), done.tables[0].rows);
  const shut = await facts.run(ask('3'), { ...ctx, reader: read([f()]), visitOwn: () => Promise.reject(new Error('no')) }); ok('a page that cannot be read again is never called wrong on old words', shut.tables[0].rows[0][0] === 'May be wrong' && shut.facts[3].value === 0 && /could not be read again/.test(shut.tables[0].rows[0][6]) && (await buildQueue(dir, site, store, { score })).rows.some(r => /Correct a fact/.test(r.what)), shut.tables[0].rows);
  today = 'The Acme Trail 3 costs $169 from the maker.'; const put = await facts.run(ask('3'), { ...ctx, reader: read([f()]) }); ok('a sentence already corrected since the crawl is left out, and said', put.tables[0].rows.length === 0 && put.notes.some(n => /^1 fact was left out: your page has changed/.test(n)), [put.tables[0].rows, put.notes]);
}
store.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
