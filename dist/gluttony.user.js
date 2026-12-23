// ==UserScript==
// @name         Gluttony - slither.io bot
// @namespace    https://github.com/xenodhruv/Gluttony
// @version      1.5.1
// @description  An autonomous slither.io bot that eats, hunts, escapes and climbs the leaderboard by itself.
// @license      MIT
// @homepageURL  https://github.com/xenodhruv/Gluttony
// @supportURL   https://github.com/xenodhruv/Gluttony/issues
// @downloadURL  https://github.com/xenodhruv/Gluttony/raw/main/dist/gluttony.user.js
// @updateURL    https://github.com/xenodhruv/Gluttony/raw/main/dist/gluttony.user.js
// @match        *://slither.io/*
// @match        *://slither.com/io*
// @grant        none
// @run-at       document-idle
// ==/UserScript==
(function () {
/*
 * Gluttony's brain: pure decision logic, no DOM and no game globals, so the
 * same file runs in the browser and in the offline simulator.
 *
 *   const brain = SlitherBrain.create(options);
 *   const { ang, boost, mode, debug } = brain.decide(world);
 *
 * Units: world pixels, seconds, radians. World shape is documented in README.md.
 *
 * Every decision:
 *   1. index enemy bodies in a spatial hash (exact distance checks)
 *   2. predict where each nearby enemy head can go; which guesses to trust is
 *      learned per snake by checking them against what it then does
 *   3. flood the surroundings: the space we reach first, and for every spot the
 *      latest moment we can still leave it ahead of everyone ("late")
 *   4. search ~3 s of drivable paths over the actual pellets (the trail)
 *   5. pick a goal by payoff per second: escape / trail / food / hunt / encircle / roam
 *   6. simulate candidate moves two levels deep and score them
 */
const SlitherBrain = (function () {
  'use strict';

  const PI = Math.PI, TAU = PI * 2;
  const TICKS = 125;          // the game's physics unit is 8 ms
  const DT = 0.08;            // planning time step
  const L1_STEPS = 5;         // 0.40 s committed move
  const L2_STEPS = 14;        // 1.12 s follow-up
  const STEPS = L1_STEPS + L2_STEPS;
  const HASH = 100;           // spatial hash cell
  const CLR_MAX = 120;        // clearances above this are all "far"
  const GN = 49, GH = 24;     // flood grid is GN x GN, centred on us
  const FC = 160, FN = 31;    // food clusters: FN x FN cells of FC px, everything loaded
  const EC = 40, EN = 41;     // fine food grid for what a path would eat

  const DEFAULTS = {
    aggression: 1,            // scales how much a kill chance is worth
    boostCost: 14,            // while grazing; hunting, racing and fleeing pay far less
    hunt: 0.2,                // assumed chance that an intercept pays off
    room: 200,                // run for an exit when we control fewer cells than this
    border: 40,               // cost of having the map edge at our side
    threat: 30,               // cost of ending up in front of an enemy head
    pursuit: 0.3,             // extra weight on 'it is coming for us' when it is
    minBoostLen: 4,
    drift: 0,                 // pull toward busy areas while grazing (7 is mild; no gain in the simulator)
    encircle: true,
    steady: 4,                // cost per radian of changing our mind
    wrap: true,               // leave early when a body starts closing around us
    latency: 0.1,
    learn: true,              // per-snake motion model
    late: 0.7,                // seconds of head start we want to keep on the way out
    trap: 40,                 // cost of having none left
    trail: true,              // plan paths along the pellets
    greed: 1,                 // scales what food is worth against danger
    patience: 5,              // seconds to keep after one snake
    reserve: 16,              // body segments we would rather not boost away
    fear: 3,                  // how much worse dying is than missing food, when planning a trail
    dodge: 500,               // danger on the best route above which safety comes first
    scout: false,             // sprint to big deaths seen on the minimap (cost ~10% in the simulator: the food is gone by then)
    crowd: 0.28,              // how busy an area to roam toward, as a share of lit minimap cells
    shadow: true,             // run beside a snake to get ahead before cutting it off
    predator: true,           // pick prey by what it is worth and hunt it with a committed move
    hunger: 1,                // weight of a kill against food at hand
    swarm: 3,                 // this many tiny snakes close by: drop the calm act and run
    maxSelf: 120,             // segments; from here on we turn too slowly to chase, so encircle instead
    minSelf: 60,              // segments; below this, growing on leftovers beats hunting
    meal: 450,                // food at hand worth this per second comes before any hunt
    intercept: true,          // expect attackers to aim ahead of our nose
    poise: 14,                // boost cost with only tiny snakes around: slow turns tighter
    calm: true,               // when big, do not flee from tiny snakes
    bite: 100,                // segments' worth of a corpse we can hope to eat before it is gone
    far: 1500,                // distance over which a hunt gets less likely to come off
    minPrey: 25,              // segments; smaller ones leave too little to bother
    shy: 0.4,                 // how much each bystander lowers what a kill is worth
    graze: 90,                // a hunt must be worth at least this per second
    stamina: 14,              // seconds on one prey that is not getting cornered
    across: 140,              // how sharply to turn across its nose: smaller is sharper
    boxed: 0.6,               // prey with less of its freedom left than this gets ringed instead of cut off
    lead: 220,                // how far ahead to get before turning across its nose
    wide: 15,                // how wide to pass it
    probe: 10,                // half-seconds beyond a move that must still be drivable
    mapHunt: true,            // travel to big lone snakes seen on the minimap
    grip: 25,                  // how firmly to hold the attack line
    aligned: true,            // only sprint at prey along the attack line
    sprint: 12,                // push to boost while a move calls for speed
    wander: 0.3,              // prey that drifts less than this share of its speed gets ringed instead of cut off
    travel: 260,              // food worth less than this per second is only eaten on the way
  };

  const L1_TURNS = [0, 0.15, -0.15, 0.35, -0.35, 0.6, -0.6, 0.95, -0.95,
    1.35, -1.35, 1.85, -1.85, 2.4, -2.4, 3.05, -3.05];
  const L2_TURNS = [0, 0.5, -0.5, 1.2, -1.2, 2.6, -2.6];

  const norm = (a) => { a %= TAU; if (a > PI) a -= TAU; else if (a < -PI) a += TAU; return a; };
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const radius = (s) => 14.5 * s.sc;

  function create(options) {
    const opt = Object.assign({}, DEFAULTS, options);
    const turns = new Map(); // id -> smoothed turn rate of other snakes
    const nature = new Map(); // id -> what we have learned about how it moves
    const mem = { ang: null, want: null, boost: false, goal: null, roam: null, roamUntil: 0, orbit: null,
      chase: null, tired: new Map(), prey: null }; // chase: the hunt we are on; tired: snakes not worth another try yet

    // ---- obstacle store -------------------------------------------------
    let oN = 0, oCap = 4096;
    let ox = new Float32Array(oCap), oy = new Float32Array(oCap);
    let or = new Float32Array(oCap), oid = new Int32Array(oCap);
    let hx0 = 0, hy0 = 0, hw = 0;
    let head = new Int32Array(0);
    let nCap = 32768, nN = 0;
    let nNext = new Int32Array(nCap), nObs = new Int32Array(nCap);

    function addObstacle(x, y, r, id) {
      if (oN === oCap) {
        oCap *= 2;
        const g = (A, a) => { const b = new A(oCap); b.set(a); return b; };
        ox = g(Float32Array, ox); oy = g(Float32Array, oy);
        or = g(Float32Array, or); oid = g(Int32Array, oid);
      }
      ox[oN] = x; oy[oN] = y; or[oN] = r; oid[oN] = id;
      const k = oN++;
      const e = r + CLR_MAX;
      const x0 = Math.max(0, Math.floor((x - e - hx0) / HASH)), x1 = Math.min(hw - 1, Math.floor((x + e - hx0) / HASH));
      const y0 = Math.max(0, Math.floor((y - e - hy0) / HASH)), y1 = Math.min(hw - 1, Math.floor((y + e - hy0) / HASH));
      for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
        if (nN === nCap) {
          nCap *= 2;
          const a = new Int32Array(nCap); a.set(nNext); nNext = a;
          const b = new Int32Array(nCap); b.set(nObs); nObs = b;
        }
        const c = j * hw + i;
        nObs[nN] = k; nNext[nN] = head[c]; head[c] = nN++;
      }
    }

    // Distance from a point to the nearest body surface, ignoring one owner
    // (and our own body, id -1, unless withMe).
    function clearance(x, y, ignore, withMe) {
      const i = Math.floor((x - hx0) / HASH), j = Math.floor((y - hy0) / HASH);
      if (i < 0 || j < 0 || i >= hw || j >= hw) return CLR_MAX;
      let best = CLR_MAX;
      for (let n = head[j * hw + i]; n >= 0; n = nNext[n]) {
        const k = nObs[n], id = oid[k];
        if (id === ignore || (id === -1 && !withMe)) continue;
        const dx = ox[k] - x, dy = oy[k] - y, lim = best + or[k];
        if (lim <= 0) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 < lim * lim) best = Math.sqrt(d2) - or[k];
      }
      return best;
    }

    function addBody(s, id, cx, cy, range) {
      const r = radius(s), p = s.pts, gap = Math.max(12, r * 0.9);
      let px = s.x, py = s.y;
      if (Math.abs(px - cx) < range && Math.abs(py - cy) < range) addObstacle(px, py, r, id);
      for (let i = p.length - 1; i >= 0; i--) {
        const qx = p[i][0], qy = p[i][1];
        if (Math.abs(qx - cx) < range && Math.abs(qy - cy) < range) {
          const d = Math.hypot(qx - px, qy - py), n = d < 200 ? Math.max(1, Math.ceil(d / gap)) : 1;
          for (let k = 1; k <= n; k++) addObstacle(px + (qx - px) * k / n, py + (qy - py) * k / n, r, id);
        }
        px = qx; py = qy;
      }
    }

    // ---- motion ---------------------------------------------------------
    const turnRate = (w, scang, sp) => w.mamu * TICKS * scang * Math.min(1, sp / w.spangdv);

    // Writes n steps of motion into arrays; dir is a target heading, or
    // +/-Infinity to hold a full turn.
    function roll(w, s, st, target, tsp, n, X, Y, off) {
      let { x, y, a, sp } = st;
      for (let k = 0; k < n; k++) {
        sp += (tsp - sp) * 0.45;
        const m = turnRate(w, s.scang, sp) * DT;
        if (target === Infinity) a += m;
        else if (target === -Infinity) a -= m;
        else a += clamp(norm(target - a), -m, m);
        x += Math.cos(a) * sp * TICKS / 4 * DT;
        y += Math.sin(a) * sp * TICKS / 4 * DT;
        X[off + k] = x; Y[off + k] = y;
      }
      return { x, y, a, sp };
    }

    // ---- enemy modelling ------------------------------------------------
    // Compare what we guessed for this snake 0.4 s ago with where it went, and
    // keep a running idea of its temperament.
    function study(w, e) {
      const s = e.s;
      let N = nature.get(s.id);
      if (!N) nature.set(s.id, N = { lw: [0, 0, 0, 0, 0, 0], aggr: 0.5, dash: 0, seen: 0, t: w.t, asked: null });
      const dt = clamp(w.t - N.t, 0, 0.3); N.t = w.t; N.seen += dt;
      const q = N.asked;
      if (q && w.t >= q.t + q.lead) {
        if (w.t < q.t + q.lead + 0.15) {
          let top = -Infinity;
          for (let i = 0; i < 6; i++) {
            const err = Math.hypot(q.x[i] - s.x, q.y[i] - s.y);
            N.lw[i] = N.lw[i] * 0.8 - Math.min(4, err * err / 3200); if (N.lw[i] > top) top = N.lw[i];
          }
          for (let i = 0; i < 6; i++) N.lw[i] -= top;
        }
        N.asked = null;
      }
      const fast = s.sp > s.ssp + 1;
      N.dash += ((fast ? 1 : 0) - N.dash) * Math.min(1, dt / 4);
      if (e.d < 800) { // boosting at us counts, minding its own business near us counts the other way
        const want = clamp(0.25 + 1.4 * e.chase, 0, 1);
        N.aggr += (want - N.aggr) * Math.min(1, dt / (want > N.aggr ? 1 : 5));
      }
      return N;
    }

    function modelEnemies(w, me, mx, my, rich) {
      const out = [];
      if (nature.size > 400) for (const [id, n] of nature) if (w.t - n.t > 60) { nature.delete(id); turns.delete(id); }
      for (const s of w.snakes) {
        const d = Math.hypot(s.x - mx, s.y - my);
        if (d < 1500) out.push({ s, d, r: radius(s), hyps: [], opts: [] });
      }
      out.sort((a, b) => a.d - b.d);
      out.length = Math.min(out.length, 7);
      for (const e of out) {
        const s = e.s, boosting = s.sp > s.ssp + 1;
        const lead = Math.min(0.2, w.latency);
        const st = {
          x: s.x + Math.cos(s.ang) * s.sp * TICKS / 4 * lead,
          y: s.y + Math.sin(s.ang) * s.sp * TICKS / 4 * lead, a: s.ang, sp: s.sp,
        };
        e.hx = st.x; e.hy = st.y;
        const add = (target, tsp, weight) => {
          const X = new Float32Array(STEPS), Y = new Float32Array(STEPS);
          roll(w, s, st, target, tsp, STEPS, X, Y, 0);
          e.hyps.push({ X, Y, weight });
        };
        const cruise = boosting ? s.msp : s.ssp;
        const ahead = Math.min(350, e.d * 0.5);
        let toMe = Math.atan2(my + Math.sin(me.ang) * ahead - st.y, mx + Math.cos(me.ang) * ahead - st.x);
        if (opt.intercept && !mem.swarm) { // attackers steer for a spot just ahead of our nose at the moment they arrive
          const ux = Math.cos(me.ang), uy = Math.sin(me.ang), v = me.sp * TICKS / 4, vs = s.msp * TICKS / 4 * 0.95, nose = radius(me) + 70;
          let t = e.d / vs;
          for (let q = 0; q < 3; q++) t = Math.min(1.6, Math.hypot(mx + ux * (v * t + nose) - st.x, my + uy * (v * t + nose) - st.y) / vs);
          toMe = Math.atan2(my + uy * (v * t + nose) - st.y, mx + ux * (v * t + nose) - st.x);
        }
        // chase: 0..1, how much this looks like an attack on us
        const facing = Math.max(0, Math.cos(norm(toMe - s.ang)));
        const chase = clamp(1.3 - e.d / 700, 0, 1) * facing * (boosting ? 1 : 0.5);
        e.chase = chase;
        const c = opt.pursuit * chase, k = 1 - c;
        const was = turns.get(s.id), now = { t: w.t, a: s.ang, o: 0 };
        if (was && w.t - was.t < 0.4) {
          const dt = Math.max(0.001, w.t - was.t);
          now.o = was.o + (norm(s.ang - was.a) / dt - was.o) * Math.min(1, dt / 0.15);
        }
        turns.set(s.id, now);
        const drifting = Math.abs(norm(s.wang - s.ang)) < 0.03 ? now.o * 0.35 : 0;
        const N = study(w, e);
        let meal = null, md = 1000; // the corpse it is most likely after
        for (const q of rich) { const dd = Math.hypot(q.x - s.x, q.y - s.y); if (dd < md) { md = dd; meal = q; } }
        const toFood = meal ? Math.atan2(meal.y - st.y, meal.x - st.x) : s.ang;
        const P = [0.45 * k, 0.17 * k, 0.12 * k + c, 0.08 * k, 0.08 * k, meal ? 0.1 * k : 0];
        let sum = 0;
        for (let q = 0; q < P.length; q++) { if (opt.learn) P[q] *= 0.12 + 0.88 * Math.exp(N.lw[q]); sum += P[q]; }
        add(s.wang + drifting, cruise, P[0] / sum);
        add(s.ang, s.msp, P[1] / sum);
        add(toMe, s.msp, P[2] / sum);
        add(s.ang + 1, cruise, P[3] / sum);
        add(s.ang - 1, cruise, P[4] / sum);
        add(toFood, meal && md > 250 ? s.msp : cruise, P[5] / sum);
        if (!N.asked) N.asked = { t: w.t + 0.4 - lead, lead, x: e.hyps.map((h) => h.X[4]), y: e.hyps.map((h) => h.Y[4]) };
        e.nature = N;
        // 0 harmless .. 1 out to get us; unknown snakes start in the middle
        e.aggr = opt.learn ? N.aggr : 0.5;
        e.st = st;
      }
      return out;
    }

    // Which escape routes does this enemy have, given everything on the board?
    function enemyOptions(w, e) {
      const s = e.s;
      let open = 0;
      for (const [t, fast] of [[0, 0], [0.7, 0], [-0.7, 0], [1.6, 0], [-1.6, 0], [2.8, 0], [-2.8, 0], [0, 1], [0.8, 1], [-0.8, 1]]) {
        const X = new Float32Array(STEPS), Y = new Float32Array(STEPS);
        roll(w, s, e.st, s.ang + t, fast ? s.msp : s.ssp, STEPS, X, Y, 0);
        let blocked = false;
        for (let k = 0; k < STEPS && !blocked; k++) {
          if (clearance(X[k], Y[k], s.id, true) < e.r * 0.6) blocked = true;
          else if (Math.hypot(X[k] - w.map.cx, Y[k] - w.map.cy) > w.map.R) blocked = true;
        }
        e.opts.push({ X, Y, blocked });
        if (!blocked) open++;
      }
      e.open = open;
    }

    // ---- territory flood ------------------------------------------------
    const G = GN * GN;
    const gMine = new Float32Array(G), gFoe = new Float32Array(G), gClr = new Float32Array(G);
    const gLab = new Int8Array(G);
    const fV = new Float32Array(FN * FN), eV = new Float32Array(EN * EN), eSeen = new Int32Array(EN * EN);
    const eX = new Float64Array(EN * EN), eY = new Float64Array(EN * EN); // centre of the food in each cell
    let eMark = 0;
    const heapK = new Float32Array(G * 9), heapV = new Int32Array(G * 9);
    const gNav = new Float32Array(G), gPar = new Int32Array(G);
    const gLate = new Float32Array(G), gOwn = new Int8Array(G);
    let LATE_MAX = 6; // set per decision: open space must always read as safe
    let heapN = 0;
    function push(k, v) {
      let i = heapN++;
      while (i > 0) { const p = (i - 1) >> 1; if (heapK[p] <= k) break; heapK[i] = heapK[p]; heapV[i] = heapV[p]; i = p; }
      heapK[i] = k; heapV[i] = v;
    }
    let popK = 0;
    function pop() {
      const v = heapV[0]; popK = heapK[0];
      const k = heapK[--heapN], lv = heapV[heapN];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1; if (c >= heapN) break;
        if (c + 1 < heapN && heapK[c + 1] < heapK[c]) c++;
        if (heapK[c] >= k) break;
        heapK[i] = heapK[c]; heapV[i] = heapV[c]; i = c;
      }
      heapK[i] = k; heapV[i] = lv;
      return v;
    }
    const NB = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

    function flood(w, me, st, enemies, r, fastOk) {
      const cs = clamp(r * 1.8, 42, 95), x0 = st.x - (GH + 0.5) * cs, y0 = st.y - (GH + 0.5) * cs;
      const toI = (v, o) => Math.floor((v - o) / cs);
      for (let j = 0, c = 0; j < GN; j++) for (let i = 0; i < GN; i++, c++) {
        const x = x0 + (i + 0.5) * cs, y = y0 + (j + 0.5) * cs;
        const wall = w.map.R - Math.hypot(x - w.map.cx, y - w.map.cy);
        gClr[c] = Math.min(clearance(x, y, -1, false), wall);
        gMine[c] = gFoe[c] = Infinity; gLab[c] = -1;
      }
      // enemies first: earliest arrival of any enemy head
      heapN = 0;
      const steps = [];
      for (let ei = 0; ei < enemies.length; ei++) {
        const e = enemies[ei], small = e.s.pts.length < 15 ? 1.35 : 1; // a short body does not seal anything
        const pace = e.s.ssp * (e.s.sp > e.s.ssp + 1 ? 1.6 : 1.15 + 0.5 * Math.max(0, e.aggr - 0.5)) / small;
        steps.push(cs / (pace * TICKS / 4));
        const i = toI(e.hx, x0), j = toI(e.hy, y0);
        if (i < 0 || j < 0 || i >= GN || j >= GN) continue;
        const v = e.s.sp * TICKS / 4 * 1.15, tr = turnRate(w, e.s.scang, e.s.sp);
        for (let q = 0; q < 8; q++) {
          const a = i + NB[q][0], b = j + NB[q][1];
          if (a < 0 || b < 0 || a >= GN || b >= GN) continue;
          const c = b * GN + a, ta = Math.atan2(NB[q][1], NB[q][0]);
          const t = cs * (q & 1 ? 1.414 : 1) / v + Math.abs(norm(ta - e.s.ang)) / tr;
          if (t < gFoe[c]) { gFoe[c] = t; gOwn[c] = ei; push(t, c); }
        }
      }
      while (heapN) {
        const c = pop(); if (popK > gFoe[c] + 1e-6) continue;
        const foeStep = steps[gOwn[c]];
        const i = c % GN, j = (c - i) / GN;
        for (let q = 0; q < 8; q++) {
          const a = i + NB[q][0], b = j + NB[q][1];
          if (a < 0 || b < 0 || a >= GN || b >= GN) continue;
          const n = b * GN + a; if (gClr[n] < r * 0.35) continue;
          const t = popK + foeStep * (q & 1 ? 1.414 : 1);
          if (t < gFoe[n] - 1e-6) { gFoe[n] = t; gOwn[n] = gOwn[c]; push(t, n); }
        }
      }
      // then us, through cells we reach first
      heapN = 0;
      const v = me.ssp * TICKS / 4, tr = turnRate(w, me.scang, me.ssp), step = cs / v;
      gMine[GH * GN + GH] = 0;
      for (let q = 0; q < 8; q++) {
        const c = (GH + NB[q][1]) * GN + GH + NB[q][0];
        if (gClr[c] < r * 0.55) continue;
        const t = step * (q & 1 ? 1.414 : 1) + 0.6 * Math.abs(norm(Math.atan2(NB[q][1], NB[q][0]) - st.a)) / tr;
        gMine[c] = t; gLab[c] = q; push(t, c);
      }
      const area = new Float32Array(8), exits = new Float32Array(8);
      let total = 0, exitN = 0, safeC = -1, safeV = -Infinity;
      while (heapN) {
        const c = pop(); if (popK > gMine[c] + 1e-6) continue;
        if (popK > gFoe[c]) { gLab[c] = -2; continue; } // contested: enemy is there first
        const i = c % GN, j = (c - i) / GN, l = gLab[c];
        area[l]++; total++;
        const open = Math.min(gClr[c], CLR_MAX) - popK * 25;
        if (open > safeV) { safeV = open; safeC = c; }
        if (i === 0 || j === 0 || i === GN - 1 || j === GN - 1) { exits[l]++; exitN++; }
        for (let q = 0; q < 8; q++) {
          const a = i + NB[q][0], b = j + NB[q][1];
          if (a < 0 || b < 0 || a >= GN || b >= GN) continue;
          const n = b * GN + a; if (gClr[n] < r * 0.75) continue;
          const t = popK + step * (q & 1 ? 1.414 : 1);
          if (t < gMine[n] - 1e-6) { gMine[n] = t; gLab[n] = l; push(t, n); }
        }
      }
      // Shortest way past the bodies to anywhere, preferring roomy gaps.
      let ways = 0; // border cells we can physically reach, 192 in the open
      heapN = 0; gNav.fill(Infinity); gPar.fill(-1);
      const c0 = GH * GN + GH, roomy = r * 1.5 + 25;
      gNav[c0] = 0;
      for (let q = 0; q < 8; q++) {
        const c = c0 + NB[q][1] * GN + NB[q][0];
        if (gClr[c] < r * 0.6) continue;
        gNav[c] = step * (q & 1 ? 1.414 : 1) + 0.6 * Math.abs(norm(Math.atan2(NB[q][1], NB[q][0]) - st.a)) / tr;
        gPar[c] = c0; push(gNav[c], c);
      }
      while (heapN) {
        const c = pop(); if (popK > gNav[c] + 1e-6) continue;
        const i = c % GN, j = (c - i) / GN;
        if (i === 0 || j === 0 || i === GN - 1 || j === GN - 1) { ways++; continue; }
        for (let q = 0; q < 8; q++) {
          const n = c + NB[q][1] * GN + NB[q][0]; if (gClr[n] < r * 0.8) continue;
          const t = popK + step * (q & 1 ? 1.414 : 1) * (gClr[n] < roomy ? 1.7 : 1);
          if (t < gNav[n] - 1e-6) { gNav[n] = t; gPar[n] = c; push(t, n); }
        }
      }
      // Backwards from the edge of the grid: the latest time we can be at a cell
      // and still sprint out ahead of every enemy. Negative or -Infinity: too late.
      heapN = 0; gLate.fill(-Infinity);
      const fast = cs / ((fastOk ? me.msp * 0.9 : me.ssp) * TICKS / 4);
      LATE_MAX = GH * fast * 1.42 + 3;
      for (let k = 0; k < GN; k++) for (const c of [k, (GN - 1) * GN + k, k * GN, k * GN + GN - 1]) {
        if (gClr[c] < r * 0.8) continue;
        const L = Math.min(LATE_MAX, gFoe[c]); if (L > gLate[c]) { gLate[c] = L; push(-L, c); }
      }
      while (heapN) {
        const c = pop(), L = -popK; if (L < gLate[c] - 1e-6) continue;
        const i = c % GN, j = (c - i) / GN;
        for (let q = 0; q < 8; q++) {
          const a = i + NB[q][0], b = j + NB[q][1];
          if (a < 0 || b < 0 || a >= GN || b >= GN) continue;
          const n = b * GN + a; if (gClr[n] < r * 0.75 && n !== c0) continue;
          const t = Math.min(gFoe[n], L - fast * (q & 1 ? 1.414 : 1));
          if (t > gLate[n] + 1e-6 && t > -3) { gLate[n] = t; push(-t, n); }
        }
      }
      let late = gLate[c0];
      for (let q = 0; q < 8; q++) late = Math.max(late, gLate[c0 + NB[q][1] * GN + NB[q][0]] - fast);
      const pos = (c) => ({ x: x0 + (c % GN + 0.5) * cs, y: y0 + (Math.floor(c / GN) + 0.5) * cs });
      return { cs, x0, y0, area, exits, total, exitN, ways, late, step, safe: safeC >= 0 ? pos(safeC) : null, pos, toI };
    }

    // Head start left on the way out if we are at (x, y) t seconds from now.
    function spare(fl, x, y, t) {
      const c = cellOf(fl, x, y); if (c < 0) return LATE_MAX;
      let L = gLate[c];
      if (L === -Infinity) for (let q = 0; q < 8; q++) { const n = c + NB[q][1] * GN + NB[q][0]; if (n >= 0 && n < G && gLate[n] > L) L = gLate[n]; }
      return Math.max(-2, L - t);
    }

    // ---- goals ----------------------------------------------------------
    function cellOf(fl, x, y) {
      const i = fl.toI(x, fl.x0), j = fl.toI(y, fl.y0);
      return i >= 0 && j >= 0 && i < GN && j < GN ? j * GN + i : -1;
    }

    // Seconds to reach a point at cruise speed going around bodies, and the
    // grid cell to head for (the point's own, or the best way off the grid).
    function travel(fl, me, x, y) {
      const c = cellOf(fl, x, y);
      if (c >= 0) {
        if (gNav[c] < Infinity) return { t: gNav[c], c };
        for (let q = 0; q < 8; q++) { // the point itself may hug a body
          const n = c + NB[q][1] * GN + NB[q][0];
          if (n >= 0 && n < G && gNav[n] < Infinity) return { t: gNav[n] + fl.step, c: n };
        }
        return null;
      }
      let best = null;
      const v = me.ssp * TICKS / 4;
      const edge = (n) => {
        if (gNav[n] === Infinity) return;
        const p = fl.pos(n), t = gNav[n] + Math.hypot(x - p.x, y - p.y) / v;
        if (!best || t < best.t) best = { t, c: n };
      };
      for (let k = 0; k < GN; k++) { edge(k); edge((GN - 1) * GN + k); edge(k * GN); edge(k * GN + GN - 1); }
      return best;
    }

    // Farthest point of the route we can already steer straight at.
    function waypoint(fl, st, c, x, y, hard) {
      const clear = (ax, ay) => {
        const d = Math.hypot(ax - st.x, ay - st.y), n = Math.ceil(d / 40);
        for (let k = 1; k < n; k++) if (clearance(st.x + (ax - st.x) * k / n, st.y + (ay - st.y) * k / n, -1, false) < hard) return false;
        return true;
      };
      if (clear(x, y)) return { x, y };
      const route = [];
      for (let n = c; n >= 0 && route.length < 200; n = gPar[n]) route.push(n);
      for (let k = 0; k < route.length - 2; k++) { const p = fl.pos(route[k]); if (clear(p.x, p.y)) return p; }
      return fl.pos(route.length > 1 ? route[Math.max(0, route.length - 3)] : c);
    }

    // Bucket everything edible; returns coarse clusters, best first.
    function mapFood(w, st) {
      fV.fill(0); eV.fill(0); eX.fill(0); eY.fill(0);
      const fx0 = st.x - FN * FC / 2, fy0 = st.y - FN * FC / 2, ex0 = st.x - EN * EC / 2, ey0 = st.y - EN * EC / 2;
      const put = (f, k) => {
        const v = f.sz * f.sz * k;
        const i = Math.floor((f.x - fx0) / FC), j = Math.floor((f.y - fy0) / FC);
        if (i >= 0 && j >= 0 && i < FN && j < FN) fV[j * FN + i] += v;
        const a = Math.floor((f.x - ex0) / EC), b = Math.floor((f.y - ey0) / EC);
        if (a >= 0 && b >= 0 && a < EN && b < EN) { const c = b * EN + a; eV[c] += v; eX[c] += v * f.x; eY[c] += v * f.y; }
      };
      for (const f of w.foods) put(f, 1);
      for (const p of w.preys || []) put(p, 0.6);
      const list = [];
      for (let j = 0; j < FN; j++) for (let i = 0; i < FN; i++) {
        if (!fV[j * FN + i]) continue;
        let V = 0;
        for (let b = Math.max(0, j - 1); b <= Math.min(FN - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(FN - 1, i + 1); a++) V += fV[b * FN + a] * (a === i && b === j ? 1 : 0.5);
        const x = fx0 + (i + 0.5) * FC, y = fy0 + (j + 0.5) * FC;
        list.push({ i, j, V, x, y, q: V / (Math.hypot(x - st.x, y - st.y) / 180 + 0.8 + V / 2500) });
      }
      list.sort((a, b) => b.q - a.q);
      for (let c = 0; c < EN * EN; c++) if (eV[c]) { eX[c] /= eV[c]; eY[c] /= eV[c]; }
      return list;
    }

    // Everything the game has loaded, valued as food per second of effort.
    function pickFood(w, me, st, fl, enemies, r, list) {
      let best = null;
      const near = enemies.length ? enemies[0].d : Infinity;
      for (const c of list.slice(0, 14)) {
        const tr = travel(fl, me, c.x, c.y); if (!tr) continue;
        const rich = c.V > 700, eta = rich ? tr.t * me.ssp / me.msp : tr.t;
        // Food on the edge is where you get pinned; worth it only when alone.
        const wall = w.map.R - Math.hypot(c.x - w.map.cx, c.y - w.map.cy);
        let share = near > 1200 ? clamp(wall / 150, 0, 1) : clamp((wall - 120) / 400, 0, 1);
        for (const e of enemies) if (Math.hypot(e.hx - c.x, e.hy - c.y) / (e.s.msp * TICKS / 4) < eta) share *= 0.88;
        // Do not sprint into a pile we could not get out of again.
        if (opt.dodge) share *= clamp(0.15 + spare(fl, c.x, c.y, eta) / (opt.late * 2), 0.05, 1);
        let u = c.V * share / (eta + 0.8 + c.V / 2500);
        const g = mem.goal;
        if (g && g.kind === 'food' && Math.hypot(g.cx - c.x, g.cy - c.y) < FC * 1.3) u *= 1.3;
        if (!best || u > best.u) best = { kind: 'food', u, value: c.V, cx: c.x, cy: c.y, x: c.x, y: c.y, c: tr.c, eta };
      }
      if (best) { // aim at an actual pellet we can turn onto, not the cell centre
        let bs = 0;
        const turnR = me.ssp * TICKS / 4 / turnRate(w, me.scang, me.ssp);
        for (const f of w.foods) {
          if (Math.abs(f.x - best.cx) > FC || Math.abs(f.y - best.cy) > FC) continue;
          const dx = f.x - st.x, dy = f.y - st.y, d = Math.hypot(dx, dy), off = Math.abs(norm(Math.atan2(dy, dx) - st.a));
          const s = f.sz * f.sz / (d + turnR * off * (d < turnR * 2 ? 2.5 : 1) + 60);
          if (s > bs) { bs = s; best.x = f.x; best.y = f.y; }
        }
      }
      return best;
    }

    // Beam search over drivable paths: which ~3 s route eats the most without
    // hitting anything, crossing a likely enemy path or losing the way out?
    const TR_D = 12, TR_K = 3, TR_N = TR_D * TR_K, TR_SECS = TR_N * DT, BEAM = 11;
    const TR_T = [0, 0.3, -0.3, 0.65, -0.65, 1.05, -1.05];
    const cap = 2 + 2 * TR_D * BEAM;
    const tX = new Float32Array(cap * TR_K), tY = new Float32Array(cap * TR_K), tP = new Int32Array(cap);
    const tCells = Array.from({ length: cap }, () => []);
    const QX = new Float32Array(TR_K), QY = new Float32Array(TR_K);
    function trail(w, me, st, fl, enemies, r, hard, soft, canBoost, rich) {
      const ex0 = st.x - EN * EC / 2, ey0 = st.y - EN * EC / 2, reach = (r + 18) * (r + 18);
      const DEATH = 9000, close = enemies.filter((e) => e.d < 1000);
      const span = Math.ceil((r + 18) / EC);
      let best = null, n = 0;
      for (let b = 0; b < (canBoost ? 2 : 1); b++) {
        const tsp = b ? me.msp : me.ssp;
        tP[n] = -1; tCells[n].length = 0;
        let front = [{ s: st, id: n++, val: 0, food: 0, risk: 0, rank: 0, turn: 0 }];
        for (let d = 0; d < TR_D && front.length; d++) {
          const next = [];
          for (const f of front) for (const turn of TR_T) {
            const e = roll(w, me, f.s, f.s.a + turn, tsp, TR_K, QX, QY, 0);
            let val = f.val, food = f.food, risk = f.risk, dead = false; const cells = [];
            for (let k = 0; k < TR_K; k++) {
              const x = QX[k], y = QY[k], K = d * TR_K + k, t = (K + 1) * DT;
              const c = Math.min(clearance(x, y, -1, false), w.map.R - Math.hypot(x - w.map.cx, y - w.map.cy) - 20);
              if (c < hard) { dead = true; break; }
              if (c < soft + hard) { const q = 1 - (c - hard) / soft; val -= 90 * q * q; }
              if (K < STEPS) for (const g of close) { // likely head positions at that moment and just before
                const lim = g.r + hard, far = lim + 60;
                for (const H of g.hyps) for (let q = K; q >= 0 && q > K - 9; q -= 3) {
                  const dx = x - H.X[q], dy = y - H.Y[q], d2 = dx * dx + dy * dy;
                  if (d2 < lim * lim) { risk += DEATH * H.weight / TR_K; break; }
                  if (d2 < far * far) { risk += 500 * H.weight / TR_K; break; }
                }
              }
              const a = Math.floor((x - ex0) / EC), q = Math.floor((y - ey0) / EC);
              for (let j = q - span; j <= q + span; j++) for (let i = a - span; i <= a + span; i++) {
                if (i < 0 || j < 0 || i >= EN || j >= EN) continue;
                const z = j * EN + i; if (!eV[z]) continue;
                const dx = eX[z] - x, dy = eY[z] - y; if (dx * dx + dy * dy > reach) continue;
                let had = cells.includes(z);
                for (let p = f.id; !had && p >= 0; p = tP[p]) had = tCells[p].includes(z);
                if (had) continue;
                cells.push(z); food += eV[z]; val += eV[z] * Math.exp(-t / 5); // rivals eat it too: sooner is better
              }
            }
            if (dead) continue;
            const late = spare(fl, e.x, e.y, (d + 1) * TR_K * DT);
            if (late < opt.late) risk += 380 * Math.min(2, 1 - late / opt.late);
            if (b) val -= 34; // what boosting burns
            val -= 12 * Math.abs(turn - f.turn);
            let pull = 0; // more food waiting where this path ends
            for (const c of rich) { const v = c.V * 0.35 * Math.exp(-Math.hypot(c.x - e.x, c.y - e.y) / 350); if (v > pull) pull = v; }
            next.push({ s: e, par: f.id, val, food, risk, rank: val - risk * opt.fear + pull, turn, cells, X: [QX[0], QX[1], QX[2]], Y: [QY[0], QY[1], QY[2]], first: d ? f.first : f.s.a + turn });
          }
          next.sort((p, q) => q.rank - p.rank);
          front = [];
          for (const c of next) { // keep different paths, not eleven copies of one
            if (front.some((o) => Math.abs(o.s.x - c.s.x) + Math.abs(o.s.y - c.s.y) < 22 && Math.abs(norm(o.s.a - c.s.a)) < 0.4)) continue;
            c.id = n++; tP[c.id] = c.par; tCells[c.id] = c.cells;
            tX.set(c.X, c.id * TR_K); tY.set(c.Y, c.id * TR_K);
            front.push(c); if (front.length === BEAM) break;
          }
          if (d === TR_D - 1 && front.length && (!best || front[0].rank > best.rank + (mem.boost === !!b ? 0 : 60))) best = Object.assign({ b }, front[0]);
        }
      }
      if (!best) return null;
      const X = new Float32Array(TR_N), Y = new Float32Array(TR_N);
      for (let p = best.id, d = TR_D - 1; d >= 0; d--, p = tP[p]) for (let k = 0; k < TR_K; k++) { X[d * TR_K + k] = tX[p * TR_K + k]; Y[d * TR_K + k] = tY[p * TR_K + k]; }
      return { X, Y, b: best.b, val: best.val - best.risk * opt.fear, risk: best.risk, food: best.food, ang: best.first };
    }

    // Food within mouth reach of a simulated path, each cell counted once.
    function eaten(st, n, r) {
      const reach = r ? (r + 20) * (r + 20) : Infinity;
      const ex0 = st.x - EN * EC / 2, ey0 = st.y - EN * EC / 2; let s = 0; eMark++;
      for (let k = 0; k < n; k++) {
        const a = Math.floor((PX[k] - ex0) / EC), b = Math.floor((PY[k] - ey0) / EC);
        for (let j = b - 1; j <= b + 1; j++) for (let i = a - 1; i <= a + 1; i++) {
          if (i < 0 || j < 0 || i >= EN || j >= EN) continue;
          const c = j * EN + i; if (!eV[c] || eSeen[c] === eMark) continue;
          if (r) { const dx = eX[c] - PX[k], dy = eY[c] - PY[k]; if (dx * dx + dy * dy > reach) continue; }
          eSeen[c] = eMark; s += eV[c] * (1 - 0.4 * k / STEPS);
        }
      }
      return s;
    }

    // Kill by making a snake run into our side. Two stages, like good players do
    // it: run beside it until our head is in front, then turn across its path.
    function pickHunt(w, me, st, fl, enemies, r) {
      let best = null;
      const vb = me.msp * TICKS / 4 * 0.92, tr = turnRate(w, me.scang, me.msp);
      for (const e of enemies) {
        if (e.d > 950 || e.s.pts.length < 6) continue;
        const H = e.hyps[0], hx = Math.cos(e.s.ang), hy = Math.sin(e.s.ang);
        const along = (st.x - e.hx) * hx + (st.y - e.hy) * hy, lat = -(st.x - e.hx) * hy + (st.y - e.hy) * hx;
        const gap = e.r + r + 55, side = lat >= 0 ? 1 : -1;
        const fleeing = e.s.sp > e.s.ssp + 2 && e.chase < 0.3;
        // behind its head with little room to cut: overtake on this side first
        const pass = opt.shadow && !fleeing && along < gap * 0.7 && Math.abs(lat) < 420 && Math.abs(norm(st.a - e.s.ang)) < 1.7;
        for (let k = 2; k < STEPS; k++) {
          const dx = H.X[k] - H.X[k - 1], dy = H.Y[k] - H.Y[k - 1], d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
          const fwd = pass ? gap + 70 : gap, off = pass ? side * (e.r + r + 50) : 0;
          const x = H.X[k] + ux * fwd - uy * off, y = H.Y[k] + uy * fwd + ux * off;
          const turn = Math.abs(norm(Math.atan2(y - st.y, x - st.x) - st.a));
          const need = Math.hypot(x - st.x, y - st.y) / vb + 0.5 * turn / tr, t = (k + 1) * DT;
          if (need > t) continue;
          const c = cellOf(fl, x, y);
          if (c < 0 || gNav[c] === Infinity || (opt.late > 0 && gLate[c] - t < opt.late * 0.6)) break; // no kill is worth a one-way trip
          const cut = Math.abs(Math.sin(norm(Math.atan2(y - st.y, x - st.x) - e.s.ang)));
          const mass = Math.min(12000, e.s.pts.length * 120);
          // steady swimmers are easier to read than ones that keep turning
          const easy = opt.learn ? 0.6 + 0.8 * H.weight : 1;
          let u = opt.hunt * opt.aggression * easy * (pass ? 0.65 : 0.4 + 0.6 * cut) * mass / (t + 3);
          if (mem.goal && mem.goal.kind === 'hunt' && mem.goal.id === e.s.id) u *= 1.4;
          if (mem.tired.get(e.s.id) > w.t) u *= 0.15;
          if (!best || u > best.u) best = { kind: 'hunt', id: e.s.id, u, value: mass, x, y, c, pass };
          break;
        }
      }
      return best;
    }

    // ---- the hunter -----------------------------------------------------
    // True length of a snake from its width; some of its body may be off screen.
    const segs = (s) => Math.max(s.pts.length, s.sc < 5.99 ? Math.round(2 + 106 * (s.sc - 1)) : 0);
    // Food a snake of n segments leaves behind, in the same units as pellets.
    const carcass = (n) => 105 * n * (1 + 0.0035 * n);
    const RING = 720; // bodies this close to prey count as walls around it

    // Share of the directions still open to a snake, 1 = open water.
    function freedom(w, s) {
      let open = 0; const er = radius(s) * 0.8;
      for (let q = 0; q < 16; q++) {
        const cx = Math.cos(q * PI / 8), cy = Math.sin(q * PI / 8); let d = 60;
        while (d < RING && clearance(s.x + cx * d, s.y + cy * d, s.id, true) > er && Math.hypot(s.x + cx * d - w.map.cx, s.y + cy * d - w.map.cy) < w.map.R) d += 45;
        open += Math.min(RING, d) / RING;
      }
      return open / 16;
    }

    // Whom to kill: the meal it leaves us, the odds and the time it takes. Then
    // one of two moves that held up in thousands of simulated duels:
    //   cut:  pass wide, get well in front, only then turn across its nose
    //   coil: ring the place it is drifting to, one fast lap, then tighten slowly
    // A move is kept until it works, fails or takes too long.
    function pickPrey(w, me, st, fl, u, r, canBoost) {
      if (!opt.predator || me.pts.length < opt.minSelf) { mem.prey = null; return null; }
      if (u > opt.meal && !(mem.prey && mem.prey.open < 0.55)) return null; // eat first; a cornered one is worth finishing
      const P = mem.prey, room = me.pts.length; let best = null;
      if (P && w.t - P.seen > 2.5) mem.prey = null;
      for (const s of w.snakes) {
        const n = segs(s), d = Math.hypot(s.x - st.x, s.y - st.y);
        if (n < opt.minPrey || d > 2300) continue;
        const on = mem.prey && mem.prey.id === s.id, N = nature.get(s.id);
        if (!on && mem.tired.get(s.id) > w.t) continue;
        let rivals = 0; // they would eat with us, or cut us off meanwhile
        for (const o of w.snakes) if (o !== s && segs(o) >= 15 && Math.hypot(o.x - s.x, o.y - s.y) < 900) rivals++;
        // A long body is a long trail: others get what we cannot reach in time.
        const worth = carcass(n) * Math.min(1, opt.bite / n) / (1 + opt.shy * rivals);
        let odds = 0.4;
        odds *= Math.exp(-Math.max(0, d - 500) / opt.far);
        if (N) odds *= 1 - 0.4 * N.dash - 0.4 * Math.max(0, N.aggr - 0.6); // sprinters get away, attackers bite back
        if (Math.hypot(s.x - w.map.cx, s.y - w.map.cy) > w.map.R - 500) odds *= 0.6; // too easy to get pinned out there
        let v = opt.hunger * odds * worth / (Math.max(0, d - 400) / (canBoost ? 230 : 60) + 11);
        if (on) v *= 1.5 + 2.5 * Math.max(0, 0.75 - mem.prey.open) + (mem.prey.crossed ? 0.5 : 0);
        if (!best || v > best.v) best = { v, s, n, d, worth, rivals };
      }
      if (!best || best.v < Math.max(u, opt.graze)) return null;
      const { s, n, d, worth } = best, er = radius(s), need = r + er + 20;
      const ux = Math.cos(s.ang), uy = Math.sin(s.ang), sp = s.sp * TICKS / 4;
      if (!mem.prey || mem.prey.id !== s.id) mem.prey = { id: s.id, t: w.t, t0: 0, last: w.t, vx: ux * sp, vy: uy * sp, open: 1, how: null, side: 0, crossed: false, seen: w.t };
      const H = mem.prey, dt = clamp(w.t - H.last, 0, 0.3); H.last = H.seen = w.t;
      H.vx += (ux * sp - H.vx) * Math.min(1, dt / 2.5); H.vy += (uy * sp - H.vy) * Math.min(1, dt / 2.5);
      const open = freedom(w, s);
      if (open < H.open - 0.06) { H.open = open; H.t = w.t; } // the noose is closing: keep at it
      if (d > 900) H.t = Math.max(H.t, w.t - opt.stamina * 0.6);
      if (w.t - H.t > opt.stamina) { mem.tired.set(s.id, w.t + 25); mem.prey = null; return null; }

      const rx = st.x - s.x, ry = st.y - s.y, along = rx * ux + ry * uy, lat = -rx * uy + ry * ux;
      const straight = Math.hypot(H.vx, H.vy) / Math.max(60, sp), ringable = room * w.msl > TAU * 330 * 1.05;
      // Ringing only works on prey that is already half shut in, or dawdling.
      const boxed = ringable && (open < opt.boxed || straight < opt.wander);
      if (!H.how && d < 750) H.how = boxed ? 'coil' : 'cut';
      else if (H.how === 'cut' && !H.crossed && boxed) { H.how = 'coil'; H.side = 0; H.t0 = 0; }
      let h, fast;
      if (H.how === 'cut') {
        const gap = need + opt.lead;
        if (!H.crossed) {
          H.side = lat >= 0 ? 1 : -1;
          if (along > gap) { H.crossed = true; H.t0 = w.t; }
          h = Math.atan2(s.y + uy * (gap + 120) + ux * H.side * (need + opt.wide) - st.y, s.x + ux * (gap + 120) - uy * H.side * (need + opt.wide) - st.x);
        }
        if (H.crossed) {
          h = Math.atan2(s.y + uy * need - ux * H.side * opt.across - st.y, s.x + ux * need + uy * H.side * opt.across - st.x);
          if (along < -20 || w.t - H.t0 > 2) { H.crossed = false; H.t0 = 0; } // it got away with it: go again
        }
        fast = true;
      }
      if (H.how !== 'cut') { // also how we come in from afar
        const cx = s.x + H.vx / 180 * 240, cy = s.y + H.vy / 180 * 240, dc = Math.hypot(st.x - cx, st.y - cy), to = Math.atan2(st.y - cy, st.x - cx);
        if (!H.side) H.side = Math.sin(st.a - to) >= 0 ? 1 : -1;
        if (!H.t0 && dc < 460) H.t0 = w.t;
        const rho = Math.max(need * 1.3 + 40, 330 - (H.t0 ? (w.t - H.t0) * 40 : 0));
        h = to + H.side * (PI / 2 + clamp((dc - rho) / rho, -0.8, 1) * 1.1);
        fast = !H.t0 || w.t - H.t0 < 5;
      }
      return { kind: 'hunt', prey: true, id: s.id, how: H.how, u: best.v, value: worth, n, open, ang: h, x: st.x + Math.cos(h) * (fast ? 700 : 330), y: st.y + Math.sin(h) * (fast ? 700 : 330), c: -1, fast: fast && canBoost };
    }

    // The way out that we can sprint through with the most time to spare.
    function pickExit(me, fl) {
      const fast = me.ssp / me.msp; let best = null;
      const look = (n) => {
        if (gNav[n] === Infinity) return;
        const t = gNav[n] * fast; if (best && best.s > 1.5 - 0.35 * t) return;
        let slack = 1.5;
        for (let c = n, k = 0; c >= 0 && k < 200; c = gPar[c], k++) slack = Math.min(slack, gFoe[c] - gNav[c] * fast);
        const s = Math.max(-1.5, slack) - 0.35 * t;
        if (!best || s > best.s) best = { s, slack, c: n };
      };
      for (let k = 0; k < GN; k += 2) { look(k); look((GN - 1) * GN + k); look(k * GN); look(k * GN + GN - 1); }
      if (!best) return null;
      const p = fl.pos(best.c);
      return { kind: 'exit', x: p.x, y: p.y, c: best.c, value: 0, slack: best.slack };
    }

    // How far around us does a single body reach, and where is the way out?
    const BINS = 36;
    function wrapped(w, st, r) {
      const seen = new Uint8Array(BINS), all = new Uint8Array(BINS);
      let cover = 0, who = null;
      for (const s of w.snakes) {
        if (s.pts.length < 25) continue;
        seen.fill(0);
        let px = s.x, py = s.y;
        for (let i = s.pts.length - 1; i >= 0; i--) {
          const x = s.pts[i][0], y = s.pts[i][1];
          for (const [ax, ay] of [[x, y], [(x + px) / 2, (y + py) / 2]]) {
            const d = Math.hypot(ax - st.x, ay - st.y);
            if (d < 850 + r) seen[Math.floor((Math.atan2(ay - st.y, ax - st.x) + PI) / TAU * BINS) % BINS] = 1;
          }
          px = x; py = y;
        }
        let n = 0; for (let k = 0; k < BINS; k++) { n += seen[k]; if (seen[k]) all[k] = 1; }
        if (n / BINS > cover) { cover = n / BINS; who = s; }
      }
      if (cover < 0.45) return null;
      let best = 0, at = 0, run = 0; // widest open arc
      for (let k = 0; k < BINS * 2; k++) {
        if (all[k % BINS]) run = 0; else if (++run > best && run <= BINS) { best = run; at = k - (run - 1) / 2; }
      }
      if (!best) return null;
      return { cover, gap: norm((at + 0.5) / BINS * TAU - PI), width: best / BINS, who };
    }

    // A clump of minimap cells going dark within ~2 s is a big snake that just
    // died: its food is lying there even though we cannot see it yet.
    const mmOld = []; let mmAt = -Infinity; const hot = [];
    function watchMap(w) {
      const mm = w.minimap; if (!mm || !(mm.sz > 0) || w.t - mmAt < 1) return;
      if (w.t - mmAt > 3) mmOld.length = 0;
      mmAt = w.t;
      const sz = mm.sz, now = Uint8Array.from(mm.data.subarray ? mm.data.subarray(0, sz * sz) : mm.data), was = mmOld.length > 1 ? mmOld.shift() : null;
      mmOld.push(now);
      for (let i = hot.length - 1; i >= 0; i--) if (w.t - hot[i].t > 14) hot.splice(i, 1);
      if (!was || was.length !== now.length) return;
      const px = 2 * w.map.R / sz, B = 3;
      let best = null;
      for (let j = B; j < sz - B; j += 2) for (let i = B; i < sz - B; i += 2) {
        let a = 0, b = 0;
        for (let v = -B; v <= B; v++) for (let u = -B; u <= B; u++) { const c = (j + v) * sz + i + u; if (was[c]) a++; if (now[c]) b++; }
        const lost = a - b; if (lost < 7 || b > a * 0.35) continue;
        if (!best || lost > best.n) best = { n: lost, i, j };
      }
      if (!best) return;
      const x = w.map.cx - w.map.R + (best.i + 0.5) * px, y = w.map.cy - w.map.R + (best.j + 0.5) * px;
      if (!hot.some((h) => Math.hypot(h.x - x, h.y - y) < 900)) hot.push({ x, y, t: w.t, n: best.n });
    }

    // Big and alone: joined-up minimap cells are one snake (or a tangle), so a
    // long piece with little else around it is the prey worth travelling to.
    function scoutPrey(w, st) {
      const mm = w.minimap; if (!mm || !(mm.sz > 0)) return null;
      const sz = mm.sz, px = 2 * w.map.R / sz, seen = new Uint8Array(sz * sz), stack = [], cells = [];
      const x0 = w.map.cx - w.map.R, y0 = w.map.cy - w.map.R;
      let best = null;
      for (let c0 = 0; c0 < sz * sz; c0++) {
        if (!mm.data[c0] || seen[c0]) continue;
        cells.length = 0; stack.push(c0); seen[c0] = 1; let X = 0, Y = 0;
        while (stack.length) {
          const c = stack.pop(), i = c % sz, j = (c - i) / sz; cells.push(c); X += i; Y += j;
          for (let b = Math.max(0, j - 1); b <= Math.min(sz - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(sz - 1, i + 1); a++) {
            const n = b * sz + a; if (mm.data[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
          }
        }
        const segsHere = cells.length * px / w.msl; if (segsHere < 45) continue;
        const mi = X / cells.length, mj = Y / cells.length, x = x0 + (mi + 0.5) * px, y = y0 + (mj + 0.5) * px;
        const d = Math.hypot(x - st.x, y - st.y);
        if (d < 1500 || d > 8000 || Math.hypot(x - w.map.cx, y - w.map.cy) > w.map.R * 0.88) continue; // nearer ones we can see for ourselves
        const R = Math.ceil(1300 / px); let around = -cells.length;
        for (let j = Math.max(0, Math.round(mj) - R); j <= Math.min(sz - 1, mj + R); j++) for (let i = Math.max(0, Math.round(mi) - R); i <= Math.min(sz - 1, mi + R); i++) if (mm.data[j * sz + i]) around++;
        const v = carcass(Math.min(300, segsHere)) / (1 + 0.12 * Math.max(0, around)) / (d / 220 + 15);
        if (!best || v > best.v) best = { v, x, y };
      }
      return best;
    }

    // Use the minimap to find somewhere worth being when nothing is in view.
    function pickRoam(w) {
      const { me } = w, st = { x: me.x, y: me.y, a: me.ang };
      if (opt.scout) {
        let bh = null, hv = 0; // still worth it when we get there?
        for (const h of hot) {
          const d = Math.hypot(h.x - st.x, h.y - st.y), eta = d / (me.msp * TICKS / 4) + (w.t - h.t);
          if (d < 1200 || d > 5000) continue;
          const v = h.n / (eta + 4); if (v > hv) { hv = v; bh = h; }
        }
        if (bh) return { kind: 'roam', hot: true, x: bh.x, y: bh.y, value: 0 };
      }
      if (mem.roam && w.t < mem.roamUntil && Math.hypot(mem.roam.x - st.x, mem.roam.y - st.y) > 500) return mem.roam;
      if (opt.mapHunt && opt.predator && me.pts.length > 45) {
        const p = scoutPrey(w, st);
        if (p) { mem.roam = { kind: 'roam', prey: false, scouted: true, x: p.x, y: p.y, value: 0 }; mem.roamUntil = w.t + 6; return mem.roam; }
      }
      const { cx, cy, R } = w.map;
      const mm = w.minimap, want = opt.crowd * (me.score > 3000 ? 1.6 : 1);
      let best = null, bs = -Infinity;
      for (let k = 0; k < 32; k++) {
        const a = k * TAU / 16, d = k < 16 ? 2500 : 5000;
        const x = st.x + Math.cos(a) * d, y = st.y + Math.sin(a) * d;
        const edge = Math.hypot(x - cx, y - cy) / R;
        if (edge > 0.85) continue;
        let dens = 0;
        if (mm && mm.sz > 0) {
          const mi = Math.round(mm.sz / 2 * (1 + (x - cx) / R)), mj = Math.round(mm.sz / 2 * (1 + (y - cy) / R));
          let n = 0;
          for (let j = mj - 4; j <= mj + 4; j++) for (let i = mi - 4; i <= mi + 4; i++) {
            if (i < 0 || j < 0 || i >= mm.sz || j >= mm.sz) continue;
            n++; dens += mm.data[j * mm.sz + i] ? 1 : 0;
          }
          if (n) dens /= n;
        }
        const s = -Math.abs(dens - want) * 2 - edge * 0.5 - 0.15 * Math.abs(norm(a - st.a)) - (k >= 16 ? 0.1 : 0);
        if (s > bs) { bs = s; best = { kind: 'roam', x, y, value: 0 }; }
      }
      mem.roam = best || { kind: 'roam', x: cx, y: cy, value: 0 };
      mem.roamUntil = w.t + 15;
      return mem.roam;
    }

    // Wrap our body around a smaller snake once we are long enough to do it.
    function pickEncircle(w, me, st, enemies, r) {
      if (!opt.encircle || me.len < 1800) { mem.orbit = null; return null; }
      let best = null;
      for (const e of enemies) {
        const eLen = e.s.pts.length * w.msl;
        const need = Math.max(170 + r + e.r * 2, Math.min(eLen * 0.3, 420) + r);
        const rho = Math.max(need, Math.min(e.d, need * 1.5));
        if (e.d > need * 2.2 || me.len < TAU * rho * 1.15 || e.s.sp > e.s.ssp + 2) continue;
        let others = 0;
        for (const o of enemies) if (o !== e && Math.hypot(o.hx - e.hx, o.hy - e.hy) < need * 1.8) others++;
        if (others) continue;
        const s = -e.d + (mem.orbit && mem.orbit.id === e.s.id ? 400 : 0);
        if (!best || s > best.s) best = { s, e, need };
      }
      if (!best) { mem.orbit = null; return null; }
      const { e, need } = best, s = e.s;
      const cx = e.hx + Math.cos(s.ang) * 60, cy = e.hy + Math.sin(s.ang) * 60;
      const to = Math.atan2(st.y - cy, st.x - cx), d = Math.hypot(st.x - cx, st.y - cy);
      if (!mem.orbit || mem.orbit.id !== s.id) {
        mem.orbit = { id: s.id, dir: Math.sin(st.a - to) >= 0 ? 1 : -1 };
      }
      const pull = clamp((d - need) / need, -0.8, 1) * 1.1;
      const h = to + mem.orbit.dir * (PI / 2 + pull);
      return { kind: 'encircle', x: st.x + Math.cos(h) * 400, y: st.y + Math.sin(h) * 400, value: 60, id: s.id };
    }

    // Is there a drivable way on from the end of a planned move? Catches alleys
    // between bodies that lead nowhere and are too narrow to turn round in.
    // Returns how much of the wanted distance is drivable, 0..1.
    const OX = new Float32Array(6), OY = new Float32Array(6), OUT_T = [0, 0.7, -0.7, 1.6, -1.6], tried = new Set();
    function outlet(w, me, st, hard, depth) {
      let deep = 0, nodes = 0; tried.clear();
      const go = (s, d) => {
        if (d > deep) deep = d;
        if (d >= depth || nodes > 260) return true;
        for (const t of OUT_T) {
          const e = roll(w, me, s, s.a + t, me.ssp, 6, OX, OY, 0); let ok = true; nodes++;
          for (let k = 0; k < 6 && ok; k++) ok = Math.min(clearance(OX[k], OY[k], -1, false), w.map.R - Math.hypot(OX[k] - w.map.cx, OY[k] - w.map.cy) - 20) >= hard;
          if (!ok) continue;
          const key = (Math.round(e.x / 24) & 1023) * 16384 + (Math.round(e.y / 24) & 1023) * 16 + (Math.round(e.a / (PI / 6)) & 15);
          if (tried.has(key)) continue;
          tried.add(key);
          if (go(e, d + 1)) return true;
        }
        return false;
      };
      go(st, 0);
      return deep / depth;
    }

    // ---- main -----------------------------------------------------------
    const PX = new Float32Array(STEPS), PY = new Float32Array(STEPS);

    function decide(w) {
      const me = w.me, r = radius(me);
      // Several tiny snakes closing in on a big one is the one case where the plain
      // reflexes (run, no second-guessing) survive more often.
      let tinies = 0;
      if (me.pts.length >= 60) for (const s of w.snakes) if (segs(s) < 15 && Math.hypot(s.x - me.x, s.y - me.y) < 900) tinies++;
      mem.swarm = tinies >= opt.swarm;
      if (w.latency == null) w.latency = opt.latency;
      // Where we will be when this command lands.
      const lead = clamp(w.latency, 0, 0.3), m0 = turnRate(w, me.scang, me.sp) * lead;
      const a0 = me.ang + (mem.ang == null ? 0 : clamp(norm(mem.ang - me.ang), -m0, m0));
      const am = me.ang + norm(a0 - me.ang) / 2;
      const st = {
        x: me.x + Math.cos(am) * me.sp * TICKS / 4 * lead,
        y: me.y + Math.sin(am) * me.sp * TICKS / 4 * lead, a: a0, sp: me.sp,
      };

      // 1. obstacles
      const range = 2100;
      hx0 = st.x - range; hy0 = st.y - range; hw = Math.ceil(range * 2 / HASH);
      if (head.length !== hw * hw) head = new Int32Array(hw * hw);
      head.fill(-1); oN = 0; nN = 0;
      for (const s of w.snakes) addBody(s, s.id, st.x, st.y, range);
      addBody(me, -1, st.x, st.y, range);

      // 2. enemies, 3. territory
      if (opt.scout) watchMap(w);
      const list = mapFood(w, st), rich = list.filter((c) => c.V > 700).slice(0, 8);
      const enemies = modelEnemies(w, me, st.x, st.y, rich);
      const canBoost = me.pts.length > opt.minBoostLen;
      const hard = r * 0.8 + 4, soft = r * 1.1 + 26;
      const fl = flood(w, me, st, enemies, r, canBoost);
      const old = opt.late <= 0; // compare against the pre-1.3 rules
      const prey = enemies.filter((e) => e.d < 650 + r * 2).slice(0, 3);
      for (const e of prey) enemyOptions(w, e);

      // 4. goal
      const near = enemies.length ? enemies[0].d : Infinity;
      const trapped = fl.ways === 0; // sealed in by bodies: only then is curling up right
      const tight = !trapped && (old ? fl.ways < 30 || fl.total < 40 || (fl.total < opt.room && fl.ways < 165)
        : fl.late < opt.late * 0.6 && fl.ways < 185); // about to lose the last way out
      const food = pickFood(w, me, st, fl, enemies, r, list);
      const tr = opt.trail && !trapped ? trail(w, me, st, fl, enemies, r, hard, soft, canBoost, rich) : null;
      const ring = trapped || (opt.predator && me.pts.length >= opt.minSelf && me.pts.length < opt.maxSelf) ? null : pickEncircle(w, me, st, enemies, r);
      const wr = opt.wrap && !trapped ? wrapped(w, st, r) : null;
      // Tiny ones after a big snake are pests: sidestep them, do not burn body running.
      const pest = (e) => opt.calm && !mem.swarm && me.pts.length >= 60 && segs(e.s) < 15;
      const chased = enemies.some((e) => e.chase > 0.45 && e.s.sp > e.s.ssp + 1 && !pest(e));
      const exit = !trapped && (tight || (wr && wr.cover > 0.5 && (old || fl.late < 1.6))) ? pickExit(me, fl) : null;
      const income = tr ? tr.val / TR_SECS * opt.greed : 0, u = Math.max(food ? food.u : 0, income);
      const hunt = trapped || tight || (opt.trail && !tr) ? null : opt.predator && me.pts.length >= opt.minSelf && me.pts.length < opt.maxSelf ? pickPrey(w, me, st, fl, u, r, canBoost) : pickHunt(w, me, st, fl, enemies, r);
      let goal, mode;
      if (trapped && fl.safe) { goal = { kind: 'safe', x: fl.safe.x, y: fl.safe.y, value: 40, c: -1 }; mode = 'trapped'; }
      else if (exit) { goal = exit; mode = 'escape'; }
      else if (tr && opt.dodge && tr.risk > opt.dodge) { // even the best route is risky: take that one, not the shiny one
        goal = { kind: 'dodge', x: tr.X[8], y: tr.Y[8], value: tr.food, u: 0, c: -1 }; mode = 'dodge';
      } else if (ring && u < 500) { goal = ring; mode = 'encircle'; }
      else if (hunt && hunt.u > u) { goal = hunt; mode = 'hunt'; }
      else if (tr && tr.food > 60 && income >= Math.max(opt.travel, food && food.eta > 1.5 ? food.u * 1.15 : 0)) {
        goal = { kind: 'trail', x: tr.X[8], y: tr.Y[8], value: tr.food, u: income, c: -1 }; mode = tr.food > 700 ? 'feast' : 'eat';
      } else if (opt.travel && u < opt.travel && me.score > 60) { goal = pickRoam(w); mode = 'roam'; } // crumbs: eat them on the way to somewhere better
      else if (food && food.value > 25) { goal = food; mode = food.value > 700 ? 'feast' : 'eat'; }
      else { goal = pickRoam(w); mode = 'roam'; }
      const feast = (goal.kind === 'food' || goal.kind === 'trail') && goal.value > 700;
      mem.goal = goal;
      // A hunt that has not paid off after a few seconds is only burning us up.
      if (goal.kind === 'hunt' && !goal.prey) {
        if (!mem.chase || mem.chase.id !== goal.id) mem.chase = { id: goal.id, t: w.t };
        else if (w.t - mem.chase.t > opt.patience) { mem.tired.set(goal.id, w.t + 15); mem.chase = null; }
      } else if (mem.chase && w.t - mem.chase.t > opt.patience * 2) mem.chase = null;
      if (mem.tired.size > 50) mem.tired.clear();
      // Keep enough body to sprint out of trouble.
      const thin = clamp((opt.reserve - me.pts.length) / 8, 0, 1);
      // Small pellets are everywhere, so graze in the direction of the action.
      let drift = null;
      if (opt.drift && mode === 'eat' && me.score > 150 && near > 500) {
        const p = pickRoam(w); drift = Math.atan2(p.y - st.y, p.x - st.x);
      }
      const aim = goal.c >= 0 ? waypoint(fl, st, goal.c, goal.x, goal.y, hard) : goal;
      const gdx = aim.x - st.x, gdy = aim.y - st.y, gd = Math.hypot(gdx, gdy), gAng = Math.atan2(gdy, gdx);
      const gw = goal.kind === 'dodge' ? 35 : goal.kind === 'trail' ? clamp(12 + goal.u * 0.03, 12, 60) : goal.kind === 'food' ? clamp(10 + goal.u * 0.05, 12, 45) : goal.kind === 'roam' ? (goal.hot ? 22 : 12)
        : goal.kind === 'exit' ? 45 : goal.prey ? 45 : goal.kind === 'hunt' ? 32 : goal.kind === 'safe' ? 25 : 30;
      const pests = enemies.some((e) => e.d < 500 && pest(e)) && !enemies.some((e) => e.d < 500 && !pest(e));
      const boostCost = pests && !(goal.prey && goal.fast) ? opt.poise : goal.kind === 'exit' || goal.kind === 'dodge' || chased ? 0 : feast ? 3 + 4 * thin : goal.hot ? 5 + 20 * thin : goal.prey ? (goal.fast ? -opt.sprint : 14) + 20 * thin : goal.kind === 'hunt' ? 4 + 20 * thin : opt.boostCost + 10 * thin;
      const cruise = me.ssp * TICKS / 4 * STEPS * DT; // px covered per plan without boost

      // Territory by direction, normalised
      const terr = new Float32Array(8);
      let tMax = 1;
      for (let q = 0; q < 8; q++) { terr[q] = fl.area[q] + fl.exits[q] * 6; if (terr[q] > tMax) tMax = terr[q]; }
      const tw = trapped ? 30 : tight ? 45 : 16;

      // 5. candidates
      const headings = L1_TURNS.map((t) => st.a + t);
      headings.push(gAng);
      const pHit = new Float32Array(enemies.length * 8);
      const cands = [];

      // Runs path steps [from,to); returns {t, soft penalty}; accumulates pHit.
      const walk = (from, to, res) => {
        for (let k = from; k < to; k++) {
          const x = PX[k], y = PY[k], tw1 = 1 - k / (STEPS + 6);
          const wall = w.map.R - Math.hypot(x - w.map.cx, y - w.map.cy);
          const c = Math.min(clearance(x, y, -1, false), wall - 20);
          if (c < hard) { res.t = k; return; }
          if (c < soft + hard) { const q = 1 - (c - hard) / soft; res.pen += q * q * tw1; }
          for (let ei = 0; ei < enemies.length; ei++) {
            const e = enemies[ei];
            const reach = e.r + hard + (k + 1) * DT * 480;
            const ddx = x - e.hx, ddy = y - e.hy;
            if (ddx * ddx + ddy * ddy > reach * reach) continue;
            const lim = e.r + hard, lim2 = lim * lim;
            for (let h = 0; h < e.hyps.length; h++) {
              if (pHit[ei * 8 + h]) continue;
              const H = e.hyps[h];
              for (let q = k; q >= 0;) { // a head moves < 36 px per step, so skip ahead
                const dx = x - H.X[q], dy = y - H.Y[q], d2 = dx * dx + dy * dy;
                if (d2 < lim2) { pHit[ei * 8 + h] = 1.15 - 0.65 * k / STEPS; break; }
                q -= Math.max(1, Math.floor((Math.sqrt(d2) - lim) / 36));
              }
            }
          }
        }
        res.t = to;
      };
      const hypRisk = () => {
        let s = 1;
        for (let ei = 0; ei < enemies.length; ei++) {
          let p = 0; const H = enemies[ei].hyps;
          for (let h = 0; h < H.length; h++) p += Math.min(1, pHit[ei * 8 + h]) * H[h].weight;
          s *= 1 - Math.min(1, p);
        }
        return 1 - s;
      };

      // Being just ahead of someone's mouth is where snakes get cut off.
      const threatAt = (x, y, k) => {
        let s = 0, top = 0; // the worst one counts fully, so a crowd is not paralysing
        for (const e of enemies) {
          if (e.d > 900) continue;
          const H = e.hyps[0], dx = x - H.X[k], dy = y - H.Y[k], d = Math.hypot(dx, dy) + 1;
          const a = e.s.ang, front = (dx * Math.cos(a) + dy * Math.sin(a)) / d;
          let v = Math.exp(-Math.max(0, d - e.r - r) / 220) * (0.35 + 0.65 * Math.max(0, front)) * (0.6 + 0.6 * e.chase) * (0.9 + 0.9 * Math.max(0, e.aggr - 0.5));
          s += v; if (v > top) top = v;
        }
        return top + 0.25 * (s - top);
      };

      const edgeAt = (x, y) => {
        const q = 1 - (w.map.R - Math.hypot(x - w.map.cx, y - w.map.cy)) / (260 + r * 3);
        return q > 0 ? q * q * opt.border * (near < 1200 ? 1 : 0.4) : 0;
      };
      // Eat in the crowd as long as the way out stays ours.
      const trapAt = (x, y, k) => old || trapped ? 0 : opt.trap * clamp(1 - spare(fl, x, y, (k + 1) * DT) / opt.late, 0, 1.6);
      const kw = 26 * opt.aggression * (goal.kind === 'hunt' ? 1.6 : 1);
      const saved = new Float32Array(pHit.length);
      if (tr) headings.push(null); // the planned trail itself
      for (let b = 0; b < (canBoost ? 2 : 1); b++) for (let h of headings) {
        const tsp = b ? me.msp : me.ssp, own = h === null;
        if (own && b !== tr.b) continue;
        let mid;
        if (own) { h = tr.ang; for (let k = 0; k < L1_STEPS; k++) { PX[k] = tr.X[k]; PY[k] = tr.Y[k]; } }
        else mid = roll(w, me, st, h, tsp, L1_STEPS, PX, PY, 0);
        pHit.fill(0);
        const r1 = { t: 0, pen: 0 };
        walk(0, L1_STEPS, r1);
        let risk = 1, pen = r1.pen, alive = 0, bx = null, by = null, bestProg = -1, killBest = 0, threat = 0, gainBest = 0, leaf = null;
        if (r1.t < L1_STEPS) risk = 1.6 - 0.1 * r1.t;
        else {
          saved.set(pHit);
          let bestV = -Infinity;
          for (const t2 of own ? [0] : L2_TURNS) {
            pHit.set(saved);
            let fin = null;
            if (own) for (let k = L1_STEPS; k < STEPS; k++) { PX[k] = tr.X[k]; PY[k] = tr.Y[k]; }
            else fin = roll(w, me, mid, t2 === 0 ? h : mid.a + t2, tsp, L2_STEPS, PX, PY, L1_STEPS);
            const r2 = { t: 0, pen: r1.pen };
            walk(L1_STEPS, STEPS, r2);
            const full = r2.t >= STEPS;
            if (full) alive++;
            const rk = Math.min(1, hypRisk() + (full ? 0 : 1 - 0.45 * r2.t / STEPS));
            // progress to goal
            const e = Math.min(r2.t, STEPS) - 1;
            let dmin = Infinity;
            for (let k = 0; k <= e; k += 2) { const d = Math.hypot(aim.x - PX[k], aim.y - PY[k]); if (d < dmin) dmin = d; }
            const dend = Math.hypot(aim.x - PX[e], aim.y - PY[e]);
            const prog = (gd - (dmin < r + 25 ? 0 : 0.7 * dend + 0.3 * dmin)) / cruise;
            const gain = opt.trail ? opt.greed * 85 * (1 - Math.exp(-eaten(st, e + 1, r) / 2500)) : 55 * (1 - Math.exp(-eaten(st, e + 1) / 1000));
            // attack: how many of each prey's exits does this path close?
            let kill = 0;
            if (rk < 0.45) for (const p of prey) {
              if (!p.open) continue;
              let shut = 0;
              const lim = r + p.r * 0.75, lim2 = lim * lim;
              for (const o of p.opts) {
                if (o.blocked) continue;
                let hit = false;
                for (let k = 0; k <= e && !hit; k++) for (let q = Math.max(0, k - 12); q <= k; q++) {
                  const dx = o.X[k] - PX[q], dy = o.Y[k] - PY[q];
                  if (dx * dx + dy * dy < lim2) { hit = true; break; }
                }
                if (hit) shut++;
              }
              const f = shut / p.open, left = (p.open - shut) / p.opts.length;
              const worth = 0.6 + Math.min(1.2, p.s.pts.length / 90);
              kill += worth * f * f * (1 - left) * (shut === p.open ? 1.8 : 1);
            }
            const th = e >= 0 ? threatAt(PX[e], PY[e], e) + edgeAt(PX[e], PY[e]) / opt.threat + trapAt(PX[e], PY[e], e) / opt.threat : 0;
            const v = -120 * rk - opt.threat * th - 14 * r2.pen + gw * clamp(prog, -1, 2.4) + gain + kw * kill;
            if (v > bestV) {
              bestV = v; leaf = !full ? null : fin || { x: PX[e], y: PY[e], a: Math.atan2(PY[e] - PY[e - 1], PX[e] - PX[e - 1]), sp: tsp }; risk = rk; pen = r2.pen; bestProg = prog; killBest = kill; threat = th; gainBest = gain;
              bx = Array.from(PX.subarray(0, r2.t)); by = Array.from(PY.subarray(0, r2.t));
            }
          }
          if (!own) risk += 0.12 * (1 - alive / L2_TURNS.length);
        }
        const q = ((norm(h) + TAU) % TAU) / (PI / 4), q0 = Math.floor(q) % 8, fq = q - Math.floor(q);
        const T = (terr[q0] * (1 - fq) + terr[(q0 + 1) % 8] * fq) / tMax;
        let score = -120 * risk - opt.threat * threat - 14 * pen + gw * clamp(bestProg, -1, 2.4) + gainBest + kw * killBest + tw * T;
        // The push to sprint is for closing in, not for wherever we happen to be pointing.
        if (b) score -= (goal.prey && goal.fast && boostCost < 0 && opt.aligned && Math.cos(norm(h - goal.ang)) < 0.5 ? 14 : boostCost) - (mem.boost ? 2 : 0);
        if (drift != null) score += opt.drift * Math.cos(norm(h - drift));
        if (goal.prey) score += opt.grip * (Math.cos(norm(h - goal.ang)) - 1); // hold the attack line unless something real is in the way
        if (mem.want != null) score -= opt.steady * Math.abs(norm(h - mem.want));
        cands.push({ ang: h, boost: !!b, score, risk, kill: killBest, X: bx, Y: by, leaf });
      }
      let best = cands[0];
      if (opt.probe && !mem.swarm) { // best move whose end is not a dead end; checked in order, so usually just one check
        cands.sort((a, b) => b.score - a.score); best = cands[0];
        let bs = -Infinity, tries = 0;
        for (const c of cands) {
          if (c.score <= bs || tries++ > 14) break;
          const s = c.score - (c.leaf ? 80 * (1 - outlet(w, me, c.leaf, hard, opt.probe)) : 0);
          if (s > bs) { bs = s; best = c; }
        }
      } else for (const c of cands) if (c.score > best.score) best = c;
      if (best.kill > 0.55 && mode !== 'trapped') mode = 'attack';
      // A target near 180 degrees behind us is ambiguous: small errors flip the
      // turn direction and we go straight. Commit to a side instead.
      mem.want = norm(best.ang);
      mem.ang = norm(st.a + clamp(norm(best.ang - st.a), -2, 2)); mem.boost = best.boost;
      return {
        ang: mem.ang, boost: best.boost, mode, risk: Math.min(1, best.risk),
        debug: { goal, aim, path: best, cands, enemies, territory: fl.total, exits: fl.exitN, ways: fl.ways, late: fl.late, trail: tr },
      };
    }

    return {
      decide,
      options: opt,
      reset() { turns.clear(); nature.clear(); mem.tired.clear(); mem.chase = null; mem.prey = null; mmOld.length = hot.length = 0; mmAt = -Infinity; mem.ang = mem.want = null; mem.boost = false; mem.goal = mem.roam = mem.orbit = null; mem.roamUntil = 0; },
    };
  }

  return { create, norm, radius };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SlitherBrain;

/*
 * Learns between games: every life is played in one of a few styles, and the
 * styles that score better on the user's own servers get picked more often
 * (Thompson sampling). Scores vary wildly from life to life, so this takes
 * dozens of games to mean anything. Pure logic, no DOM; the adapter stores it.
 */
const SlitherLearn = (function () {
  'use strict';
  // Small variations around the tuned defaults, so exploring never plays badly.
  const STYLES = {
    balanced: {},
    greedy: { fear: 2, greed: 1.3, threat: 26 },
    careful: { fear: 5, threat: 36, trap: 50 },
    hunter: { hunger: 1.5, shy: 0.2, aggression: 1.4 },
  };
  const FADE = 0.985;      // old games slowly count for less; servers change
  const PRIOR_N = 2;       // start as if every style had two average games
  const NOISE = 0.9;       // typical spread of log-score between lives

  function create(saved) {
    const names = Object.keys(STYLES), stat = {};
    for (const k of names) {
      const o = saved && saved[k];
      stat[k] = o && isFinite(o.n) && isFinite(o.sum) && o.n >= 0 ? { n: +o.n, sum: +o.sum, games: +o.games || 0 } : { n: 0, sum: 0, games: 0 };
    }
    const value = (score) => Math.log(Math.max(0, score) + 100);
    const overall = () => { let n = 0, s = 0; for (const k of names) { n += stat[k].n; s += stat[k].sum; } return n ? s / n : value(1500); };
    const mean = (k, all) => (stat[k].sum + PRIOR_N * all) / (stat[k].n + PRIOR_N);
    return {
      stat,
      // Draw a plausible value for each style and play the best draw.
      pick(rand = Math.random) {
        const all = overall(); let best = null, bv = -Infinity;
        for (const k of names) {
          const g = Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
          const v = mean(k, all) + g * NOISE / Math.sqrt(stat[k].n + PRIOR_N);
          if (v > bv) { bv = v; best = k; }
        }
        return best;
      },
      record(k, score) {
        if (!stat[k]) return;
        for (const q of names) { stat[q].n *= FADE; stat[q].sum *= FADE; }
        stat[k].n++; stat[k].sum += value(score); stat[k].games++;
      },
      // Best so far, once there is enough to say anything.
      favourite() {
        const all = overall(); let best = null, total = 0;
        for (const k of names) { total += stat[k].games; if (!best || mean(k, all) > mean(best, all)) best = k; }
        return total >= 12 ? best : null;
      },
      typical(k) { return Math.round(Math.exp(mean(k, overall())) - 100); },
      games: () => names.reduce((s, k) => s + stat[k].games, 0),
      save: () => stat,
    };
  }
  return { create, STYLES };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = SlitherLearn;

/*
 * Connects SlitherBrain to the live page: reads the game's page variables,
 * steers through the same mouse/boost variables a player's input sets, and
 * draws the HUD. Everything that depends on the game client is in this file.
 */
(function () {
  'use strict';
  if (window.__gluttony) return;

  const W = window, STORE = 'slitherBot.v1'; // the pre-rename key, so saved learning survives
  const THINK_MS = 45, SKIN = '37'; // molten orange with a flame tag, to match the logo
  const brain = SlitherBrain.create(), base = Object.assign({}, brain.options);
  let learner = SlitherLearn.create(null);
  const S = {
    on: true, draw: true, respawn: true, last: null, err: null, rtt: 100, lastThink: 0,
    name: 'Gluttony', // what the name box starts with; becomes whatever the player last used, even empty
    alive: false, born: 0, peak: 0, kills: 0, endedAt: 0, thinkMs: 0, games: [], best: 0, bestRank: 0,
    style: 'balanced', fair: false, boostMs: 0, fastMs: 0, topSp: 0, modes: {}, // how it spends its time, for tuning
    box: [], lastDeath: null, // last ~5 s of what the bot saw and chose, kept in memory only
  };
  try {
    const o = JSON.parse(localStorage.getItem(STORE) || '{}');
    for (const k of ['on', 'draw', 'respawn']) if (typeof o[k] === 'boolean') S[k] = o[k];
    if (typeof o.name === 'string') S.name = o.name;
    S.best = +o.best || 0; learner = SlitherLearn.create(o.learn); S.games = Array.isArray(o.games) ? o.games.slice(-50) : [];
  } catch (e) { /* storage unavailable: run with defaults */ }
  const save = () => {
    try { localStorage.setItem(STORE, JSON.stringify({ on: S.on, draw: S.draw, respawn: S.respawn, name: S.name, best: S.best, games: S.games, learn: learner.save() })); } catch (e) { /* ignore */ }
  };

  if (W.nick && W.nick.value === '') W.nick.value = S.name; // the game itself forgets names

  // The game saves the skin a player picks in snakercv, or a self-built one in custom_skin.
  // With neither it picks one at random, so that is the only time ours is used.
  try { if (localStorage.getItem('snakercv') === null && localStorage.getItem('want_custom_skin') !== '1') localStorage.setItem('snakercv', SKIN); } catch (e) { /* ignore */ }

  const NEEDED = ['slithers', 'foods', 'preys', 'grd', 'fpsls', 'fmlts', 'setAcceleration', 'gsc', 'mc', 'mamu', 'play_btn'];
  const missing = () => NEEDED.filter((k) => typeof W[k] === 'undefined');

  // ---- read ---------------------------------------------------------------
  function snake(o) {
    const pts = [];
    for (const p of o.pts) if (!p.dying) pts.push([p.xx + p.fx, p.yy + p.fy]);
    return {
      id: o.id, x: o.xx + o.fx, y: o.yy + o.fy, ang: o.ang, wang: o.wang, sp: o.sp, ssp: o.ssp,
      msp: o.msp, sc: o.sc, scang: o.scang, pts,
    };
  }
  function scoreOf(o) {
    const n = o.sct + (o.rsc || 0);
    return Math.floor((W.fpsls[n] + o.fam / W.fmlts[n] - 1) * 15 - 5);
  }
  function world() {
    const m = W.slither, me = snake(m);
    me.score = scoreOf(m); me.len = m.sct * W.default_msl;
    const snakes = [], foods = [], preys = [];
    for (const o of W.slithers) if (o !== m && !o.dead && o.pts.length) snakes.push(snake(o));
    for (let i = 0; i < W.foods_c; i++) {
      const f = W.foods[i];
      if (f && !f.eaten) foods.push({ x: f.rx, y: f.ry, sz: f.sz });
    }
    for (const p of W.preys) if (!p.eaten) preys.push({ x: p.xx + p.fx, y: p.yy + p.fy, sz: p.sz });
    return {
      t: performance.now() / 1000, me, snakes, foods, preys,
      map: { cx: W.grd, cy: W.grd, R: Math.min(W.flux_grd, W.real_flux_grd || W.flux_grd) },
      minimap: W.mmdata ? { data: W.mmdata, sz: W.mmsz } : null,
      latency: Math.min(0.3, Math.max(0.05, S.rtt / 1000 + 0.03)),
      mamu: W.mamu, spangdv: W.spangdv, msl: W.default_msl,
    };
  }

  // ---- act ----------------------------------------------------------------
  // While the bot drives, the player's mouse must not fight it.
  const held = {};
  function grab() {
    for (const k of ['onmousemove', 'onmousedown', 'ontouchmove', 'ontouchstart']) {
      if (W[k] && !W[k].__bot) { held[k] = W[k]; const f = () => {}; f.__bot = true; W[k] = f; }
    }
  }
  function release() {
    for (const k in held) { if (W[k] && W[k].__bot) W[k] = held[k]; delete held[k]; }
    if (W.slither) W.setAcceleration(0);
  }

  // The client pings every 250 ms and clears wfpr on the reply.
  let waiting = false;
  function trackPing() {
    if (waiting && !W.wfpr) S.rtt += (Math.min(600, W.timeObj.now() - W.last_ping_mtm) - S.rtt) * 0.2;
    waiting = !!W.wfpr;
  }

  function newLife() {
    S.fair = S.on; S.style = learner.pick();
    Object.assign(brain.options, base, SlitherLearn.STYLES[S.style]);
    brain.reset();
    if (W.nick && typeof W.nick.value === 'string' && W.nick.value !== S.name) { S.name = W.nick.value; save(); }
  }

  function lifeEnded() {
    S.alive = false; S.endedAt = performance.now();
    S.games.push({ score: S.peak, kills: S.kills, secs: Math.round((S.endedAt - S.born) / 1000), rank: S.bestRank, style: S.style });
    if (S.fair) learner.record(S.style, S.peak); // only lives the bot played start to end
    S.games = S.games.slice(-50);
    if (S.peak > S.best) S.best = S.peak;
    S.lastDeath = S.box; S.box = [];
    S.last = null; brain.reset(); save();
  }

  function tick() {
    requestAnimationFrame(tick);
    const now = performance.now();
    try {
      const picking = W.choosing_skin; // the skin preview looks like a game but is not one
      const live = !picking && W.playing && W.slither && !W.slither.dead && W.slither.pts.length > 1;
      if (live && !S.alive) { S.alive = true; S.born = now; S.peak = 0; S.kills = 0; S.bestRank = 0; newLife(); }
      if (!live && S.alive) lifeEnded();
      if (live) {
        trackPing();
        S.peak = Math.max(S.peak, scoreOf(W.slither));
        S.kills = Math.max(S.kills, W.slither.kill_count || 0);
        if (W.rank > 0) S.bestRank = S.bestRank ? Math.min(S.bestRank, W.rank) : W.rank;
        if (!S.on) S.fair = false;
        if (S.on) {
          grab();
          if (now - S.lastThink >= THINK_MS) {
            S.lastThink = now;
            const seen = world(), d = brain.decide(seen);
            S.box.push({ w: Object.assign({}, seen, { minimap: null }), ang: d.ang, boost: d.boost, mode: d.mode, risk: d.risk, exits: d.debug.exits, territory: d.debug.territory });
            if (S.box.length > 110) S.box.shift();
            S.thinkMs += (performance.now() - now - S.thinkMs) * 0.05;
            S.last = d;
            S.modes[d.mode] = (S.modes[d.mode] || 0) + 1;
            if (d.boost) S.boostMs += THINK_MS;
            if (W.slither.sp > W.slither.ssp + 2) S.fastMs += THINK_MS;
            S.topSp = Math.max(S.topSp, W.slither.sp);
            W.xm = Math.cos(d.ang) * 300; W.ym = Math.sin(d.ang) * 300;
            W.setAcceleration(d.boost ? 1 : 0);
          }
        }
      } else if (!picking && S.on && S.respawn && S.games.length && S.endedAt && now - S.endedAt > 5000
        && !W.want_play && !W.connecting && W.dead_mtm === -1) {
        S.endedAt = now; // retry every 5 s until we are back in
        W.play_btn.elem.onclick();
      }
      S.err = null;
    } catch (e) {
      if (!S.err) console.error('[gluttony]', e);
      S.err = String(e && e.message || e);
    }
    if (now - lastHud > 200) { lastHud = now; hud(); }
    paint();
  }

  // ---- HUD ----------------------------------------------------------------
  let lastHud = 0;
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:12px;top:12px;z-index:2147483000;padding:9px 12px;border-radius:8px;'
    + 'background:rgba(10,14,20,.78);color:#dfe7f2;font:12px/1.5 Consolas,Menlo,monospace;white-space:pre;pointer-events:none';
  const cv = document.createElement('canvas');
  cv.style.cssText = 'position:fixed;left:0;top:0;z-index:2147482999;pointer-events:none';
  document.body.append(cv, box);

  function hud() {
    const bad = missing(), L = [];
    L.push(`GLUTTONY  ${S.on ? 'ON' : 'OFF'}`);
    if (bad.length) L.push('game changed, missing: ' + bad.join(', '));
    if (S.err) L.push('error: ' + S.err);
    if (S.alive) {
      const d = S.last;
      L.push(`score  ${scoreOf(W.slither)}   rank ${W.rank || '-'}/${W.slither_count || '-'}`);
      L.push(`kills  ${S.kills}   alive ${Math.round((performance.now() - S.born) / 1000)}s`);
      if (S.on && d) L.push(`${d.mode}${d.boost ? ' +boost' : ''}   risk ${Math.round(d.risk * 100)}%`);
      L.push(`ping ${Math.round(S.rtt)}ms  think ${S.thinkMs.toFixed(1)}ms`);
    } else L.push(S.games.length ? 'respawning...' : 'press Play to start');
    L.push(`best   ${Math.max(S.best, S.peak)}   games ${learner.games()}`);
    const fav = learner.favourite();
    L.push(`style  ${S.style}${fav ? `   (best so far: ${fav} ~${learner.typical(fav)})` : '   (learning which works)'}`);
    L.push(`[T] bot  [V] overlay  [R] respawn ${S.respawn ? 'on' : 'off'}`);
    box.textContent = L.join('\n');
  }

  function paint() {
    const w = innerWidth, h = innerHeight;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const c = cv.getContext('2d'); c.clearRect(0, 0, w, h);
    const d = S.last;
    if (!S.draw || !S.on || !S.alive || !d || !W.slither) return;
    // The game draws on a fixed-size canvas and stretches it to the window.
    const b = W.mc.getBoundingClientRect(), z = W.gsc * b.width / W.mc.width;
    const mx = b.left + b.width / 2, my = b.top + b.height / 2;
    const X = (x) => mx + (x - W.view_xx) * z, Y = (y) => my + (y - W.view_yy) * z;
    const line = (xs, ys, col, lw, from) => { // from: the head it belongs to
      if (!xs || !xs.length) return;
      c.beginPath(); c.moveTo(X(from.x), Y(from.y));
      for (let i = 0; i < xs.length; i++) c.lineTo(X(xs[i]), Y(ys[i]));
      c.strokeStyle = col; c.lineWidth = lw; c.stroke();
    };
    const me = { x: W.slither.xx + W.slither.fx, y: W.slither.yy + W.slither.fy };
    const g0 = d.debug.goal;
    for (const q of d.debug.cands) line(q.X, q.Y, q.risk > 0.5 ? 'rgba(255,70,70,.22)' : 'rgba(90,220,130,.16)', 1, me);
    c.font = '11px Consolas,Menlo,monospace';
    if (g0 && g0.prey) for (const o of W.slithers) if (o.id === g0.id) { // whom we are hunting, and how boxed in it is
      const x = X(o.xx + o.fx), y = Y(o.yy + o.fy);
      c.beginPath(); c.arc(x, y, 26, 0, 7); c.strokeStyle = '#ff3b3b'; c.lineWidth = 3; c.stroke();
      c.fillStyle = '#ff3b3b'; c.fillText(`PREY  ${g0.how === 'cut' ? 'cutting off' : 'ringing'}  ${Math.round((1 - g0.open) * 100)}% boxed in`, x + 32, y + 4);
    }
    for (const e of d.debug.enemies) { // its most likely move, redder the more it is after us
      let H = e.hyps[0]; for (const h of e.hyps) if (h.weight > H.weight) H = h;
      const hot = e.aggr > 0.65, col = hot ? 'rgba(255,80,60,.8)' : e.aggr < 0.35 ? 'rgba(120,200,255,.6)' : 'rgba(255,170,60,.6)';
      line(H.X, H.Y, col, 2, e.s);
      if (e.nature && e.nature.seen > 1.5) { c.fillStyle = col; c.fillText(hot ? 'attacker' : e.aggr < 0.35 ? 'calm' : 'neutral', X(e.s.x) + 14, Y(e.s.y) - 14); }
    }
    if (g0 && g0.kind === 'trail' && d.debug.trail) line(d.debug.trail.X, d.debug.trail.Y, 'rgba(255,120,255,.75)', 2, me);
    line(d.debug.path.X, d.debug.path.Y, d.boost ? '#ffe14d' : '#6df2a0', 3, me);
    const g = d.debug.goal;
    c.beginPath(); c.arc(X(g.x), Y(g.y), 10, 0, 7); c.strokeStyle = '#6cc8ff'; c.lineWidth = 2; c.stroke();
  }

  addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.ctrlKey || e.altKey || e.metaKey || (t && /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
    const k = e.key.toLowerCase();
    if (k === 't') { S.on = !S.on; if (!S.on) release(); } else if (k === 'v') S.draw = !S.draw;
    else if (k === 'r') S.respawn = !S.respawn;
    else return;
    save(); hud();
  });

  W.__gluttony = {
    state: S, brain, missing,
    status() {
      return {
        on: S.on, alive: S.alive, score: S.alive ? scoreOf(W.slither) : 0, peak: S.peak, kills: S.kills, rank: W.rank, of: W.slither_count,
        mode: S.last && S.last.mode, risk: S.last && +S.last.risk.toFixed(2), rtt: Math.round(S.rtt), think: +S.thinkMs.toFixed(2),
        boostSecs: Math.round(S.boostMs / 1000), fastSecs: Math.round(S.fastMs / 1000), topSp: +S.topSp.toFixed(1), modes: S.modes,
        err: S.err, missing: missing(), games: S.games, style: S.style, learned: learner.save(),
      };
    },
  };
  requestAnimationFrame(tick);
})();

})();
