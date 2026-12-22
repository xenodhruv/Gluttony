/* node test/learn.test.js : does the style picker find a better style, and how fast? */
'use strict';
const assert = require('assert'), L = require('../src/learn.js');
const names = Object.keys(L.STYLES);
let s = 7; const rand = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
const D = require('../src/brain.js').create().options;
for (const k of names) for (const o in L.STYLES[k]) assert(o in D, `${k} sets unknown option ${o}`);
// broken or foreign saved data must not crash it
for (const bad of [null, {}, { balanced: { n: 'x' } }, { balanced: { n: NaN, sum: 1 } }, { nope: 1 }]) assert(names.includes(L.create(bad).pick(rand)));
const share = (gain, games) => { // how often the truly better style is played in the last quarter
  let hit = 0, n = 0;
  for (let run = 0; run < 300; run++) {
    const l = L.create(), good = names[run % names.length];
    for (let g = 0; g < games; g++) { const k = l.pick(rand); if (g >= games * 0.75) { n++; if (k === good) hit++; } l.record(k, Math.exp(Math.log(1500) + (k === good ? Math.log(gain) : 0) + 0.9 * gauss())); }
  }
  return hit / n;
};
for (const g of [1.3, 2]) console.log(`a style that scores ${g}x: picked`, [20, 60, 150].map((n) => `${(share(g, n) * 100).toFixed(0)}% after ${n} games`).join(', '), '(chance 25%)');
assert(share(2, 60) > 0.5);
const a = L.create(); a.record('greedy', 5000); const b = L.create(JSON.parse(JSON.stringify(a.save()))); assert.deepStrictEqual(a.stat, b.stat);
console.log('ok');
