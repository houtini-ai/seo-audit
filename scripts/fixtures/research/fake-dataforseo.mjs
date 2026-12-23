// A stand-in for DataForSEO: MADE-UP figures in the documented response shapes (docs.dataforseo.com,
// checked 22 Dec 2026), so Research can be probed and shown with no account, no network and no cost.
// It refuses any request field the docs don't list for that endpoint, as the real service does.
const LABS = '/v3/dataforseo_labs/google/';
const PLACE = ['location_code', 'language_code'];
const FIELDS = {
  [`${LABS}keyword_overview/live`]: ['keywords', ...PLACE],
  [`${LABS}keyword_suggestions/live`]: ['keyword', ...PLACE, 'include_seed_keyword', 'filters', 'order_by', 'limit'],
  [`${LABS}keyword_ideas/live`]: ['keywords', ...PLACE, 'filters', 'limit'],
  [`${LABS}domain_intersection/live`]: ['target1', 'target2', 'intersections', ...PLACE, 'item_types', 'filters', 'order_by', 'limit'],
  [`${LABS}domain_rank_overview/live`]: ['target', ...PLACE],
  [`${LABS}ranked_keywords/live`]: ['target', ...PLACE, 'limit', 'order_by', 'item_types'],
  [`${LABS}competitors_domain/live`]: ['target', ...PLACE, 'limit', 'exclude_top_domains'],
  [`${LABS}relevant_pages/live`]: ['target', ...PLACE, 'limit', 'order_by', 'item_types'],
  '/v3/serp/google/organic/live/advanced': ['keyword', ...PLACE, 'depth', 'resolve_poisoned_results', 'load_async_ai_overview', 'people_also_ask_click_depth'],
  '/v3/serp/youtube/organic/live/advanced': ['keyword', ...PLACE, 'block_depth'],
  '/v3/serp/google/news/live/advanced': ['keyword', ...PLACE, 'depth'],
  '/v3/backlinks/domain_intersection/live': ['targets', 'order_by', 'limit', 'backlinks_status_type', 'exclude_targets'],
  '/v3/keywords_data/google_trends/explore/live': ['keywords', ...PLACE, 'type', 'time_range', 'item_types'],
  '/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced': ['keyword', ...PLACE, 'force_web_search'],
  '/v3/backlinks/referring_domains/live': ['target', 'limit', 'order_by', 'filters', 'backlinks_status_type', 'exclude_internal_backlinks'],
  '/v3/backlinks/backlinks/live': ['target', 'mode', 'limit', 'backlinks_status_type', 'rank_scale', 'filters', 'order_by'],
  '/v3/backlinks/domain_pages/live': ['target', 'limit', 'rank_scale', 'order_by', 'filters'],
  '/v3/content_analysis/search/live': ['keyword', 'search_mode', 'limit', 'rank_scale', 'filters', 'order_by'],
  '/v3/backlinks/bulk_ranks/live': ['targets', 'rank_scale'],
  '/v3/backlinks/bulk_referring_domains/live': ['targets'],
  '/v3/backlinks/summary/live': ['target', 'internal_list_limit', 'backlinks_status_type'],
};
const hash = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const pick = (s, a) => a[hash(s) % a.length];
const MODS = ['best', 'cheap', 'trail', 'womens', 'mens', 'wide', 'waterproof', 'kids', 'lightweight', 'cushioned'];
const TAILS = ['', 'for flat feet', 'for beginners', 'on sale', 'review', 'for marathon', 'size guide', 'with arch support'];
const ASK = ['how to choose', 'what are the best', 'how long do', 'are expensive', 'why do', 'which'];
const phrases = kw => MODS.flatMap(m => TAILS.map(t => `${m} ${kw} ${t}`.trim()));
const volume = k => [40, 110, 260, 590, 1300, 2900, 6600, 14800][hash(k) % 8];
export const kd = (k, o = {}) => ({
  se_type: 'google', keyword: k, location_code: 2840, language_code: 'en',
  keyword_info: { se_type: 'google', last_updated_time: '2026-12-01 00:00:00 +00:00', competition: 0.4, competition_level: 'MEDIUM', cpc: (hash(k) % 300) / 100, search_volume: volume(k), categories: [],
    monthly_searches: Array.from({ length: 12 }, (_, i) => ({ year: 2025 + (i > 0 ? 1 : 0), month: ((i + 11) % 12) + 1, search_volume: Math.round(volume(k) * (0.7 + 0.6 * Math.abs(Math.sin(i / 3)))) })), search_volume_trend: { monthly: 0, quarterly: 5, yearly: (hash(k) % 60) - 25 } },
  keyword_properties: { se_type: 'google', core_keyword: null, keyword_difficulty: hash(k) % 90 },
  search_intent_info: { se_type: 'google', main_intent: pick(k, ['informational', 'commercial', 'transactional']), foreign_intent: null },
  avg_backlinks_info: { referring_main_domains: 41.7 }, ...o,
});
const metrics = etv => ({ organic: { pos_1: 12, pos_2_3: 30, pos_4_10: 95, pos_11_20: 140, pos_21_30: 90, pos_31_40: 70, pos_41_50: 60, pos_51_60: 50, pos_61_70: 40, pos_71_80: 30, pos_81_90: 20, pos_91_100: 10, etv, count: 647, is_new: 10, is_up: 60, is_down: 40, is_lost: 8 }, paid: null });
const element = (domain, rank, url) => ({ se_type: 'google', type: 'organic', rank_group: rank, rank_absolute: rank + 1, domain, url: url ?? `https://${domain}/`, etv: 100 / rank });

