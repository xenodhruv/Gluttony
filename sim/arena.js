/*
 * Offline slither arena. Movement, turning, width and score use the same
 * formulas as the live client; opponents are scripted approximations of human
 * play, so results here rank bot versions but do not predict live scores.
 */
'use strict';
const TICKS = 125, TAU = Math.PI * 2;
const K = { nsp1: 5.39, nsp2: 0.4, nsp3: 14, mamu: 0.033, spangdv: 4.8, msl: 42, mscps: 411 };

const fmlt = [], fpsl = [0];
for (let i = 0; i <= 2048; i++) {
  fmlt.push(i >= K.mscps ? fmlt[i - 1] : Math.pow(1 - i / K.mscps, 2.25));
  if (i) fpsl.push(fpsl[i - 1] + 1 / fmlt[i - 1]);
}
const norm = (a) => { a %= TAU; if (a > Math.PI) a -= TAU; else if (a < -Math.PI) a += TAU; return a; };

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

class Arena {
  constructor({ seed = 1, R = 4500, enemies = 34, food = 2200, wrappers = 5, tiny = 0, rush = true, skill = 0 } = {}) {
    this.rand = rng(seed); this.R = R; this.t = 0; this.id = 1;
    this.nEnemies = enemies; this.nFood = food; this.rush = rush; this.skill = skill; this.corpses = [];
    this.snakes = []; this.foods = new Set(); this.fgrid = new Map();
    this.nWrap = wrappers; this.nTiny = tiny; this.nEnemies += tiny; enemies += tiny;
    for (let i = 0; i < food; i++) this.addFood();
    for (let i = 0; i < enemies; i++) this.spawnEnemy(true);
  }
  spot(f = 0.9) { const a = this.rand() * TAU, d = Math.sqrt(this.rand()) * this.R * f; return [this.R + Math.cos(a) * d, this.R + Math.sin(a) * d]; }
  fkey(x, y) { return Math.floor(x / 200) * 1000 + Math.floor(y / 200); }
  addFood(x, y, sz, corpse) {
    if (x === undefined) { [x, y] = this.spot(0.96); sz = 2 + this.rand() * 4; }
    const f = { x, y, sz, corpse }; this.foods.add(f); if (corpse) corpse.left++;
    const k = this.fkey(x, y); let c = this.fgrid.get(k); if (!c) this.fgrid.set(k, c = new Set()); c.add(f);
  }
  delFood(f) { this.foods.delete(f); if (f.corpse) f.corpse.left--; this.fgrid.get(this.fkey(f.x, f.y)).delete(f); }
  foodNear(x, y, d) {
    const out = [];
    for (let i = Math.floor((x - d) / 200); i <= Math.floor((x + d) / 200); i++) for (let j = Math.floor((y - d) / 200); j <= Math.floor((y + d) / 200); j++) {
      const c = this.fgrid.get(i * 1000 + j); if (c) for (const f of c) out.push(f);
    }
    return out;
  }
  make(x, y, len, kind, a) {
    const pts = [];
    for (let i = len; i > 0; i--) pts.push([x - Math.cos(a) * i * K.msl, y - Math.sin(a) * i * K.msl]);
    const s = { id: this.id++, x, y, ang: a, wang: a, sp: 5.7, sct: len, fam: 0, pts, kind, boost: false, kills: 0, acc: 0, born: this.t, best: 0, side: this.rand() < 0.5 ? 1 : -1, react: this.rand(), greed: this.rand(), nerve: this.rand(), ate: 0 };
    this.size(s); this.snakes.push(s); return s;
  }
  size(s) { s.sc = Math.min(6, 1 + (s.sct - 2) / 106); s.scang = 0.13 + 0.87 * Math.pow((7 - s.sc) / 6, 2); s.ssp = K.nsp1 + K.nsp2 * s.sc; s.msp = K.nsp3; s.r = 14.5 * s.sc; s.score = Math.floor((fpsl[s.sct] + s.fam / fmlt[s.sct] - 1) * 15 - 5); if (s.score > s.best) s.best = s.score; }
  free(x, y, d) { for (const s of this.snakes) { if (Math.hypot(s.x - x, s.y - y) < d) return false; for (let i = 0; i < s.pts.length; i += 2) if (Math.hypot(s.pts[i][0] - x, s.pts[i][1] - y) < d) return false; } return true; }
  // The whole body must land clear of everyone, not just the head.
  spawn(len, kind) {
    for (let n = 0; ; n++) {
      const [x, y] = this.spot(0.85), a = this.rand() * TAU;
      let ok = true;
      for (let i = 0; i <= len && ok; i += 4) ok = this.free(x - Math.cos(a) * i * K.msl, y - Math.sin(a) * i * K.msl, i ? 200 : 400);
      if (ok) return this.make(x, y, len, kind, a);
      if (n > 40) { len = Math.max(10, len >> 1); }
      if (n > 200) return null; // arena is packed; try again next tick
    }
  }
  spawnEnemy(initial) {
    if (this.pest) return this.spawn(10, 'pest');
    let wr = 0; for (const s of this.snakes) if (s.kind === 'wrapper') wr++;
    if (wr < this.nWrap) return this.spawn(110 + Math.floor(this.rand() * 130), 'wrapper');
    let ti = 0; for (const s of this.snakes) if (s.tiny) ti++;
    if (ti < this.nTiny) { const s = this.spawn(10, 'grazer'); if (s) s.tiny = true; return s; }
    const u = this.rand(), big = initial ? this.rand() : this.rand() * 0.5;
    const len = Math.floor(10 + Math.pow(big, 3) * 260);
    return this.spawn(len, u < 0.4 ? 'grazer' : u < 0.8 ? 'hunter' : 'cutter');
  }
  grow(s, v) {
    s.fam += v * fmlt[s.sct];
    while (s.fam >= 1) { s.fam -= 1; s.sct++; }
    while (s.fam < 0 && s.sct > 3) { s.fam += 1; s.sct--; }
    this.size(s);
  }
  // Bodies bucketed into a flat 200 px grid as linked lists.
  index() {
    const W = this.gw = Math.ceil(this.R * 2 / 200) + 4;
    if (!this.gh) { this.gh = new Int32Array(W * W); this.cap = 0; }
    this.gh.fill(-1);
    let need = 0; for (const s of this.snakes) need += s.pts.length * 2 + 1;
    if (need > this.cap) { this.cap = need * 2; this.bx = new Float32Array(this.cap); this.by = new Float32Array(this.cap); this.br = new Float32Array(this.cap); this.bi = new Int32Array(this.cap); this.bn = new Int32Array(this.cap); }
    const { gh, bx, by, br, bi, bn } = this; let n = 0;
    for (const s of this.snakes) {
      let px = s.x, py = s.y; const r = s.r, id = s.id;
      const put = (x, y) => {
        const i = Math.floor(x / 200) + 2, j = Math.floor(y / 200) + 2; if (i < 0 || j < 0 || i >= W || j >= W) return;
        const c = i * W + j; bx[n] = x; by[n] = y; br[n] = r; bi[n] = id; bn[n] = gh[c]; gh[c] = n++;
      };
      put(px, py);
      for (let i = s.pts.length - 1; i >= 0; i--) { const x = s.pts[i][0], y = s.pts[i][1]; put((x + px) / 2, (y + py) / 2); put(x, y); px = x; py = y; }
    }
  }
  // distance to nearest foreign body surface (searches ~200px out)
  clear(x, y, id) {
    const { gh, bx, by, br, bi, bn, gw: W } = this;
    let best = 200, who = 0; const ci = Math.floor(x / 200) + 2, cj = Math.floor(y / 200) + 2;
    for (let i = Math.max(0, ci - 1); i <= ci + 1 && i < W; i++) for (let j = Math.max(0, cj - 1); j <= cj + 1 && j < W; j++) {
      for (let k = gh[i * W + j]; k >= 0; k = bn[k]) {
        if (bi[k] === id) continue;
        const dx = bx[k] - x, dy = by[k] - y, lim = best + br[k], d2 = dx * dx + dy * dy;
        if (lim > 0 && d2 < lim * lim) { best = Math.sqrt(d2) - br[k]; who = bi[k]; }
      }
    }
    this.who = who;
    return Math.min(best, this.R - Math.hypot(x - this.R, y - this.R));
  }

