/*
 * Runs one life per seed, each in its own worker, and prints a summary.
 *   node sim/bench.js [--seeds 8] [--first 1] [--secs 240] [--who brain|grazer|hunter|cutter]
 *                     [--opt '{"aggression":0.5}'] [--budget 55] [--json] [--brain FILE] [--rush 0]
 *                     [--scene feast]   a dead snake's trail with rivals racing for it, 12 s (--rivals N, --len N)
 *                     [--scene hunt]    one worthwhile prey 500-900 px away, a few others farther out, 25 s
 *                                       (--prey N segments, --skill 0-2: how alert it is, --smart: prey and others think with --rival FILE)
 *                     [--scene pests]   we are big (--start 200) and ten tiny snakes go for our head, 40 s
 *                     [--big]           an arena nearer the real map's size (slower)
 *                     [--live]          like --big, but matched to recordings of real servers: as many deaths near us, fewer free meals
 *                     [--start N]       begin N segments long (170 is ~5000 points)
 *                     [--watch]         follow the prey in the hunt scene, line by line
 *                     [--trace]         print the last ~2 s of every life that ends
 * --brain runs another copy of brain.js (to compare versions on the same seeds).
 * --budget is the wall-clock limit per life; a life it cuts short is marked.
 */
'use strict';
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const os = require('os');