/** Keywords fall into three families whose results pages overlap, so grouping has something to find. */
const family = k => (/trail|waterproof/.test(k) ? 'trail' : /how|what|why|guide|choose/.test(k) ? 'advice' : 'shop');
const redirect = n => `https://google.com/goto?url=${n}`;
const AI_TEXT = `Pick a shoe that matches the shape of your foot and the ground you run on. [[1]](https://www.runner.test/guide)

## What they cost

A good pair costs around $140 and lasts about 500 miles before the foam goes flat.

## Next

If you share your weight and weekly miles, I can suggest a model for you to look at.`;
export const serpItems = (k, depth = 10, clicks = 0) => [
  { type: 'ai_overview', rank_group: 1, rank_absolute: 1, asynchronous_ai_overview: false, items: [], markdown: AI_TEXT, references: [{ type: 'ai_overview_reference', domain: 'www.runner.test', url: 'https://www.runner.test/guide', title: 'Runner guide', source: 'Runner' }] },
  ...Array.from({ length: depth }, (_, i) => {
    const shared = i < 5, host = shared ? `${family(k)}-${i + 1}.test` : `only-${(hash(k) + i) % 9973}.test`;
    // As Google serves it since November 2026: most addresses hidden behind a redirect.
    return { type: 'organic', rank_group: i + 1, rank_absolute: i + 2, domain: 'google.com', url: redirect(i), breadcrumb: `https://www.${host} › page`, website_name: host, title: `${shared ? family(k) : k} result ${i + 1}`, checks: [] };
  }),
  { type: 'people_also_ask', rank_group: 1, rank_absolute: 4, items: [
    { type: 'people_also_ask_element', title: `How do I choose ${k}?`, seed_question: null }, { type: 'people_also_ask_element', title: `Are ${k} worth it?`, seed_question: null },
    ...(clicks ? [{ type: 'people_also_ask_element', title: `How long do ${k} last?`, seed_question: `How do I choose ${k}?` }, { type: 'people_also_ask_element', title: 'When should I replace them?', seed_question: `How long do ${k} last?` }] : []) ] },
  { type: 'related_searches', rank_group: 1, rank_absolute: 14, items: [`${k} near me`, `${k} brands`] },
  { type: 'video', rank_group: 1, rank_absolute: 15, items: [{ type: 'video_element', source: 'YouTube · My Shoes', title: `${k} tested`, url: 'https://www.youtube.com/watch?v=a' }, { type: 'video_element', source: 'YouTube · Someone Else', title: `${k} compared`, url: 'https://www.youtube.com/watch?v=b' }] },
  { type: 'popular_products', rank_group: 1, rank_absolute: 16, items: [{ type: 'popular_products_element', title: 'Shoe', seller: 'Big Shop', domain: 'www.google.com', url: 'https://www.google.com/search?ibp=oshop' }] },
];

