/*
 * Connects SlitherBrain to the live page: reads the game's page variables,
 * steers through the same mouse/boost variables a player's input sets, and
 * draws over the game. The panel itself is in hud.js. Everything that depends on the game client is in this file.
 */
(function () {
  'use strict';
  if (window.__gluttony) return;

  const W = window, STORE = 'slitherBot.v1'; // the pre-rename key, so saved learning survives
  const THINK_MS = 45, RESPAWN_MS = 6000, SKIN = '37'; // molten orange with a flame tag, to match the logo
  const brain = SlitherBrain.create(), base = Object.assign({}, brain.options);
  let learner = SlitherLearn.create(null);
  const S = {
    on: true, draw: true, xray: false, respawn: true, mini: false, mood: 'auto', hold: false, last: null, err: null, rtt: 100, lastThink: 0,
    name: 'Gluttony', // what the name box starts with; becomes whatever the player last used, even empty
    alive: false, born: 0, peak: 0, kills: 0, endedAt: 0, thinkMs: 0, games: [], best: 0, bestRank: 0,
    style: 'balanced', fair: false, boostMs: 0, fastMs: 0, topSp: 0, modes: {}, // how it spends its time, for tuning
    box: [], lastDeath: null, // last ~5 s of what the bot saw and chose, kept in memory only
  };
  try {
    const o = JSON.parse(localStorage.getItem(STORE) || '{}');
    for (const k of ['on', 'draw', 'xray', 'respawn', 'mini']) if (typeof o[k] === 'boolean') S[k] = o[k];
    if (o.mood in SlitherLearn.STYLES) S.mood = o.mood;
    if (typeof o.name === 'string') S.name = o.name;
    S.best = +o.best || 0; learner = SlitherLearn.create(o.learn); S.games = Array.isArray(o.games) ? o.games.slice(-50) : [];
  } catch (e) { /* storage unavailable: run with defaults */ }
  const save = () => {
    try { localStorage.setItem(STORE, JSON.stringify({ on: S.on, draw: S.draw, xray: S.xray, respawn: S.respawn, mini: S.mini, mood: S.mood, name: S.name, best: S.best, games: S.games, learn: learner.save() })); } catch (e) { /* ignore */ }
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
    S.fair = S.on; S.hold = false; S.style = S.mood === 'auto' ? learner.pick() : S.mood;
    Object.assign(brain.options, base, SlitherLearn.STYLES[S.style]);
    brain.reset();
    if (W.nick && typeof W.nick.value === 'string' && W.nick.value !== S.name) { S.name = W.nick.value; save(); }
  }

  function lifeEnded() {
    S.alive = false; S.endedAt = performance.now();
    const bits = [`${GluttonyHud.num(S.peak)} points`, `${S.kills} snake${S.kills === 1 ? '' : 's'} beaten`]; if (S.bestRank) bits.push(`best rank ${S.bestRank}`);
    hud.pop(S.peak > S.best && S.best ? 'New record!' : S.peak < 500 ? 'Ouch!' : 'Good run!', bits.join(', '));
    S.games.push({ score: S.peak, kills: S.kills, secs: Math.round((S.endedAt - S.born) / 1000), rank: S.bestRank, style: S.style });
    if (S.fair) learner.record(S.style, S.peak); // only lives the bot played start to end
    S.games = S.games.slice(-50);
    if (S.peak > S.best) S.best = S.peak;
    S.lastDeath = S.box; S.box = [];
    S.last = null; brain.reset(); save();
  }

  const waiting4game = () => S.on && S.respawn && !S.hold && S.games.length && S.endedAt;

  // Small celebrations. A rank only counts once the snake is big enough to have earned it.
  function cheer() {
    const lv = GluttonyHud.levelOf(S.peak), names = GluttonyHud.LEVELS;
    if (lv > S.level) { S.level = lv; if (lv > 1) hud.pop(`${names[lv][1]}!`, `Level up at ${GluttonyHud.num(names[lv][0])} points`); }
    const step = W.rank === 1 ? 1 : W.rank <= 3 ? 3 : W.rank <= 10 ? 10 : 11;
    if (W.rank > 0 && step < S.podium && S.peak > 800) { S.podium = step; hud.pop(step === 1 ? 'Number 1!' : `Top ${step}!`, step === 1 ? 'You rule this server' : 'Climbing the leaderboard'); }
  }

  function tick() {
    requestAnimationFrame(tick);
    const now = performance.now();
    try {
      const picking = W.choosing_skin; // the skin preview looks like a game but is not one
      const live = !picking && W.playing && W.slither && !W.slither.dead && W.slither.pts.length > 1;
      if (live && !S.alive) { S.alive = true; S.born = now; S.peak = 0; S.kills = 0; S.bestRank = 0; S.level = 0; S.podium = 11; newLife(); }
      if (!live && S.alive) lifeEnded();
      if (live) {
        trackPing();
        S.peak = Math.max(S.peak, scoreOf(W.slither));
        const kills = W.slither.kill_count || 0; if (kills > S.kills) { S.kills = kills; hud.pop('Gulp!', kills === 1 ? 'First snake beaten' : `${kills} snakes beaten`); }
        if (W.rank > 0) S.bestRank = S.bestRank ? Math.min(S.bestRank, W.rank) : W.rank;
        cheer();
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
      } else if (!picking && waiting4game() && now - S.endedAt > RESPAWN_MS
        && !W.want_play && !W.connecting && W.dead_mtm === -1) {
        S.endedAt = now; // retry every 5 s until we are back in
        W.play_btn.elem.onclick();
      }
      S.err = null;
    } catch (e) {
      if (!S.err) console.error('[gluttony]', e);
      S.err = String(e && e.message || e);
    }
    if (now - lastHud > 200) { lastHud = now; refresh(); }
    paint();
  }

  // ---- panel and keys -----------------------------------------------------
  let lastHud = 0;
  const cv = document.createElement('canvas');
  cv.style.cssText = 'position:fixed;left:0;top:0;z-index:2147482999;pointer-events:none';
  document.body.append(cv);

  function act(what) {
    if (what === 'drive') {
      S.on = !S.on; if (!S.on) release();
      if (S.alive) hud.pop(S.on ? 'Gluttony is driving' : 'You are driving!', S.on ? 'Press T to take over again' : 'Mouse steers, hold click to boost. T gives it back');
    } else if (what === 'line') S.draw = !S.draw;
    else if (what === 'xray') { S.xray = !S.xray; if (S.xray) S.draw = true; }
    else if (what === 'replay') { S.respawn = !S.respawn; if (S.respawn) S.hold = false; }
    else if (what === 'hide') S.mini = !S.mini;
    else if (what === 'stay') S.hold = true;
    else if (what === 'play') { if (!W.playing && !W.want_play && !W.connecting && W.dead_mtm === -1) W.play_btn.elem.onclick(); }
    else if (what.startsWith('mood:')) {
      S.mood = what.slice(5);
      if (S.alive && S.mood !== 'auto' && S.mood !== S.style) { // takes effect now; a life in two styles teaches nothing
        S.style = S.mood; S.fair = false; Object.assign(brain.options, base, SlitherLearn.STYLES[S.style]);
      }
    }
    save(); refresh();
  }
  const hud = GluttonyHud.create(document, GLUTTONY_LOGO, act);

  const nameOf = (id) => { for (const o of W.slithers) if (o.id === id) return String(o.nk || '').trim().slice(0, 20); return ''; };
  function refresh() {
    const bad = missing(), d = S.last, now = performance.now(), g = d && d.debug.goal;
    hud.show({
      now, alive: S.alive, on: S.on, picking: !!W.choosing_skin, joining: !!(W.want_play || W.connecting), first: !S.games.length,
      wait: !S.alive && waiting4game() ? Math.max(1, Math.ceil((RESPAWN_MS - (now - S.endedAt)) / 1000)) : null,
      error: bad.length ? 'The game was updated and I need a fix. Check GitHub for a new version. (Missing: ' + bad.join(', ') + ')' : S.err ? 'Try reloading the page. (' + S.err + ')' : '',
      mode: d && d.mode, prey: g && g.prey ? nameOf(g.id) : '',
      score: S.alive ? scoreOf(W.slither) : 0, rank: W.rank, of: W.slither_count, bestRank: S.bestRank, kills: S.kills, best: Math.max(S.best, S.peak),
      mood: S.mood, line: S.draw, xray: S.xray, replay: S.respawn, mini: S.mini,
    });
  }

  addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat || (t && /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
    const what = { t: 'drive', v: 'line', x: 'xray', r: 'replay', h: 'hide' }[e.key.toLowerCase()];
    if (what) act(what);
  });
  // Someone typing a name between games is not ready yet.
  if (W.nick && W.nick.addEventListener) W.nick.addEventListener('input', () => { if (!S.alive) S.hold = true; });

  // ---- drawing over the game ----------------------------------------------
  let trail = null; // the guide line, eased so it glides instead of twitching
  function paint() {
    const w = innerWidth, h = innerHeight;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const c = cv.getContext('2d'); c.clearRect(0, 0, w, h);
    const d = S.last;
    if (!S.draw || !S.on || !S.alive || !d || !W.slither) { trail = null; return; }
    // The game draws on a fixed-size canvas and stretches it to the window.
    const b = W.mc.getBoundingClientRect(), z = W.gsc * b.width / W.mc.width;
    const mx = b.left + b.width / 2, my = b.top + b.height / 2;
    const X = (x) => mx + (x - W.view_xx) * z, Y = (y) => my + (y - W.view_yy) * z;
    const me = { x: W.slither.xx + W.slither.fx, y: W.slither.yy + W.slither.fy };
    if (S.xray) xray(c, d, X, Y, me); else guide(c, d, X, Y, me);
  }

  // The everyday view: where we are going, whom we hunt, who is after us.
  function guide(c, d, X, Y, me) {
    const P = d.debug.path, n = P.X.length, g = d.debug.goal, beat = performance.now() / 1000;
    if (!trail || trail.X.length !== n) trail = { X: Array.from(P.X), Y: Array.from(P.Y) };
    for (let i = 0; i < n; i++) { trail.X[i] += (P.X[i] - trail.X[i]) * 0.18; trail.Y[i] += (P.Y[i] - trail.Y[i]) * 0.18; }
    c.lineCap = c.lineJoin = 'round';
    const rgb = d.boost ? '255,96,48' : '255,195,77';
    const x = X(me.x), y = Y(me.y); let far = 40;
    c.beginPath(); c.moveTo(x, y);
    for (let i = 0; i < n; i++) { const u = X(trail.X[i]), v = Y(trail.Y[i]); c.lineTo(u, v); far = Math.max(far, Math.hypot(u - x, v - y)); }
    for (const [lw, a] of [[16, 0.13], [9, 0.22], [4, 0.95]]) { // soft glow, bright core, fading with distance
      const f = c.createRadialGradient(x, y, 0, x, y, far);
      f.addColorStop(0, `rgba(${rgb},${a})`); f.addColorStop(0.5, `rgba(${rgb},${a * 0.8})`); f.addColorStop(1, `rgba(${rgb},0)`);
      c.strokeStyle = f; c.lineWidth = lw; c.stroke();
    }
    const tag = (text, tx, ty) => { c.font = '800 13px "Segoe UI",system-ui,sans-serif'; c.lineWidth = 4; c.strokeStyle = 'rgba(20,5,8,.85)'; c.strokeText(text, tx, ty); c.fillStyle = '#ff6a5c'; c.fillText(text, tx, ty); };
    if (g && g.prey) for (const o of W.slithers) if (o.id === g.id) {
      const px = X(o.xx + o.fx), py = Y(o.yy + o.fy), r = 30 + 3 * Math.sin(beat * 6);
      c.strokeStyle = '#ff4438'; c.lineWidth = 4;
      for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(px, py, r, beat + i * 1.571, beat + i * 1.571 + 1); c.stroke(); }
      tag('PREY', px + r + 8, py + 5);
    }
    for (const e of d.debug.enemies) if (e.aggr > 0.65 && e.nature && e.nature.seen > 1.5 && !(g && g.prey && g.id === e.s.id) && Math.hypot(e.s.x - me.x, e.s.y - me.y) < 700) {
      const ex = X(e.s.x), ey = Y(e.s.y) - 34;
      c.beginPath(); c.arc(ex, ey, 11, 0, 7); c.fillStyle = '#ff4438'; c.fill();
      c.font = '900 16px "Segoe UI",system-ui,sans-serif'; c.fillStyle = '#fff'; c.textAlign = 'center'; c.fillText('!', ex, ey + 6); c.textAlign = 'left';
    }
  }

  // Everything the bot considers, for the curious and for debugging.
  function xray(c, d, X, Y, me) {
    const line = (xs, ys, col, lw, from) => { // from: the head it belongs to
      if (!xs || !xs.length) return;
      c.beginPath(); c.moveTo(X(from.x), Y(from.y));
      for (let i = 0; i < xs.length; i++) c.lineTo(X(xs[i]), Y(ys[i]));
      c.strokeStyle = col; c.lineWidth = lw; c.stroke();
    };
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
    c.fillStyle = 'rgba(253,241,227,.8)'; c.fillText(`${d.mode}  risk ${Math.round(d.risk * 100)}%  style ${S.style}  ping ${Math.round(S.rtt)}ms  think ${S.thinkMs.toFixed(1)}ms`, 300, innerHeight - 14);
  }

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