  script(s) {
    // desired heading by personality
    let want = s.ang, boost = false;
    if (s.kind === 'pest') { // tiny, nothing to lose: darts across the big one's nose
      const t = this.pest; s.busy = true;
      if (t && !t.dead) {
        const d = Math.hypot(t.x - s.x, t.y - s.y), lead = 90 + t.r + d * 0.45 * t.sp / (s.boost ? s.msp : s.ssp);
        want = Math.atan2(t.y + Math.sin(t.ang) * lead - s.y, t.x + Math.cos(t.ang) * lead - s.x);
        boost = d < 700;
      }
    } else if (s.kind === 'wrapper') { // circles a shorter snake and tightens, like good human players
      let t = null, bd = 1100;
      for (const o of this.snakes) if (o !== s && o.sct < s.sct * 0.6) { const d = Math.hypot(o.x - s.x, o.y - s.y) * (s.prey === o.id ? 0.5 : 1); if (d < bd) { bd = d; t = o; } }
      s.busy = !!t; s.prey = t ? t.id : 0;
      if (t) {
        const cx = t.x + Math.cos(t.ang) * 80, cy = t.y + Math.sin(t.ang) * 80, to = Math.atan2(s.y - cy, s.x - cx), d = Math.hypot(s.x - cx, s.y - cy);
        if (s.orbit !== t.id) { s.orbit = t.id; s.turn = Math.sin(s.ang - to) >= 0 ? 1 : -1; s.since = this.t; }
        const rho = Math.max(150 + s.r * 2, 420 - (this.t - s.since) * 12);
        want = to + s.turn * (Math.PI / 2 + Math.max(-0.8, Math.min(1, (d - rho) / rho)) * 1.1);
        boost = d < 800 && this.t - s.since < 6;
      }
    } else if (s.kind !== 'grazer') {
      let t = null, bd = s.kind === 'cutter' ? 900 : 600;
      for (const o of this.snakes) if (o !== s) { const d = Math.hypot(o.x - s.x, o.y - s.y); if (d < bd) { bd = d; t = o; } }
      if (t) {
        const lead = s.kind === 'cutter' ? 260 + bd * 0.5 : 160 + bd * 0.25;
        want = Math.atan2(t.y + Math.sin(t.ang) * lead - s.y, t.x + Math.cos(t.ang) * lead - s.x);
        boost = s.sct > 16 && bd < (s.kind === 'cutter' ? 650 : 330) && Math.abs(norm(want - s.ang)) < 0.9;
        s.busy = true;
      } else s.busy = false;
    }
    // People drop what they are doing and sprint for a fresh corpse.
    let meal = null;
    if (this.rush && !s.tiny) {
      let bd = 500 + s.greed * 900;
      for (const c of this.corpses) if (c.left > 8) { const d = Math.hypot(c.x - s.x, c.y - s.y); if (d < bd) { bd = d; meal = c; } }
      if (meal && s.kind !== 'grazer' && s.busy && s.greed < 0.35) meal = null;
      if (meal) { s.busy = false; if (bd > 300) { want = Math.atan2(meal.y - s.y, meal.x - s.x); boost = s.sct > 14; } }
    }
    if ((s.kind === 'grazer' || !s.busy) && !(meal && boost)) {
      let bv = 0;
      for (const f of this.foodNear(s.x, s.y, 420)) {
        const d = Math.hypot(f.x - s.x, f.y - s.y), a = Math.atan2(f.y - s.y, f.x - s.x);
        const v = f.sz * f.sz / (d + 60 + 130 * Math.abs(norm(a - s.ang)));
        if (v > bv) { bv = v; want = a; boost = f.sz > 8 && (d > 150 && s.sct > 25 || this.rush && s.greed > 0.4 && d > 60 && s.sct > 14); }
      }
      if (!bv) want = s.ang + 0.25 * s.side;
    }
    // reactive avoidance with a short look-ahead
    const heads = []; // cautious players also keep out of the path of nearby heads
    if (this.rush && s.nerve < 0.6) for (const o of this.snakes) if (o !== s && Math.hypot(o.x - s.x, o.y - s.y) < 420) heads.push([o.x + Math.cos(o.ang) * o.sp * 9, o.y + Math.sin(o.ang) * o.sp * 9, o.r + s.r + 10]);
    const ok = (h, len) => { for (let d = 40; d <= len; d += 40) { const x = s.x + Math.cos(h) * d, y = s.y + Math.sin(h) * d; if (this.clear(x, y, s.id) < s.r * 1.05 + 6) return d; for (const q of heads) if (Math.hypot(q[0] - x, q[1] - y) < q[2]) return d; } return Infinity; };
    const look = (boost ? 300 : 190) + s.r + s.react * 80 + this.skill * 110;
    if (ok(want, look) !== Infinity) {
      let bh = want, bs = -1;
      for (let k = 0; k <= 10; k++) for (const q of [1, -1]) {
        const h = s.ang + q * k * 0.3, d = Math.min(ok(h, look), look + 1) - k * 7 - 20 * Math.abs(norm(h - want));
        if (d > bs) { bs = d; bh = h; }
      }
      want = bh; boost = false;
    }
    s.wang = norm(want); s.boost = boost && s.sct > (s.kind === 'pest' ? 4 : 12);
  }