/** `calls` records every request; `fail(endpoint, n)` makes the nth call to one fail. */
export function fakeDataForSeo(o = {}) {
  const calls = [];
  const answer = (path, b) => {
    const list = (items, extra = {}) => ({ items_count: items.length, items, ...extra });
    if (path.endsWith('keyword_overview/live')) return [list(b.keywords.filter(k => !/unknown/.test(k)).map(k => kd(k)))];
    if (path.endsWith('keyword_suggestions/live')) {
      const q = JSON.stringify(b.filters ?? '').includes('regex');
      const all = q ? ASK.flatMap(a => ['', 'women', 'men'].map(w => `${a} ${w ? w + ' ' : ''}${b.keyword}`)) : phrases(b.keyword);
      return [list(all.slice(0, b.limit).map(k => kd(k)), { total_count: q ? all.length : 4210 })];
    }
    if (path.endsWith('keyword_ideas/live')) return [list([...phrases(b.keywords[0]).slice(0, 5), ...['trainers', 'marathon training plan', 'gait analysis', 'running socks', 'sports insoles']].map(k => kd(k)), { total_count: 10 })];
    if (path === '/v3/backlinks/backlinks/live') {
      const l = (site, page, o = {}) => ({ type: 'backlink', domain_from: site, url_from: `https://${site}/${page}`, url_to: 'https://site.test/guide', anchor: 'the guide', dofollow: true, domain_from_rank: 40, backlink_spam_score: 3, page_from_status_code: 200, url_to_status_code: 200, first_seen: '2026-12-01 08:00:00 +00:00', last_seen: '2026-12-10 08:00:00 +00:00', ...o });
      if (b.target.startsWith('http')) return [list([l('fan.test', 'list'), l('spam.test', 'x', { backlink_spam_score: 90 }), l('dead.test', 'x', { page_from_status_code: 404 })])];
      return [b.backlinks_status_type === 'lost'
        ? list([l('took-off.test', 'a'), l('kept.test', 'a'), l('gone.test', 'a'), l('shut.test', 'a'), l('sold.test', 'a'), l('spam.test', 'a', { backlink_spam_score: 90 }), l('fixme.test', 'a', { url_to: 'https://site.test/old', url_to_status_code: 404 })], { total_count: 7 })
        : list([l('new.test', 'a'), l('new-nofollow.test', 'a', { dofollow: false }), l('spam2.test', 'a', { backlink_spam_score: 70 })], { total_count: 950 })];
    }
    if (path === '/v3/backlinks/domain_pages/live') {
      const p = (page, status, n, o = {}) => ({ type: 'backlinks_domain_page', page: `https://${b.target}${page}`, status_code: status, meta: status === 200 ? { title: `Page ${page}` } : null, page_summary: { referring_main_domains: n, referring_main_domains_nofollow: 1, backlinks_spam_score: 5, rank: 20, ...o } });
      return [list(b.filters ? [p('/boiler-care-guide', 404, 30), p('/tap-repair', 404, 12), p('/back-again', 404, 9), p('/sent-home', 404, 8), p('/zebra-facts', 410, 5)] : [p('/', 200, 200), p('/study', 200, 40), p('/boiler-care-guide', 404, 30), p('/none', 200, 0)])];
    }
    if (path === '/v3/content_analysis/search/live') return [list(['says', 'links', 'silent', 'other', 'shut'].map((n, i) => ({ type: 'content_analysis_search', url: `https://${n}.test/p`, main_domain: `${n}.test`, domain_rank: 50 - i, content_info: { main_title: `About ${n}`, date_published: '2026-11-02 00:00:00 +00:00' } })), { total_count: 640 })];
    if (path === '/v3/backlinks/referring_domains/live') return [list([['both.test', 600, 3], [`only-${b.target}`, 300, 0], ['spam.test', 900, 80]].map(([domain, rank, spam]) => ({ type: 'backlinks_referring_domain', domain, rank, backlinks: 2, backlinks_spam_score: spam, first_seen: '2026-12-01 10:00:00 +00:00' })), { total_count: 40 })];
    if (path === '/v3/backlinks/domain_intersection/live') return [list([['magazine.test', 2], ['only-one.test', 1], ['links-only.test', 2]].map(([target, n]) => ({ domain_intersection: Object.fromEntries(Object.keys(b.targets).slice(0, n).map(k => [k, { type: 'backlinks_domain_intersection', target, backlinks: 3 }])), summary: { intersections_count: n } })))];
    if (path.includes('youtube')) return [list(['Shoe Lab', 'Shoe Lab', `Once ${hash(b.keyword)}`].map((c, i) => ({ type: 'youtube_video', title: `${b.keyword} tested ${i}`, video_id: `v${hash(b.keyword + i)}`, channel_name: c, channel_url: `https://www.youtube.com/@${c.replace(/ /g, '')}`, views_count: 1000 * (i + 1), timestamp: '2026-12-01 10:00:00 +00:00' })))];
    if (path.includes('google/news')) return [list([{ type: 'news_search', title: `${b.keyword}: what changed`, url: 'https://www.magazine.test/news/1', domain: 'www.magazine.test', timestamp: '2026-12-02 10:00:00 +00:00' }, { type: 'top_stories', items: [{ type: 'top_stories_element', title: 'Another', url: 'https://paper.test/a', domain: 'paper.test', timestamp: null }] }])];
    if (path.endsWith('domain_intersection/live')) {
      const both = b.intersections, base = both ? ['running shoes', 'trail running shoes', 'running socks'] : ['marathon training plan', 'gait analysis', ...(b.target1 === 'rival-a.test' ? ['waterproof trail shoes'] : [])];
      return [list(base.map((k, i) => ({ se_type: 'google', keyword_data: kd(k), first_domain_serp_element: element(b.target1, i + 2), second_domain_serp_element: both ? element(b.target2, k === 'running socks' ? 1 : 15) : null })), { total_count: base.length })];
    }
    if (path.endsWith('domain_rank_overview/live')) return [list([{ se_type: 'google', location_code: b.location_code, language_code: b.language_code, metrics: metrics(18450.4) }])];
    if (path.endsWith('ranked_keywords/live')) return [list([...(b.item_types.includes('ai_overview_reference') ? ['best running shoes review', 'only cited shoes'].map(k => ({ se_type: 'google', keyword_data: kd(k, { serp_info: { serp_item_types: ['organic', 'ai_overview'] } }), ranked_serp_element: { serp_item: { ...element(b.target, 1), type: 'ai_overview_reference' } } })) : []), ...phrases('running shoes').slice(0, Math.min(b.limit, 60)).map((k, i) => ({ se_type: 'google', keyword_data: kd(k, { serp_info: { serp_item_types: ['organic', 'ai_overview', 'jobs', 'related_searches'] } }), ranked_serp_element: { serp_item: element(b.target, (i % 30) + 1, `https://www.${b.target}/${i % 3 ? 'shoes' : 'guides'}/p-${i % 12}`) } }))], { total_count: 647, metrics: metrics(18450.4) })];
    if (path.endsWith('competitors_domain/live')) return [list([[b.target, 647], ['rival-a.test', 212], ['rival-b.test', 160], ['big-store.test', 300]].map(([domain, n]) => ({ se_type: 'google', domain, avg_position: 14.26, intersections: n, full_domain_metrics: metrics(domain === 'big-store.test' ? 2000000 : 18450.4) })), { total_count: 4 })];
    if (path.endsWith('relevant_pages/live')) return [list(Array.from({ length: 12 }, (_, i) => ({ se_type: 'google', page_address: i === 0 ? `https://www.${b.target}/` : `https://www.${b.target}/${i % 3 ? 'shoes' : 'guides'}/p-${i}`, metrics: metrics(3000 / (i + 1)) })), { total_count: 88 })];
    if (path.includes('/serp/')) return [list(serpItems(b.keyword, b.depth, b.people_also_ask_click_depth))];
    // Worded a little differently each time, as the real one is.
    if (path.includes('llm_scraper')) { const nth = calls.filter(c => c.path === path && c.body.keyword === b.keyword).length; return [{ keyword: b.keyword, fan_out_queries: [`how often to replace running shoes${['', ' official', ' guide 2026'][(nth - 1) % 3]}`, `${b.keyword} ${nth}`, ...(nth === 1 ? ['ghost lacing patents history'] : [])], sources: [{ domain: 'www.runner.test', url: 'https://www.runner.test/guide', title: 'Runner guide' }, ...(nth === 2 ? [{ domain: 'myshoes.test', url: 'https://myshoes.test/trail', title: 'Trail' }] : [])], items: [] }]; }
    if (path.includes('google_trends')) return [list([{ type: 'google_trends_graph', data: Array.from({ length: 60 }, (_, i) => ({ date_from: `${2022 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`, date_to: '', values: [Math.round(50 + 45 * Math.sin(i / 2))] })) }])];
    if (path.endsWith('bulk_ranks/live')) return [list(b.targets.map(t => ({ target: t, rank: hash(t) % 100 })))];
    if (path.endsWith('bulk_referring_domains/live')) return [list(b.targets.map(t => ({ target: t, referring_main_domains: hash(t) % 5000 })))];
    if (path.endsWith('summary/live')) return [{ target: b.target, backlinks: 5230, referring_main_domains: 412 }];
    return null;
  };
  const cost = (path, b, r) => (path.includes('labs') ? 0.012 + 0.00012 * (r[0].items?.length ?? 0) : path.includes('/serp/') ? 0.002 + (b.resolve_poisoned_results ? 0.002 : 0) + (b.load_async_ai_overview ? 0.002 : 0) + ((b.depth ?? 10) / 10 - 1) * 0.0015 + (b.people_also_ask_click_depth ?? 0) * 0.00015 : path.includes('trends') ? 0.011 : path.includes('llm_scraper') ? 0.004 : 0.024);
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname, [b] = JSON.parse(init.body), n = calls.push({ path, body: b });
    const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
    if (o.slowMs) await new Promise(r => setTimeout(r, o.slowMs));
    if (o.fail?.(path, n, b)) return json({ status_code: 50000, status_message: 'made-up failure' }, 500);
    const unknown = Object.keys(b).filter(k => !FIELDS[path]?.includes(k));
    if (!FIELDS[path] || unknown.length) return json({ status_code: 20000, cost: 0, tasks: [{ status_code: 40501, status_message: `Invalid Field: ${unknown.join(', ') || path}`, result: null }] });
    const result = answer(path, b), c = cost(path, b, result);
    return json({ status_code: 20000, cost: c, tasks: [{ status_code: 20000, cost: c, result }] });
  };
  return { fetchImpl, calls };
}
