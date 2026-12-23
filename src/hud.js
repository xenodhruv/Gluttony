/*
 * What the player sees: the panel, its buttons and the pop-up messages.
 * It only shows what the adapter hands it and calls back when a button is used.
 * Words here are for players, not developers.
 */
const GluttonyHud = (function () {
  'use strict';
  // What the bot is doing: something fun, then what it means.
  const SAY = {
    feast: [['Feast time!', 'All you can eat!', 'Dinner is served'], 'Eating what a dead snake left behind'],
    eat: [['Snacking', 'Nibbling', 'Just a light bite'], 'Picking up food nearby'],
    hunt: [['On the hunt', 'Dinner spotted', 'Stalking'], 'Trying to cut off {prey}'],
    encircle: [['Setting a trap', 'Closing the circle', 'No way out'], 'Wrapping around another snake'],
    attack: [['Going for the kill!', 'Strike!'], 'Another snake is about to crash'],
    escape: [['Run!', 'Nope, nope, nope', 'Getting out of here'], 'Danger close, finding a way out'],
    trapped: [['Tight spot...', 'Squeezing through'], 'Boxed in, looking for a gap'],
    dodge: [['Whoa, close one', 'Watch it!', 'Sidestepping'], 'Steering clear of another snake'],
    roam: [['Looking for food', 'Sniffing around', 'What is for dinner?'], 'Heading for a better spot'],
  };
  const LEVELS = [[0, 'Hatchling'], [250, 'Nibbler'], [800, 'Hunter'], [2000, 'Predator'], [5000, 'Apex predator'], [10000, 'Titan'], [20000, 'Leviathan'], [40000, 'World eater']];
  const MOODS = [['auto', 'Auto', 'Picks whichever style scores best for you'], ['greedy', 'Greedy', 'Eats more, risks more'], ['careful', 'Careful', 'Plays it safe'], ['hunter', 'Hunter', 'Goes after other snakes']];
  const TIPS = {
    bot: ['Press T any time to grab the wheel.', 'The glowing line is where I am heading.', 'Too much on screen? Press V to remove the line.', 'Press H to shrink this box.', 'Want me bolder or safer? Pick a style below.', 'A red ring means I am hunting that snake.', 'A red ! marks a snake that is after us.', 'Curious how I think? Press X for X-ray view.', 'Keep this tab open. If you switch tabs, I freeze.'],
    you: ['Move the mouse to steer.', 'Hold the mouse button to boost.', 'Tired? Press T and I will take over.'],
    menu: ['Type any name you like. I will remember it.', 'Pick any skin you like. I will wait.', 'Turn replay off to stay on this screen after a game.'],
  };
  const CSS = `
:host { all: initial; }
* { box-sizing: border-box; margin: 0; }
.p { position: fixed; left: 14px; top: 14px; width: 272px; padding: 14px; border-radius: 18px; color: #fdf1e3; background: linear-gradient(160deg, rgba(58,14,18,.92), rgba(18,9,13,.92) 60%); box-shadow: 0 0 0 1px rgba(255,176,32,.16), 0 10px 30px rgba(0,0,0,.45); font: 500 13px/1.35 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; user-select: none; -webkit-user-select: none; transition: box-shadow .3s; }
.p.hot { box-shadow: 0 0 0 2px #ff4438, 0 0 28px rgba(255,50,40,.45); }
.row { display: flex; align-items: center; gap: 12px; }
.logo { width: 56px; height: 56px; border-radius: 14px; flex: none; transition: filter .3s; }
.p.eat .logo { animation: chomp .5s ease-in-out infinite; }
.p.you .logo, .p.menu .logo { filter: saturate(.45) brightness(.8); }
.p.hot .logo { animation: shake .18s linear infinite; }
@keyframes chomp { 50% { transform: scale(1.07) rotate(-3deg); } }
@keyframes shake { 25% { transform: translateX(-1.5px); } 75% { transform: translateX(1.5px); } }
.say { min-width: 0; }
.big { font-size: 18px; font-weight: 800; line-height: 1.15; color: #ffc34d; }
.p.hot .big { color: #ff8075; }
.why { color: #d9c4bb; margin-top: 3px; min-height: 35px; overflow-wrap: anywhere; }
button { font: inherit; color: inherit; border: 0; background: none; cursor: pointer; }
button:focus-visible { outline: 2px solid #ffc34d; outline-offset: 2px; }
kbd { font: 800 11px/1 "Segoe UI", system-ui, sans-serif; display: inline-block; min-width: 20px; padding: 4px 5px; text-align: center; border-radius: 6px; background: rgba(0,0,0,.32); box-shadow: inset 0 -2px 0 rgba(0,0,0,.35); }
.main { width: 100%; display: flex; justify-content: center; align-items: center; gap: 9px; margin: 0 0 12px; padding: 10px; border-radius: 12px; font-size: 15px; font-weight: 800; color: #2a0c05; background: linear-gradient(#ffcf5c, #ff9d1f); box-shadow: 0 3px 0 #a8500d; }
.main:hover { filter: brightness(1.07); }
.main:active { transform: translateY(2px); box-shadow: 0 1px 0 #a8500d; }
.main kbd { background: rgba(70,20,0,.25); }
.body { margin-top: 12px; }
.lvl { display: flex; justify-content: space-between; font-weight: 700; }
.lvl span:last-child { color: #c9aea4; font-weight: 500; }
.bar { height: 8px; margin: 6px 0 12px; border-radius: 9px; background: rgba(0,0,0,.4); overflow: hidden; }
.bar i { display: block; height: 100%; width: 0; border-radius: 9px; background: linear-gradient(90deg, #e5162f, #ffb020); transition: width .4s; }
.stats { display: flex; justify-content: space-between; gap: 8px; }
.stats b { display: block; font-size: 17px; font-weight: 800; font-variant-numeric: tabular-nums; }
.stats span { color: #c9aea4; font-size: 12px; }
.p.menu .lvl, .p.menu .bar { display: none; }
.cap { margin-top: 12px; color: #c9aea4; font-size: 12px; }
.moods { display: flex; gap: 3px; margin: 5px 0 10px; padding: 3px; border-radius: 11px; background: rgba(0,0,0,.32); }
.moods button { flex: 1; padding: 6px 0; border-radius: 8px; font-weight: 600; color: #d9c4bb; }
.moods button:hover { color: #fff; }
.moods button.on { background: #c3182c; color: #fff; }
.opts { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 8px; }
.opts button { display: flex; align-items: center; gap: 7px; padding: 3px; border-radius: 8px; text-align: left; color: #a88f87; }
.opts button.on { color: #fdf1e3; }
.opts button.on kbd { background: #c3182c; }
.opts button:hover { color: #fff; }
.tip { margin-top: 11px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,.09); color: #ffd99a; min-height: 46px; }
.p.mini { width: auto; max-width: 272px; padding: 8px 14px 8px 8px; cursor: pointer; }
.p.mini .logo { width: 36px; height: 36px; border-radius: 10px; }
.p.mini .big { font-size: 15px; }
.p.mini .why, .p.mini .body { display: none; }
.pops { position: fixed; left: 50%; top: 15%; transform: translateX(-50%); display: grid; justify-items: center; gap: 8px; pointer-events: none; text-align: center; width: min(520px, 90vw); }
.pop { padding: 10px 22px; border-radius: 16px; color: #fdf1e3; background: rgba(30,9,13,.85); box-shadow: 0 0 0 1px rgba(255,176,32,.3); font: 500 15px/1.35 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; animation: pop 3.2s both; }
.pop b { display: block; font-size: 25px; font-weight: 900; line-height: 1.2; color: #ffc34d; }
@keyframes pop { 0% { opacity: 0; transform: scale(.6); } 7% { opacity: 1; transform: scale(1.08); } 11%, 85% { opacity: 1; transform: none; } 100% { opacity: 0; transform: translateY(-14px); } }
@media (max-height: 560px) { .tip, .cap, .moods { display: none; } }
@media (prefers-reduced-motion: reduce) { .p .logo { animation: none !important; } .pop { animation-name: fade; } @keyframes fade { 0%, 100% { opacity: 0; } 10%, 90% { opacity: 1; } } }`;

  const levelOf = (score) => { let i = 0; while (i + 1 < LEVELS.length && score >= LEVELS[i + 1][0]) i++; return i; };
  const num = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',');

  // act(name) is called with: drive, line, xray, replay, hide, play, stay, or mood:<style>
  function create(doc, logo, act) {
    const el = (tag, cls, ...kids) => { const e = doc.createElement(tag); if (cls) e.className = cls; for (const k of kids) e.append(k); return e; };
    const set = (e, t) => { if (e.textContent !== t) e.textContent = t; };
    const button = (cls, name, ...kids) => { const b = el('button', cls, ...kids); b.type = 'button'; b.addEventListener('click', (e) => { e.stopPropagation(); act(typeof name === 'function' ? name() : name); }); return b; };

    const host = el('div'), root = host.attachShadow({ mode: 'open' });
    host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483000';
    // Clicks on the panel must not steer or boost, nor take the keyboard away from the game.
    for (const k of ['mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'dblclick']) host.addEventListener(k, (e) => { e.stopPropagation(); if (k === 'mousedown') e.preventDefault(); });

    const style = el('style'); style.textContent = CSS;
    const img = el('img', 'logo'); img.src = logo; img.alt = '';
    const big = el('div', 'big'), why = el('div', 'why');
    const mainText = el('span'), mainKey = el('kbd'); let mainAct = 'drive'; mainKey.textContent = 'T';
    const main = button('main', () => mainAct, mainText, mainKey);
    const lvl = el('span'), next = el('span'), fill = el('i');
    const stat = (label) => { const b = el('b'), s = el('span'); s.textContent = label; return [b, el('div', '', b, s)]; };
    const [rank, rankBox] = stat('Rank'), [kills, killsBox] = stat('Snakes beaten'), [best, bestBox] = stat('Best score');
    const moods = MOODS.map(([id, name, title]) => { const b = button('', 'mood:' + id); b.textContent = name; b.title = title; return b; });
    const opt = (key, name) => { const k = el('kbd'), s = el('span'); k.textContent = key; const b = button('', name, k, s); return [b, s]; };
    const [lineB, lineT] = opt('V', 'line'), [xrayB, xrayT] = opt('X', 'xray'), [replayB, replayT] = opt('R', 'replay'), [hideB, hideT] = opt('H', 'hide');
    hideT.textContent = 'Shrink this';
    const cap = el('div', 'cap'); cap.textContent = 'How should I play?';
    const tip = el('div', 'tip');
    const body = el('div', 'body', main, el('div', 'lvl', lvl, next), el('div', 'bar', fill), el('div', 'stats', rankBox, killsBox, bestBox), cap, el('div', 'moods', ...moods), el('div', 'opts', lineB, xrayB, replayB, hideB), tip);
    const panel = el('div', 'p', el('div', 'row', img, el('div', 'say', big, why)), body);
    const pops = el('div', 'pops');
    let mini = false; panel.addEventListener('click', () => { if (mini) act('hide'); });
    root.append(style, panel, pops); doc.body.append(host);

    let mode = '', modeAt = -1e9, title = '', tipKind = '', tipAt = -1e9, tipN = Math.floor(Math.random() * 9);

    // v: now, alive, on, picking, joining, wait (seconds to the next game, or null), first, error, mode, prey, score, rank, of, bestRank, kills, best, mood, line, xray, replay, mini
    function show(v) {
      mini = v.mini;
      const kind = v.alive ? (v.on ? 'bot' : 'you') : 'menu';
      let head, text;
      if (v.error) { head = 'Something broke'; text = v.error; mode = ''; }
      else if (kind === 'you') { head = 'You are driving'; text = 'Mouse steers. Hold click to boost.'; mode = ''; }
      else if (kind === 'menu') {
        mode = '';
        if (v.picking) { head = 'Nice skins, huh?'; text = 'Pick one and press Save. I will wait.'; }
        else if (v.joining) { head = 'Here we go!'; text = 'Joining a server'; }
        else if (v.wait !== null) { head = `Next game in ${v.wait}`; text = 'Want to change your name or skin first?'; }
        else { head = v.first ? 'Hungry?' : 'Ready when you are'; text = v.on ? 'Press Play and I will do the rest.' : 'Press Play. You will be driving.'; }
      } else { // hold each message long enough to read; danger may cut in sooner
        const m = SAY[v.mode] ? v.mode : 'roam', urgent = m === 'escape' || m === 'trapped';
        if (m !== mode && v.now - modeAt > (urgent ? 500 : 1400)) { mode = m; modeAt = v.now; const s = SAY[m][0]; title = s[Math.floor(Math.random() * s.length)]; }
        if (!mode) { mode = m; modeAt = v.now; title = SAY[m][0][0]; }
        head = title; text = SAY[mode][1].replace('{prey}', () => v.prey || 'another snake');
      }
      set(big, head); set(why, text);
      const cls = 'p ' + kind + (mode === 'escape' || mode === 'trapped' ? ' hot' : mode === 'feast' || mode === 'eat' ? ' eat' : '') + (mini ? ' mini' : '');
      if (panel.className !== cls) panel.className = cls;

      const [t, k, a] = kind === 'bot' ? ['Let me drive', 'T', 'drive'] : kind === 'you' ? ['Let Gluttony drive', 'T', 'drive'] : v.wait !== null ? ['Stay here', '', 'stay'] : ['Play', '', 'play'];
      set(mainText, t); set(mainKey, k); mainKey.style.display = k ? '' : 'none'; mainAct = a; main.style.display = v.picking || (kind === 'menu' && v.joining) ? 'none' : '';

      const i = levelOf(v.score), lo = LEVELS[i][0], up = LEVELS[i + 1];
      set(lvl, LEVELS[i][1]); set(next, up ? `${up[1]} at ${num(up[0])}` : 'Top of the food chain');
      fill.style.width = (up ? Math.min(100, (v.score - lo) / (up[0] - lo) * 100) : 100).toFixed(0) + '%';
      set(rank, v.alive && v.rank ? `${v.rank} / ${v.of || '?'}` : String(v.bestRank || '-')); set(kills, String(v.kills)); set(best, num(v.best));
      moods.forEach((b, n) => { b.className = MOODS[n][0] === v.mood ? 'on' : ''; });
      for (const [b, t, name, on] of [[lineB, lineT, 'Line', v.line], [xrayB, xrayT, 'X-ray', v.xray], [replayB, replayT, 'Replay', v.replay]]) { b.className = on ? 'on' : ''; set(t, `${name}: ${on ? 'on' : 'off'}`); }

      if (kind !== tipKind || v.now - tipAt > 9000) { tipKind = kind; tipAt = v.now; set(tip, TIPS[kind][tipN++ % TIPS[kind].length]); }
    }

    function pop(titleText, text) {
      const b = el('b'); b.textContent = titleText;
      const p = el('div', 'pop', b); if (text) p.append(text);
      if (pops.children.length > 1) pops.children[0].remove();
      pops.append(p); setTimeout(() => p.remove(), 3200);
    }
    return { show, pop };
  }
  return { create, levelOf, LEVELS, MOODS, num };
})();
if (typeof module !== 'undefined') module.exports = GluttonyHud;
