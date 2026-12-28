'use strict';
/* Measures reading accuracy on your own finished jobs, with the live AI.
   Folder: one sub-folder per job holding page1.jpg, page2.jpg ... and expected.json:
     { "text": "optional e-mail text", "net": 4626.58, "measures": { "outside length": 6.0, "outside width": 4.0 } }
   Optional next to the jobs: prices.json (array of items) and rules.txt.
   Run:  ANTHROPIC_API_KEY=... node scripts/evaluate.js ./jobs */
const fs = require('node:fs'), path = require('node:path'), E = require('../public/engine.js'), cfg = require('../server/config.js').load({ ...process.env, NODE_ENV: 'test' }), ai = require('../server/ai.js')(cfg);
const dir = path.resolve(process.argv[2] || 'jobs'), J = f => JSON.parse(fs.readFileSync(f, 'utf8')), has = f => fs.existsSync(f);
(async () => {
  const items = has(path.join(dir, 'prices.json')) ? J(path.join(dir, 'prices.json')).map(E.item).filter(Boolean) : [], rules = has(path.join(dir, 'rules.txt')) ? fs.readFileSync(path.join(dir, 'rules.txt'), 'utf8') : ''; let right = 0, all = 0, silent = 0, usd = 0;
  for (const d of fs.readdirSync(dir).filter(x => has(path.join(dir, x, 'expected.json')))) {
    const x = J(path.join(dir, d, 'expected.json')), pics = fs.readdirSync(path.join(dir, d)).filter(f => /\.jpe?g$/i.test(f)).sort().map((f, i) => ({ about: `page ${i + 1} (${f}), whole page`, data: fs.readFileSync(path.join(dir, d, f)) })), use = { in: 0, out: 0, usd: 0 };
    try {
      const r = E.tidy({ ...await ai.read({ pics, text: x.text || '', items, rules, lang: 'sk', ui: 'en' }, new AbortController().signal, use), markup: Number(process.env.MARKUP || 0) }), p = E.total(r, items), left = r.measures.map(m => ({ ...m, base: m.value == null ? null : E.toBase(m.value, m.unit).v })); console.log(`\n${d}: ${use.usd.toFixed(3)} USD`);
      for (const [k, v] of Object.entries(x.measures || {})) { all++; const i = left.findIndex(m => m.base != null && Math.abs(m.base - v) <= Math.max(.0005, Math.abs(v) * .001)); if (i >= 0) { right++; left.splice(i, 1); } else console.log(`  not read correctly: ${k} = ${v}`); }
      const loose = left.filter(m => m.base != null && m.source === 'written' && m.sure >= .75); if (loose.length) console.log('  also read, compare by eye: ' + loose.map(m => `${m.label} = ${m.value} ${m.unit}`).join('; '));
      if (x.net) { const off = (p.net - x.net) / x.net * 100; console.log(`  net ${p.net} against ${x.net} (${off.toFixed(1)} %), open points: ${p.flags.filter(f => f.level === 'block').length}`); if (p.ready && Math.abs(off) > 5) { silent++; console.log('  WARNING: more than 5 % off with nothing flagged'); } }
    } catch (e) { console.log(`\n${d}: failed (${e.code || e.message})`); } usd += use.usd;
  }
  console.log(`\nDimensions read correctly: ${right} of ${all}. Jobs more than 5 % off with nothing flagged: ${silent}. Cost: ${usd.toFixed(2)} USD.`);
})();