  step(dt) {
    if (!this.gh) this.index(); // otherwise still current from the last step
    for (const s of this.snakes) if (!s.ctl) { s.think = (s.think || 0) - dt; if (s.think <= 0) { this.script(s); s.think = (0.08 + s.react * 0.12) / (1 + this.skill * 0.6); } }
    const sub = 2, h = dt / sub;
    for (let q = 0; q < sub; q++) for (const s of this.snakes) {
      const tsp = s.boost ? s.msp : s.ssp;
      s.sp += (tsp - s.sp) * Math.min(1, h * 7);
      const m = K.mamu * TICKS * s.scang * Math.min(1, s.sp / K.spangdv) * h, d = norm(s.wang - s.ang);
      s.ang = norm(s.ang + Math.max(-m, Math.min(m, d)));
      const v = s.sp * TICKS / 4 * h;
      s.x += Math.cos(s.ang) * v; s.y += Math.sin(s.ang) * v; s.acc += v;
      if (s.acc >= K.msl) { s.acc -= K.msl; s.pts.push([s.x, s.y]); }
      while (s.pts.length > s.sct) s.pts.shift();
      if (s.boost) {
        this.grow(s, -0.55 * h / fmlt[s.sct]);
        s.drop = (s.drop || 0) + h;
        if (s.drop > 0.25 && s.pts.length) { s.drop = 0; const p = s.pts[0]; this.addFood(p[0], p[1], 4); }
        if (s.sct <= 4) s.boost = false;
      }
    }
    this.index();
    for (const s of this.snakes) for (const f of this.foodNear(s.x, s.y, s.r + 40)) {
      if (Math.hypot(f.x - s.x - Math.cos(s.ang) * s.r * 0.5, f.y - s.y - Math.sin(s.ang) * s.r * 0.5) < s.r + 26 && this.foods.has(f)) { this.delFood(f); this.grow(s, f.sz * f.sz / 260); if (f.corpse) s.ate += f.sz * f.sz; }
    }
    const dead = [];
    for (const s of this.snakes) { const c = this.clear(s.x, s.y, s.id); if (c < s.r * 0.6) dead.push([s, this.who]); }
    for (const [s, who] of dead) {
      const wall = this.R - Math.hypot(s.x - this.R, s.y - this.R) < s.r * 0.6;
      const k = !wall && this.snakes.find((o) => o.id === who); if (k) k.kills++; s.by = who;
      s.dead = true; s.cause = wall ? 'wall' : (k ? k.kind : '?');
      const mass = fpsl[s.sct] * 0.45, n = Math.min(240, s.pts.length * 2), sz = Math.min(15, Math.sqrt(mass * 260 / Math.max(1, n)));
      const mid = s.pts[s.pts.length >> 1] || [s.x, s.y], corpse = { x: mid[0], y: mid[1], left: 0, id: s.id, by: who };
      this.corpses = this.corpses.filter((c) => c.left > 0); this.corpses.push(corpse);
      if (this.onCorpse) this.onCorpse(corpse, n * sz * sz);
      for (let i = 0; i < n; i++) { const p = s.pts[Math.floor(i * s.pts.length / n)]; // all along the body, as in the real game
        if (p) this.addFood(p[0] + (this.rand() - 0.5) * s.r * 2, p[1] + (this.rand() - 0.5) * s.r * 2, sz, corpse); }
    }
    if (dead.length) this.snakes = this.snakes.filter((s) => !s.dead);
    let n = 0; for (const s of this.snakes) if (!s.ctl) n++;
    for (; n < this.nEnemies; n++) if (!this.spawnEnemy(false)) break;
    for (let i = 0; i < 12 && this.foods.size < this.nFood; i++) this.addFood();
    this.t += dt;
  }

