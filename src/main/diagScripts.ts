/** Fixed in-page scripts (never built from agent input). */
const SELECTOR_FN = `
const sel = (el) => {
  if (!el || el.nodeType !== 1) return null;
  if (el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + CSS.escape(el.id);
  const parts = []; let n = el;
  while (n && n.nodeType === 1 && parts.length < 4) {
    if (n.id) { parts.unshift('#' + CSS.escape(n.id)); break; }
    let p = n.localName;
    p += [...n.classList].filter((c) => !/^\\d|[:\\/\\[\\]]/.test(c)).slice(0, 2).map((c) => '.' + CSS.escape(c)).join('');
    const sib = n.parentElement ? [...n.parentElement.children].filter((x) => x.localName === n.localName) : [];
    if (sib.length > 1) p += ':nth-of-type(' + (sib.indexOf(n) + 1) + ')';
    parts.unshift(p); n = n.parentElement;
    if (n === document.documentElement) break;
  }
  return parts.join(' > ');
};
const pageRect = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x + scrollX), y: Math.round(r.y + scrollY), width: Math.round(r.width), height: Math.round(r.height) }; };
`;

export const DOM_REPORT_SCRIPT = `(() => {
  ${SELECTOR_FN}
  const all = Array.from(document.querySelectorAll('*'));
  let maxDepth = 0, deepestEl = null, heavyShadowCount = 0;
  const heavy = [], subtrees = [];
  const layersOf = (shadow) => { let depth = 0, n = 1; for (const ch of shadow) { if (ch === '(') depth++; else if (ch === ')') depth--; else if (ch === ',' && depth === 0) n++; } return n; };
  for (const el of all) {
    let depth = 0;
    for (let n = el; n.parentElement; n = n.parentElement) depth++;
    if (depth > maxDepth) { maxDepth = depth; deepestEl = el; }
    const cs = getComputedStyle(el);
    const shadow = (cs.boxShadow || '').trim(), filter = (cs.filter || 'none').trim(), backdrop = (cs.backdropFilter || 'none').trim();
    const hasShadow = shadow && shadow !== 'none';
    if (hasShadow || filter !== 'none') heavyShadowCount++;
    const reasons = []; let score = 0;
    if (hasShadow) {
      const layers = layersOf(shadow);
      const blur = Math.max(0, ...shadow.split(/,(?![^(]*\\))/).map((l) => (l.match(/-?\\d+(?:\\.\\d+)?px/g) || [])[2]).filter(Boolean).map(parseFloat));
      if (layers >= 3) { reasons.push(layers + ' layered box-shadows'); score += layers * 2; }
      if (blur >= 40) { reasons.push('box-shadow blur ' + blur + 'px'); score += 3; }
    }
    if (/blur\\(|drop-shadow\\(/.test(filter)) { reasons.push('expensive filter: ' + filter.slice(0, 60)); score += 4; }
    if (backdrop !== 'none') { reasons.push('backdrop-filter: ' + backdrop.slice(0, 60)); score += 4; }
    if (reasons.length) heavy.push({ el, reasons, score });
    if (/flex|grid/.test(cs.display)) subtrees.push({ el, display: cs.display });
  }
  const bigSubtrees = subtrees.slice(0, 600).map((s) => ({ ...s, descendants: s.el.querySelectorAll('*').length }))
    .filter((s) => s.descendants > 150).sort((a, b) => b.descendants - a.descendants).slice(0, 8)
    .map((s) => ({ selector: sel(s.el), bbox: pageRect(s.el), display: s.display, descendants: s.descendants }));
  return {
    nodeCount: all.length, maxDepth, heavyShadowCount, coordinateSpace: 'page',
    deepest: deepestEl ? { selector: sel(deepestEl), depth: maxDepth } : null,
    heavyElements: heavy.sort((a, b) => b.score - a.score).slice(0, 12).map((h) => ({ selector: sel(h.el), bbox: pageRect(h.el), reasons: h.reasons, score: h.score })),
    largeSubtrees: bigSubtrees,
  };
})()`;

/** Resolves once `ms` have passed; reports layout-shift entries (including buffered ones from page load). */
export const layoutShiftScript = (ms: number): string => `new Promise((resolve) => {
  ${SELECTOR_FN}
  const bySel = new Map(); let cls = 0;
  const po = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (e.hadRecentInput) continue;
      cls += e.value;
      for (const s of e.sources || []) {
        const key = sel(s.node) || '(removed element)';
        const cur = bySel.get(key) || { selector: key, value: 0, count: 0, rect: null };
        cur.value += e.value / Math.max(1, e.sources.length); cur.count++;
        const r = s.currentRect; if (r) cur.rect = { x: Math.round(r.x + scrollX), y: Math.round(r.y + scrollY), width: Math.round(r.width), height: Math.round(r.height) };
        bySel.set(key, cur);
      }
    }
  });
  try { po.observe({ type: 'layout-shift', buffered: true }); } catch (e) { resolve({ cls: 0, offenders: [] }); return; }
  setTimeout(() => { po.disconnect(); resolve({ cls, offenders: [...bySel.values()].sort((a, b) => b.value - a.value).slice(0, 8).map((o) => ({ ...o, value: Math.round(o.value * 1000) / 1000 })) }); }, ${Math.round(ms)});
})`;

export const SELECTOR_FOR_THIS = `function () { ${SELECTOR_FN} return { selector: sel(this), bbox: this.getBoundingClientRect ? pageRect(this) : null }; }`;