if (!isMainThread) {
  const { Arena } = require('./arena.js');
  const Brain = require(workerData.brain);
  const { seed, secs, who, opt, budget, latency, wrappers, tiny, rush, scene, len } = workerData;
  const start = performance.now();
  const A = new Arena({ seed, wrappers, tiny, rush, ...(workerData.big ? { R: 8000, enemies: 105, food: 5500, wrappers: 12 } : {}), ...(workerData.live ? { R: 8000, enemies: 60, food: 6500, wrappers: 4, tiny: 25, skill: 2 } : {}), ...(scene === 'hunt' || scene === 'pests' ? { R: 3200, enemies: 0, wrappers: 0, food: 900, skill: workerData.skill } : {}), ...(scene === 'feast' ? { R: 1900, enemies: 0, wrappers: 0, food: 350 } : {}) });
  let me; const start0 = workerData.start;
  if (start0 > 40) { // too long to fit in later: clear the arena, lay it down in S-bends, then refill
    const n = A.snakes.length, C = A.R; A.snakes = [];
    me = A.make(C, C, start0, who === 'brain' ? 'me' : who, 0);
    let x = C, y = C, dir = 1, run = 0;
    for (let i = start0 - 1; i >= 0; i--) { if (run++ < 34) x -= 42 * dir; else { y += 42; if (run > 40) { run = 0; dir = -dir; } } me.pts[i] = [x, y]; }
    for (let i = 0; i < n; i++) A.spawnEnemy(true);
  } else while (!(me = A.spawn(start0, who === 'brain' ? 'me' : who))) A.step(0.05); // packed: wait for room
  const began = me.score; let huntAt = null;
  let target = null; const minds = [];
  if (scene === 'hunt') {
    const R = A.rand, C = A.R;
    for (const o of [[1, 500 + R() * 400, workerData.prey || Math.floor(40 + R() * 130)], ...Array.from({ length: 4 }, () => [0, 1300 + R() * 700, Math.floor(12 + R() * R() * 120)])]) for (let t = 0; t < 60; t++) {
      const b = R() * 6.283, x = me.x + Math.cos(b) * o[1], y = me.y + Math.sin(b) * o[1], h = R() * 6.283;
      let ok = true; for (let k = 0; k <= o[2] && ok; k += 3) ok = A.free(x - Math.cos(h) * k * 42, y - Math.sin(h) * k * 42, 200);
      if (!ok) continue;
      const q = A.make(x, y, o[2], ['grazer', 'hunter', 'cutter'][Math.floor(R() * 3)], h); if (o[0]) target = q;
      if (workerData.smart) { q.ctl = true; minds.push([q, require(workerData.rival).create({ latency: 0.15 })]); }
      break;
    }
    A.nEnemies = workerData.smart ? 0 : A.snakes.length - 1;
  }
  if (scene === 'pests') {
    const R = A.rand; A.pest = me;
    for (let i = 0; i < 10; i++) { const b = R() * 6.283, d = 500 + R() * 900, q = A.make(me.x + Math.cos(b) * d, me.y + Math.sin(b) * d, 10, 'pest', R() * 6.283); if (!A.free(q.x + 1e-3, q.y, 0)) q.x += 0; }
    A.nEnemies = 10;
  }
  const brain = Brain.create(opt), DT = 0.05, queue = [], modes = {}, log = [];
  let ms = 0, n = 0, worst = 0, cut = false;
  if (who === 'brain') me.ctl = true;
  let offered = 0; // corpse mass that appeared within reach
  A.onCorpse = (c, mass) => { if (c.id !== me.id && Math.hypot(c.x - me.x, c.y - me.y) < 1100) offered += mass; };
  if (scene === 'feast') {
    // A wavy trail 350-600 px away; rivals of mixed size close in from around it.
    const R = A.rand, a = R() * 6.283, d = 350 + R() * 250, C = A.R;
    A.snakes = [];
    me = A.make(C, C, len || 40, 'me', R() * 6.283); me.ctl = true;
    const cx = C + Math.cos(a) * d, cy = C + Math.sin(a) * d, along = R() * 6.283, n = 60 + Math.floor(R() * 60), wave = 60 + R() * 60, freq = 0.12 + R() * 0.12;
    const corpse = { x: cx, y: cy, left: 0 }; A.corpses.push(corpse);
    for (let i = 0; i < n; i++) for (let q = 0; q < 2; q++) {
      const u = (i - n / 2) * 15, v = Math.sin(i * freq) * wave;
      A.addFood(cx + Math.cos(along) * u - Math.sin(along) * v + (R() - 0.5) * 34, cy + Math.sin(along) * u + Math.cos(along) * v + (R() - 0.5) * 34, 14, corpse); offered += 196;
    }
    const rivals = workerData.rivals < 0 ? 3 + Math.floor(R() * 5) : workerData.rivals;
    for (let i = 0; i < rivals; i++) for (let t = 0; t < 30; t++) {
      const b = R() * 6.283, far = 450 + R() * 550, x = cx + Math.cos(b) * far, y = cy + Math.sin(b) * far, h = b + Math.PI + (R() - 0.5), l = Math.floor(12 + R() * R() * 110);
      let ok = Math.hypot(x - me.x, y - me.y) > 380; for (let k = 0; k <= l && ok; k += 3) ok = A.free(x - Math.cos(h) * k * 42, y - Math.sin(h) * k * 42, 160);
      if (ok) { A.make(x, y, l, ['grazer', 'hunter', 'cutter'][Math.floor(R() * 3)], h); break; }
    }
    A.nEnemies = A.snakes.length - 1;
  }
  while (A.t < secs && !me.dead) {
    if (who === 'brain') {
      const t0 = performance.now(), d = brain.decide(A.view(me, latency)), e = performance.now() - t0;
      ms += e; n++; if (e > worst) worst = e;
      modes[d.mode] = (modes[d.mode] || 0) + 1;
      if (workerData.watch && target && !target.dead && n % 8 === 0) { // follow the hunt
        const g = d.debug.goal, rx = me.x - target.x, ry = me.y - target.y, ux = Math.cos(target.ang), uy = Math.sin(target.ang);
        console.log(`${seed} ${A.t.toFixed(1)} ${d.mode}${d.boost ? '+' : ''} prey ${target.sct} dist ${Math.hypot(rx, ry).toFixed(0)} ahead ${(rx * ux + ry * uy).toFixed(0)} side ${(-rx * uy + ry * ux).toFixed(0)} its speed ${target.sp.toFixed(0)} | goal ${g.kind}${g.id === target.id ? '*' : ''} ${g.how || ''}  p ${g.p === undefined ? '-' : g.p.toFixed(2)} u ${(g.u || 0).toFixed(0)} open ${g.open === undefined ? '-' : g.open.toFixed(2)} late ${d.debug.late === undefined ? '-' : d.debug.late.toFixed(1)} risk ${d.risk.toFixed(2)}`);
      }
      if (workerData.trace) {
        const g = d.debug, tr = g.trail;
        log.push(`  ${A.t.toFixed(2)} ${d.mode}${d.boost ? '+' : ''} risk ${d.risk.toFixed(2)} late ${g.late.toFixed(2)} ways ${g.ways} goal ${g.goal.kind} trail ${tr ? `${tr.val.toFixed(0)} danger ${tr.risk.toFixed(0)} food ${tr.food.toFixed(0)}` : '-'} wall ${(A.R - Math.hypot(me.x - A.R, me.y - A.R)).toFixed(0)} ang ${me.ang.toFixed(2)}->${d.ang.toFixed(2)} | ${g.enemies.slice(0, 3).map((e) => `d${e.d.toFixed(0)} n${e.s.pts.length} sp${e.s.sp.toFixed(0)} a${e.aggr.toFixed(2)}`).join(', ')}`);
        if (log.length > 60) log.shift();
      }
      queue.push([A.t + latency, d]);
      while (queue.length && queue[0][0] <= A.t + 1e-9) { const q = queue.shift()[1]; me.wang = q.ang; me.boost = q.boost && me.sct > 4; }
    }
    if (minds.length && Math.round(A.t / DT) % 2 === 0) for (const [q, m] of minds) if (!q.dead) { const d = m.decide(A.view(q, 0.15)); q.wang = d.ang; q.boost = d.boost && q.sct > 4; }
    A.step(DT);
    if (target && target.dead && huntAt === null) huntAt = A.t;
    if (performance.now() - start > budget * 1000) { cut = true; break; }
  }
  if (me.dead && log.length) console.log(`-- seed ${seed} died: ${me.cause}\n` + log.filter((_, i) => i % 3 === 2).join('\n'));
  parentPort.postMessage({ seed, prey: target ? target.sct : 0, got: target && target.dead && target.by === me.id ? 1 : 0, preyDied: huntAt, gain: me.dead ? 0 : me.score - began, began, end: me.score, life: +A.t.toFixed(0), best: me.best, kills: me.kills, died: me.dead ? me.cause : null, cut, ate: Math.round(me.ate), share: offered ? +(me.ate / offered).toFixed(2) : 0, ms: n ? +(ms / n).toFixed(2) : 0, worst: +worst.toFixed(1), modes });
} else {
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
  const seeds = +arg('seeds', 8), first = +arg('first', 1), json = process.argv.includes('--json');
  const base = { secs: +arg('secs', 240), who: arg('who', 'brain'), opt: JSON.parse(arg('opt', '{}')), budget: +arg('budget', 55), latency: +arg('latency', 0.1), wrappers: +arg('wrappers', 5), tiny: +arg('tiny', 0), rush: arg('rush', '1') !== '0', scene: arg('scene', null), len: +arg('len', 0), start: +arg('start', 10), skill: +arg('skill', 0), big: process.argv.includes('--big'), live: process.argv.includes('--live'), trace: process.argv.includes('--trace'), watch: process.argv.includes('--watch'), rivals: +arg('rivals', -1), prey: +arg('prey', 0), smart: process.argv.includes('--smart'), rival: require('path').resolve(arg('rival', __dirname + '/../src/brain.js')), brain: require('path').resolve(arg('brain', __dirname + '/../src/brain.js')) };
  if (base.scene === 'hunt') { base.secs = +arg('secs', 25); if (!base.start || base.start === 10) base.start = 120; }
  if (base.scene === 'pests') { base.secs = +arg('secs', 40); if (base.start === 10) base.start = 200; }
  if (base.scene === 'feast') base.secs = +arg('secs', 12);
  const jobs = Array.from({ length: seeds }, (_, i) => first + i), out = [];
  const width = Math.min(+arg('workers', Math.max(1, os.cpus().length - 4)), seeds);
  const line = (o) => `seed ${o.seed}: life ${o.life}s best ${o.best} kills ${o.kills} ate ${o.ate} (${o.share}) ${o.died ? 'died:' + o.died : o.cut ? 'CUT SHORT' : 'survived'} ${o.ms}ms (max ${o.worst}) ${JSON.stringify(o.modes)}`;
  const next = () => {
    if (!jobs.length) return;
    const w = new Worker(__filename, { workerData: { ...base, seed: jobs.shift() } });
    w.on('message', (m) => { out.push(m); if (!json && !process.argv.includes('--brief')) console.log(line(m)); }); w.on('error', (e) => { console.error(e); process.exitCode = 1; }); w.on('exit', next);
  };
  for (let i = 0; i < width; i++) next();
  process.on('exit', () => {
    out.sort((a, b) => a.seed - b.seed);
    if (json) return console.log(JSON.stringify(out));
    const med = (k) => { const v = out.map((o) => o[k]).sort((a, b) => a - b); return v[v.length >> 1]; };
    const avg = (k) => out.reduce((s, o) => s + o[k], 0) / out.length;
    console.log(`== ${base.who} n=${out.length}: survived ${out.filter((o) => !o.died).length}/${out.length}, life med ${med('life')}s, start ${avg('began').toFixed(0)}, best med ${med('best')} avg ${avg('best').toFixed(0)}, end avg ${avg('end').toFixed(0)}, ${base.scene === 'hunt' ? `PREY KILLED BY US ${out.filter((o) => o.got).length}/${out.length}, ` : ''}kept avg ${(out.reduce((a, o) => a + (o.died ? 0 : o.end), 0) / out.length).toFixed(0)}, gain avg ${avg('gain').toFixed(0)}, kills avg ${avg('kills').toFixed(1)}, corpse food avg ${avg('ate').toFixed(0)} share ${avg('share').toFixed(3)}, ${avg('ms').toFixed(1)}ms, cut ${out.filter((o) => o.cut).length}`);
  });
}