  // What the live adapter would hand to the brain, limited to the visible area.
  view(s, latency) {
    const V = 2000;
    const snap = (o) => ({ id: o.id, x: o.x, y: o.y, ang: o.ang, wang: o.wang, sp: o.sp, ssp: o.ssp, msp: o.msp, sc: o.sc, scang: o.scang, pts: o.pts.filter((p) => o === s || (Math.abs(p[0] - s.x) < V && Math.abs(p[1] - s.y) < V)) });
    const seen = [];
    for (const o of this.snakes) if (o !== s) { const q = snap(o); if (q.pts.length || Math.hypot(o.x - s.x, o.y - s.y) < V) seen.push(q); }
    if (!this.mm || this.t - this.mmT > 1) {
      const sz = Math.round(2 * this.R / 240), data = new Uint8Array(sz * sz);
      for (const o of this.snakes) for (const p of o.pts) { const i = Math.floor(p[0] / (2 * this.R) * sz), j = Math.floor(p[1] / (2 * this.R) * sz); if (i >= 0 && j >= 0 && i < sz && j < sz) data[j * sz + i] = 1; }
      this.mm = { data, sz }; this.mmT = this.t;
    }
    const me = snap(s); me.score = s.score; me.len = s.sct * K.msl;
    return { t: this.t, me, snakes: seen, foods: this.foodNear(s.x, s.y, 2200), preys: [], map: { cx: this.R, cy: this.R, R: this.R }, minimap: this.mm, latency, mamu: K.mamu, spangdv: K.spangdv, msl: K.msl };
  }
}

module.exports = { Arena, norm };
