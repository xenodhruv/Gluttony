/* node test/adapter.test.js : runs the bundled bot against a stand-in page through deaths, a manual takeover and a reload. */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const code = fs.readFileSync(path.join(__dirname, '..', 'extension', 'bot.js'), 'utf8');
const store = {};
function page() {
  const el = () => ({ style: {}, getContext: () => new Proxy({}, { get: () => () => {}, set: () => true }), getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800 }), width: 1280, height: 800, textContent: '' });
  let now = 0, frame = null; const keys = [], made = [];
  const g = {
    performance: { now: () => now }, requestAnimationFrame: (f) => { frame = f; }, console, Math, JSON, Object, Array, Map, isFinite,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    document: { createElement: () => { const e = el(); made.push(e); return e; }, body: { append() {} } }, addEventListener: (_, f) => keys.push(f), innerWidth: 1280, innerHeight: 800,
    nick: { value: '' }, slithers: [], foods: [], foods_c: 0, preys: [], grd: 32550, flux_grd: 12000, fpsls: [], fmlts: [], gsc: 0.9, mc: el(), mamu: 0.033, spangdv: 4.8, default_msl: 42, view_xx: 0, view_yy: 0,
    playing: true, want_play: false, connecting: false, dead_mtm: -1, rank: 5, slither_count: 100, timeObj: { now: () => now }, last_ping_mtm: 0, wfpr: false, acc: 0, plays: 0,
  };
  g.setAcceleration = (v) => { g.acc = v; };
  for (let i = 0, s = 0; i < 600; i++) { g.fmlts.push(Math.pow(1 - Math.min(i, 400) / 430, 2.25)); g.fpsls.push(s); s += 1 / g.fmlts[i]; }
  const spawn = (n) => { const pts = []; for (let i = n; i > 0; i--) pts.push({ xx: 32550 - i * 42, yy: 32550, fx: 0, fy: 0 }); g.slither = { id: 1, xx: 32550, yy: 32550, fx: 0, fy: 0, ang: 0, wang: 0, sp: 5.8, ssp: 5.79, msp: 14, sc: 1.1, scang: 0.95, pts, sct: n, fam: 0, rsc: 0, kill_count: 2, dead: false }; g.slithers = [g.slither]; };
  g.play_btn = { elem: { onclick: () => { g.plays++; spawn(30); } } };
  spawn(30); g.window = g; vm.createContext(g); vm.runInContext(code, g);
  return { g, hud: () => made.map((e) => e.textContent).join('\n'), key: (k) => keys.forEach((f) => f({ key: k, target: null })), run(ms) { for (const end = now + ms; now < end;) { now += 16; const f = frame; f(); } } };
}
let p = page(); const bot = p.g.__gluttony;
p.run(1000); assert.strictEqual(bot.status().err, null); assert(Math.hypot(p.g.xm, p.g.ym) > 250, 'it steers');
assert(/style/.test(p.hud()));
p.g.slither.dead = true; p.run(200);
assert.strictEqual(bot.status().games.length, 1); const total = (s) => Object.values(s.learned).reduce((a, q) => a + q.games, 0);
assert.strictEqual(total(bot.status()), 1, 'a finished life is learned from');
p.run(6000); assert.strictEqual(p.g.plays, 1, 'it respawns'); assert(bot.status().alive);
p.key('t'); p.run(200); p.key('t'); p.run(200); p.g.slither.dead = true; p.run(200);
assert.strictEqual(bot.status().games.length, 2); assert.strictEqual(total(bot.status()), 1, 'a life the player took over is not');
p = page(); assert.strictEqual(total(p.g.__gluttony.status()), 1, 'learning survives a reload');
store['slitherBot.v1'] = '{"best":12,"games":[]}'; p = page(); p.run(200); assert.strictEqual(p.g.__gluttony.status().err, null, 'data from v1.2 still loads');
// the name box: ours by default, the player's own once they change it, and empty stays empty
delete store['slitherBot.v1']; p = page(); assert.strictEqual(p.g.nick.value, 'Gluttony');
for (const name of ['Sir Hiss', '']) { p.g.nick.value = name; p.run(200); p.g.slither.dead = true; p.run(6000); p.run(200); p = page(); assert.strictEqual(p.g.nick.value, name, 'the player name is kept'); }
// the skin: ours only when the player has none, and the bot keeps still while one is being picked
assert.strictEqual(store.snakercv, '37'); store.snakercv = '5'; page(); assert.strictEqual(store.snakercv, '5', 'a picked skin is kept');
delete store.snakercv; store.want_custom_skin = '1'; page(); assert(!('snakercv' in store), 'a self-built skin is kept');
p = page(); p.g.choosing_skin = true; p.run(500); assert(!p.g.__gluttony.status().alive, 'the preview is not a life');
p.g.choosing_skin = false; p.run(200); p.g.slither.dead = true; p.run(200); p.g.playing = false; p.g.choosing_skin = true; p.run(8000); assert.strictEqual(p.g.plays, 0, 'no respawn while picking');
p.g.choosing_skin = false; p.run(6000); assert(p.g.plays > 0, 'it respawns afterwards');
console.log('ok');
