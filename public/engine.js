/* Quote engine: plain arithmetic. No AI, no network, no clock.
   The AI supplies measurements and formulas; every quantity and price is worked out here. */
(function (root) {
  const UNITS = {
    pcs: 'pcs pc ks kus kusy kusov piece pieces stk stuck stück ea', m: 'm bm lm meter metre metrov',
    m2: 'm2 m² sqm qm', m3: 'm3 m³ cbm', kg: 'kg', h: 'h hod hodina hodin hour hours std', l: 'l liter litre litrov',
    km: 'km', set: 'set sada kpl komplet súbor', pack: 'pack bal balenie karton kartón box', bag: 'bag vrece vriec sack pytel',
    pallet: 'pallet paleta palety palette', t: 't tona ton', mm: 'mm', cm: 'cm', g: 'g', mm2: 'mm2 mm²', cm2: 'cm2 cm²', deg: 'deg ° stupen'
  };
  const LOOK = {};
  for (const k in UNITS) UNITS[k].split(' ').forEach(w => LOOK[w] = k);
  const unit = u => { const s = String(u ?? '').trim().toLowerCase().replace(/\.$/, ''); return LOOK[s] || s || 'pcs'; };
  // what each written unit becomes inside a formula
  const BASE = { mm: ['m', .001], cm: ['m', .01], mm2: ['m2', 1e-6], cm2: ['m2', 1e-4], g: ['kg', .001], t: ['kg', 1000] };
  const toBase = (v, u) => { const b = BASE[unit(u)]; return b ? { v: v * b[1], u: b[0] } : { v, u: unit(u) }; };

  // "1 234,50" and "1,234.50" both read as 1234.5; anything unclear is null
  function num(x, english) {   // english: 1,250 means one thousand two hundred and fifty
    if (typeof x === 'number') return Number.isFinite(x) ? x : null;
    let s = String(x ?? '').replace(/[\s\u00a0\u202f€]|Kč|EUR|CZK/gi, '');
    if (!s) return null;
    if (english && /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return +s.replace(/,/g, '');
    const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
    if (c > -1 && d > -1) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (c > -1) s = s.split(',').length > 2 ? s.replace(/,/g, '') : s.replace(',', '.');
    return /^-?\d*\.?\d+$|^-?\d+\.$/.test(s) ? +s : null;
  }

  // Small safe formula reader: + - * / ( ) names numbers, and a few functions. Never eval().
  const FN = { ceil: Math.ceil, floor: Math.floor, round: Math.round, sqrt: Math.sqrt, min: Math.min, max: Math.max, abs: Math.abs };
  function calc(src, vars) {
    const t = String(src ?? '').replace(/×|·/g, '*').replace(/÷/g, '/').replace(/−|–/g, '-').match(/\d+(?:\.\d+)?|[A-Za-z_]\w*|\S/g) || [];
    let i = 0; const missing = new Set();
    const bad = m => { throw new Error(m); };
    const eat = c => t[i] === c && ++i;
    function atom() {
      const k = t[i++];
      if (k === undefined) bad('formula ends early');
      if (k === '-') return -atom();
      if (k === '+') return atom();
      if (k === '(') { const v = sum(); eat(')') || bad('missing )'); return v; }
      if (/^\d/.test(k)) return +k;
      if (/^[A-Za-z_]/.test(k)) {
        if (t[i] === '(') {
          if (!Object.hasOwn(FN, k)) bad('unknown function ' + k);
          i++; const a = [sum()]; while (eat(',')) a.push(sum()); eat(')') || bad('missing )');
          return FN[k](...a);
        }
        if (!Object.hasOwn(vars, k)) bad('unknown name ' + k);
        if (vars[k] === null || vars[k] === undefined) { missing.add(k); return NaN; }
        return vars[k];
      }
      bad('cannot read "' + k + '"');
    }
    function prod() { let v = atom(); for (;;) { if (eat('*')) v *= atom(); else if (eat('/')) v /= atom(); else return v; } }
    function sum() { let v = prod(); for (;;) { if (eat('+')) v += prod(); else if (eat('-')) v -= prod(); else return v; } }
    try {
      if (!t.length) bad('no formula');
      const v = sum(); if (i < t.length) bad('cannot read "' + t[i] + '"');
      if (missing.size) return { value: null, missing: [...missing] };
      if (!Number.isFinite(v)) bad('no usable result');
      return { value: v, missing: [] };
    } catch (e) { return { value: null, missing: [...missing], error: e.message }; }
  }

  const r = (v, d) => { const f = 10 ** d; return Math.round((v + Math.sign(v) * 1e-9) * f) / f; };
  const cents = v => r(v, 2);
  const up = v => Math.ceil(v - 1e-6);

  const itemPrice = (it, markup) => it.price != null ? it.price : it.cost != null ? r(it.cost * (1 + (it.markup ?? markup ?? 0) / 100), 4) : null;

  /* q = {measures, lines, checks, discount, vat}, items = price list, set = {markup} */
  function price(q, items, set = {}) {
    const by = new Map(items.map(x => [String(x.code), x]));
    const vars = Object.create(null), kind = Object.create(null), flags = [], use = Object.create(null);
    for (const m of q.measures) {
      const b = m.value == null ? null : toBase(m.value, m.unit);
      vars[m.id] = b && b.v; kind[m.id] = b && b.u;
    }
    const active = q.lines.filter(l => !l.off);
    for (const l of active) for (const n of String(l.formula || '').match(/[A-Za-z_]\w*/g) || []) (use[n] ||= []).push(l);
    for (const m of q.measures) {
      if (!use[m.id]) continue;
      if (m.value == null) flags.push({ level: 'block', kind: 'missing', ref: m.id, text: m.label, n: use[m.id].length });
      else if (!m.ok && (m.source === 'guess' || (m.sure ?? 1) < .75))
        flags.push({ level: 'block', kind: m.source === 'guess' ? 'guess' : 'unsure', ref: m.id, text: m.label, n: use[m.id].length });
    }
    const lines = q.lines.map(l => {
      const it = l.code ? by.get(String(l.code)) : null, u = unit(l.unit || it?.unit);
      const o = { id: l.id, item: it, unit: u, flags: [] };
      const flag = (level, kind, extra) => { const f = { level, kind, line: l.id, text: l.text, ...extra }; o.flags.push(f); if (!l.off) flags.push(f); };
      if (l.qty != null) o.raw = l.qty;
      else {
        const c = calc(l.formula, vars);
        // formulas work in m, m2 and kg; a line sold by t, g, mm or cm is turned back into its own unit
        // Whether a formula means kilograms or tonnes cannot always be known, so anything but a plain dimension is shown for checking.
        o.raw = c.value;
        if (c.value != null && BASE[u]) {
          const used = (String(l.formula).match(/[A-Za-z_]\w*/g) || []).filter(n => n in vars), same = used.filter(n => kind[n] === BASE[u][0] || BASE[u][0] === 'kg' && ['m', 'm2', 'm3'].includes(kind[n]));
          if (same.length) o.raw = c.value / BASE[u][1];
          if (used.length && !(same.length === used.length && kind[used[0]] === BASE[u][0] && /^[\w\s+()]+$/.test(l.formula) && !/\d+(\.\d+)?\s*[+)]|\+\s*\d/.test(l.formula)) && !l.qok) flag('block', 'convert', { why: `${r(o.raw, 3)} ${u}` });
        }
        if (c.error) flag('block', 'formula', { why: c.error });
        else if (c.value == null) o.waiting = c.missing;
      }
      if (l.code && !it) flag('block', 'gone', { why: l.code });
      if (it && unit(it.unit) !== u) flag('block', 'unit', { why: `${u} / ${unit(it.unit)}` });
      if (o.raw != null) {
        if (o.raw <= 0) flag('block', 'zero');
        let v = o.raw;
        if (l.qty == null) {              // a quantity typed by hand is charged exactly as typed
          if (it?.waste) v *= 1 + it.waste / 100;
          if (it?.pack) v = up(v / it.pack) * it.pack;
          else if (['pcs', 'bag', 'pack', 'set', 'pallet'].includes(u)) v = up(v);
        }
        o.qty = r(v, 3);
        if (o.raw > 0 && !o.qty) flag('block', 'zero');
        if (it?.stock != null && o.qty > it.stock) flag('warn', 'stock', { why: `${it.stock} ${u}` });
      }
      o.price = l.price != null ? l.price : it ? itemPrice(it, set.markup) : null;
      if (o.price == null && !(l.code && !it)) flag('block', 'price');
      if (l.basis === 'assumed' && !l.ok) flag('block', 'assumed', { why: l.note });
      if (o.qty != null && o.price != null) {
        o.total = cents(o.qty * o.price * (1 - (l.disc || 0) / 100));
        if (it?.cost != null) o.cost = cents(o.qty * it.cost);
        if (o.cost != null && o.total < o.cost) flag('warn', 'loss');
      }
      o.off = !!l.off;
      return o;
    });
    const checks = (q.checks || []).map(c => {
      const a = calc(c.left, vars), b = calc(c.right, vars);
      const known = a.value != null && b.value != null;
      const ok = known && Math.abs(a.value - b.value) <= Math.max(.005, Math.abs(b.value) * .002);
      if (known && !ok && !c.ok) flags.push({ level: 'block', kind: 'check', ref: c.id, text: c.label, why: `${r(a.value, 3)} ≠ ${r(b.value, 3)}` });
      return { ...c, a: a.value, b: b.value, known, pass: ok };
    });
    const on = lines.filter(o => !o.off), done = on.filter(o => o.total != null);
    const sub = cents(done.reduce((s, o) => s + o.total, 0));
    const discount = cents(sub * (q.discount || 0) / 100), net = cents(sub - discount);
    const vat = cents(net * (q.vat || 0) / 100);
    const costed = done.filter(o => o.cost != null);
    const cost = cents(costed.reduce((s, o) => s + o.cost, 0));
    const profit = costed.length === done.length && done.length ? cents(net - cost) : null;
    return { lines, checks, flags, sub, discount, net, vat, gross: cents(net + vat), cost, profit,
      unpriced: on.length - done.length, count: on.length, ready: on.length > 0 && !flags.some(f => f.level === 'block') && on.length === done.length };
  }

  // Finds likely price-list rows for a description, so a list of thousands never has to be sent to the AI whole.
  const plain = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/(\d),(\d)/g, '$1.$2');
  const words = s => (plain(s).match(/\d+(?:\.\d+)?|[a-z]{2,}/g) || []).slice(0, 24);
  function find(text, items, n = 12) {
    const w = [...new Set(words(text))];
    if (!w.length) return [];
    return items.map(it => {
      const t = it._w ||= words(it.code + ' ' + it.name); let s = 0;
      for (const a of w) {
        if (t.includes(a)) s += /^\d/.test(a) ? 1.5 : 2;
        else if (a.length > 3 && !/^\d/.test(a) && t.some(b => b.length > 3 && b.slice(0, 4) === a.slice(0, 4))) s += 1.2;
      }
      return [s / Math.sqrt(t.length + 2), it];
    }).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, n).map(x => x[1]);
  }

  // Turns whatever the AI returned into safe, complete data. Unknown stays unknown.
  function clean(raw) {
    const arr = x => Array.isArray(x) ? x.filter(y => y && typeof y === 'object') : [], str = (x, n = 300) => String(x ?? '').trim().slice(0, n);
    const ids = Object.create(null), seen = new Set();
    const measures = arr(raw?.measures).slice(0, 200).map((m, i) => {
      let id = str(m.id, 30).replace(/\W/g, '_').replace(/^(?=\d)/, 'm') || 'm' + i;
      if (Object.hasOwn(FN, id) || seen.has(id)) id += '_' + i;
      seen.add(id); ids[str(m.id, 30)] ??= id;
      const value = num(m.value), src = ['written', 'calculated', 'guess', 'missing'].includes(m.source) ? m.source : 'guess';
      const sure = num(m.sure);
      return { id, label: str(m.label, 120) || id, value: src === 'missing' ? null : value, unit: unit(m.unit || 'm'),
        source: value == null ? 'missing' : src, seen: str(m.seen, 160), page: num(m.page), sure: sure == null ? .5 : Math.min(1, Math.max(0, sure)) };
    });
    const fx = f => str(f, 400).replace(/[A-Za-z_]\w*/g, k => Object.hasOwn(ids, k) ? ids[k] : k);
    const lines = arr(raw?.lines).slice(0, 300).map((l, i) => ({
      id: 'l' + i, text: str(l.text, 200) || 'Item ' + (i + 1), code: l.code == null || l.code === '' ? null : str(l.code, 60),
      unit: unit(l.unit), formula: fx(l.formula), group: str(l.group, 60),
      basis: ['document', 'rules'].includes(l.basis) ? l.basis : 'assumed', note: str(l.note, 300) }));
    const checks = arr(raw?.checks).slice(0, 40).map((c, i) => ({ id: 'c' + i, label: str(c.label, 160), left: fx(c.left), right: fx(c.right) }));
    const c = raw?.customer || {};
    return { kind: str(raw?.kind, 40), title: str(raw?.title, 140), summary: str(raw?.summary, 500),
      customer: { name: str(c.name, 120), email: str(c.email, 120), phone: str(c.phone, 40), address: str(c.address, 200) },
      measures, lines, checks, questions: (Array.isArray(raw?.questions) ? raw.questions : []).slice(0, 20).map(x => str(typeof x === 'string' ? x : x?.text, 300)).filter(Boolean) };
  }
  // Checks a whole saved quote coming from a browser: known fields, sane sizes, nothing else.
  function tidy(d) {
    const c = clean(d), str = (x, n) => String(x ?? '').slice(0, n), pct = x => { const v = num(x); return v == null ? 0 : Math.min(100, Math.max(0, v)); }, pos = x => { const v = num(x); return v == null || v < 0 || v > 1e9 ? null : v; };
    const src = (Array.isArray(d?.measures) ? d.measures : []).filter(y => y && typeof y === 'object'), ln = Array.isArray(d?.lines) ? d.lines : [];
    c.measures.forEach((m, i) => { m.ok = !!src[i]?.ok; m.edited = !!src[i]?.edited; });
    const seen = new Set();
    c.lines.forEach((l, i) => { const o = ln.filter(y => y && typeof y === 'object')[i] || {}; let id = str(o.id, 24).replace(/\W/g, ''); if (!id || seen.has(id)) id = 'n' + i + '_' + seen.size; seen.add(id); Object.assign(l, { id, ok: !!o.ok, qok: !!o.qok, off: !!o.off, qty: pos(o.qty), price: pos(o.price), disc: pct(o.disc) }); });
    c.checks.forEach((k, i) => { k.ok = !!(Array.isArray(d.checks) ? d.checks : []).filter(y => y && typeof y === 'object')[i]?.ok; });
    const items = {}; for (const it of Object.values(d?.items && typeof d.items === 'object' ? d.items : {}).slice(0, 400)) { const x = item(it); if (x) items[x.code] = x; }
    return { ...c, items, discount: pct(d?.discount), vat: pct(d?.vat), reverse: !!d?.reverse, markup: Math.min(1000, pos(d?.markup) ?? 0), lang: ['sk', 'cs', 'en', 'de'].includes(d?.lang) ? d.lang : 'sk', cur: d?.cur === 'CZK' ? 'CZK' : 'EUR', valid: Math.min(365, Math.max(1, Math.round(num(d?.valid) || 30))), note: str(d?.note, 3000), text: str(d?.text, 120000), sample: !!d?.sample };
  }
  function item(x) {
    const s = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n), p = v => { const y = num(v); return y == null || y < 0 || y > 1e9 ? null : y; };
    const code = s(x?.code, 60), name = s(x?.name, 160); if (!code || !name || code === '__proto__') return null;
    return { code, name, unit: unit(s(x.unit, 20) || 'pcs'), cost: p(x.cost), price: p(x.price), waste: Math.min(500, p(x.waste) || 0), pack: p(x.pack) || 0, stock: p(x.stock) };
  }
  const total = (q, items, set) => price({ ...q, vat: q.reverse ? 0 : q.vat }, [...items, ...Object.values(q.items || {})], { markup: q.markup, ...set });
  // Exactly what the customer sees. No costs, no profit, no internal notes.
  const snapshot = (d, p, from, no, revision, made) => ({ no, revision, title: d.title, customer: { name: d.customer.name, address: d.customer.address }, from: Object.fromEntries(['company', 'address', 'ico', 'vatid', 'phone', 'email'].map(k => [k, from[k] || ''])),
    lang: d.lang, cur: d.cur, note: d.note, vatRate: d.reverse ? 0 : d.vat, reverse: d.reverse, discountRate: d.discount, made, until: made + d.valid * 864e5,
    lines: d.lines.flatMap((l, i) => l.off ? [] : [{ group: l.group, text: l.text, qty: p.lines[i].qty ?? null, unit: p.lines[i].unit, price: p.lines[i].price ?? null, disc: l.disc || 0, total: p.lines[i].total ?? null }]), sub: p.sub, discount: p.discount, net: p.net, vat: p.vat, gross: p.gross });
  const api = { snapshot, tidy, item, total, unit, toBase, num, calc, price, itemPrice, find, clean, cents, plain };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Engine = api;
})(this);
