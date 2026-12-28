// What every page of the dashboard must be free of. One plain script, so Playwright and Claude in Chrome run the same
// checks: load it in the page, then call pageChecks(). It gives a list of faults, each with the words it was found on.
// tests/browser/checks.spec.ts plants each fault and expects it to be found: change a check there too.
(() => {
  const MIN_PX = 13;
  const words = s => s.replace(/\s+/g, ' ').trim();
  const where = el => { const l = []; for (let e = el; e && e !== document.body && l.length < 4; e = e.parentElement) l.unshift(e.id ? `#${e.id}` : e.tagName.toLowerCase() + [...e.classList].slice(0, 2).map(c => `.${c}`).join('')); return l.join(' > '); };
  const css = new WeakMap(), style = el => { let s = css.get(el); if (!s) css.set(el, s = getComputedStyle(el)); return s; };
  /** Meant for screen readers only, folded away, or not drawn at all. */
  const unseen = el => { if (!el.checkVisibility()) return true; for (let e = el; e; e = e.parentElement) { const s = style(e); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0 || e.classList.contains('sr-only') || (s.position === 'absolute' && s.clip !== 'auto' && /rect\(0/.test(s.clip))) return true; } return false; };
  /** The whole text can be had by pointing at it, here or on a box around it. */
  const told = (el, text) => { for (let e = el, n = 0; e && n < 4; e = e.parentElement, n++) { const t = words(`${e.getAttribute('title') ?? ''} ${e.getAttribute('data-tip') ?? ''}`); if (t && (t.includes(text) || t.length >= text.length)) return true; } return false; };
  const hides = v => v === 'hidden' || v === 'clip';
  const scrolls = v => v === 'auto' || v === 'scroll';

  function texts() {
    const out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const n = w.currentNode, el = n.parentElement, text = words(n.data);
      if (!text || !el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|OPTGROUP|TEXTAREA)$/.test(el.tagName) || unseen(el)) continue;
      const r = document.createRange(); r.selectNodeContents(n);
      const boxes = [...r.getClientRects()].filter(b => b.width > 0 && b.height > 0);
      if (boxes.length) out.push({ el, text, boxes });
    }
    return out;
  }
  /** How many pixels of a text its boxes cut off. A box that scrolls shows the rest, so nothing past it counts. */
  function cut({ el, boxes }) {
    const left = Math.min(...boxes.map(b => b.left)), right = Math.max(...boxes.map(b => b.right)), top = Math.min(...boxes.map(b => b.top)), bottom = Math.max(...boxes.map(b => b.bottom));
    let x = true, y = true, fixed = false;
    for (let e = el; e && e !== document.documentElement && (x || y); e = e.parentElement) {
      const s = style(e);
      if (!fixed && s.display !== 'inline' && s.display !== 'contents') {
        const b = e.getBoundingClientRect(), l = b.left + e.clientLeft, t = b.top + e.clientTop, r = l + (e.clientWidth || b.width), d = t + (e.clientHeight || b.height);
        if (x && scrolls(s.overflowX)) x = false; if (y && scrolls(s.overflowY)) y = false;
        if (x && hides(s.overflowX)) { const n = Math.max(right - r, l - left); if (n > 1.5) return { px: Math.round(n), by: e, dots: s.textOverflow === 'ellipsis' }; }
        if (y && hides(s.overflowY)) { const line = Math.max(...boxes.map(b2 => b2.height)), n = Math.max(bottom - d, t - top); if (n > line * 0.35) return { px: Math.round(n), by: e, dots: s.webkitLineClamp !== 'none' }; }
      }
      if (s.position === 'fixed') fixed = true;
    }
    return null;
  }
  /** How far a text runs out of the card it is in, over whatever is beside it. */
  function spilt({ el, boxes }) {
    const card = el.closest('.chart-card, .metric-card, .r-card, button, td, th'); if (!card) return null;
    for (let e = el; e && e !== card; e = e.parentElement) if (scrolls(style(e).overflowX)) return null;
    const b = card.getBoundingClientRect(), n = Math.max(Math.max(...boxes.map(x => x.right)) - b.right, b.left - Math.min(...boxes.map(x => x.left)));
    return n > 4 ? { px: Math.round(n), by: card } : null; // a pixel or two is one font drawn a little wider than another
  }

  window.pageChecks = () => {
    // The same fault down a column is one fault, with a count.
    const found = new Map();
    const add = (fault, el, text) => { const at = where(el), k = `${fault.replace(/[\d.]+px/, '')}|${at}`, f = found.get(k); if (f) f.times++; else found.set(k, { fault, text: text.slice(0, 120), where: at, times: 1 }); };
    const all = texts();
    for (const t of all) {
      const bad = /\bundefined\b|\bNaN\b|\[object \w+\]|\bInfinity\b/.exec(t.text); if (bad) add(`says ${bad[0]}`, t.el, t.text);
      if (t.text.includes('\u2014')) add('em dash', t.el, t.text);
      const px = parseFloat(style(t.el).fontSize); if (px < MIN_PX - 0.05) add(`${px}px text`, t.el, t.text);
      const c = cut(t); if (c && !told(t.el, t.text)) add(`cut off by ${c.px}px${c.dots ? ', with nothing to point at for the rest' : ''}`, t.el, t.text);
      if (!c) { const s = spilt(t); if (s) add(`runs ${s.px}px out of its box`, t.el, t.text); }
    }
    // Words that are only in an attribute are read out, or shown on pointing.
    for (const el of document.querySelectorAll('[title],[aria-label],[placeholder]')) for (const a of ['title', 'aria-label', 'placeholder']) {
      const v = el.getAttribute(a); if (!v || !el.checkVisibility()) continue;
      const bad = /\bundefined\b|\bNaN\b|\[object \w+\]/.exec(v); if (bad) add(`${a} says ${bad[0]}`, el, v); if (v.includes('\u2014')) add(`em dash in ${a}`, el, v);
    }
    // A chart drawn over a table's words.
    const seenPart = (el, b) => { let r = { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; for (let e = el; e && e !== document.body; e = e.parentElement) if (style(e).overflowX !== 'visible') { const c = e.getBoundingClientRect(); r = { left: Math.max(r.left, c.left), right: Math.min(r.right, c.right), top: Math.max(r.top, c.top), bottom: Math.min(r.bottom, c.bottom) }; } return r; };
    const charts = [...document.querySelectorAll('canvas, svg[role="img"], [data-chart]')].filter(e => !unseen(e)).map(e => [e, e.getBoundingClientRect()]).filter(([, b]) => b.width > 40);
    for (const t of all) if (t.el.closest('td, th')) for (const [c, b] of charts) { if (c.contains(t.el) || t.el.closest('table').contains(c)) continue; if (t.boxes.some(x => { const v = seenPart(t.el, x); return Math.min(v.right, b.right) - Math.max(v.left, b.left) > 2 && Math.min(v.bottom, b.bottom) - Math.max(v.top, b.top) > 2; })) { add('a chart is drawn over it', t.el, t.text); break; } }
    // Words over other words. Each text is compared with those that start above its foot.
    const lines = all.filter(t => !t.el.closest('svg')).flatMap(t => t.boxes.map(b => ({ t, v: seenPart(t.el, b) }))).filter(l => l.v.right - l.v.left > 3 && l.v.bottom - l.v.top > 3).sort((a, b) => a.v.top - b.v.top);
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length && lines[j].v.top < lines[i].v.bottom; j++) {
      const a = lines[i], b = lines[j]; if (a.t.el === b.t.el) continue;
      const w = Math.min(a.v.right, b.v.right) - Math.max(a.v.left, b.v.left), h = Math.min(a.v.bottom, b.v.bottom) - Math.max(a.v.top, b.v.top);
      if (w > 6 && h > 7 && style(a.t.el).position !== 'fixed' && style(b.t.el).position !== 'fixed') add('words over other words', b.t.el, `${b.t.text} / ${a.t.text}`);
    }
    const page = document.documentElement, wide = Math.max(page.scrollWidth, document.body.scrollWidth) - page.clientWidth;
    if (wide > 1) { const far = [...document.body.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > page.clientWidth + 1 && !unseen(e)).pop(); add(`page scrolls sideways by ${wide}px`, far ?? document.body, ''); }
    if (!all.length) add('nothing on the page', document.body, '');
    return [...found.values()];
  };
})();
