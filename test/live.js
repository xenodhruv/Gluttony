/*
 * Plays the real game in a separate headless Chrome with a throwaway profile.
 *   node test/live.js [--secs 50] [--shots DIR] [--every 5] [--ext] [--deaths DIR]
 *                     [--record FILE] [--script FILE]
 * --record appends thinned frames (one JSON per line) of what the bot saw.
 * --script injects another build instead of dist/gluttony.user.js.
 * --ext installs extension/ into that profile instead of injecting the script.
 * Joins a public server as one player.
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const secs = +arg('secs', 50), every = +arg('every', 5), shots = arg('shots', null);
const ext = process.argv.includes('--ext');
const chrome = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gluttony-live-'));
  const p = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run',
    // the game is HTTP-only; skip Chrome's HTTPS-first warning in this throwaway profile
    '--disable-features=HttpsUpgrades,HttpsFirstBalancedMode,HttpsFirstBalancedModeAutoEnable', '--mute-audio', ...(ext ? ['--remote-debugging-pipe', '--enable-unsafe-extension-debugging'] : []), '--window-size=1280,800', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe', ...(ext ? ['pipe', 'pipe'] : [])] });
  let ws;
  try {
    const url = await new Promise((ok, no) => { let b = ''; p.stderr.on('data', (d) => { b += d; const m = b.match(/ws:\/\/\S+/); if (m) ok(m[0]); }); p.on('error', no); setTimeout(() => no(new Error('chrome did not start')), 15000); });
    if (ext) { // Chrome only accepts extension installs over the pipe
      const res = await new Promise((ok) => {
        let b = ''; p.stdio[4].on('data', (d) => { b += d; if (b.includes('\0')) ok(b.split('\0')[0]); });
        p.stdio[3].write(JSON.stringify({ id: 1, method: 'Extensions.loadUnpacked', params: { path: path.join(__dirname, '..', 'extension') } }) + '\0');
        setTimeout(() => ok('{"error":"timeout"}'), 10000);
      });
      console.log('extension', res); if (JSON.parse(res).error) throw new Error('extension did not load');
    }
    const list = await (await fetch(`http://${new URL(url).host}/json`)).json();
    ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; });
    let id = 0; const pend = new Map();
    ws.onmessage = (m) => {
      const o = JSON.parse(m.data);
      if (o.id) { const f = pend.get(o.id); pend.delete(o.id); if (f) f(o); }
      else if (o.method === 'Runtime.exceptionThrown') console.log('PAGE EXCEPTION', o.params.exceptionDetails.exception?.description?.slice(0, 300));
    };
    const cmd = (method, params = {}) => new Promise((r, no) => { // a sleeping PC can drop replies
      setTimeout(() => no(new Error(`${method}: no reply in 20 s`)), 20000).unref();
      pend.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    const nav = async (url) => { const r = (await cmd('Page.navigate', { url })).result; if (r.errorText) throw new Error(`${url}: ${r.errorText}`); };
    const ev = async (e) => { const r = (await cmd('Runtime.evaluate', { expression: e, returnByValue: true })).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed'); return r.result.value; };
    await cmd('Page.enable'); await cmd('Runtime.enable');
    await nav('http://slither.com/io');
    for (let i = 0; i < 40 && !(await ev('document.readyState === "complete" && typeof play_btn !== "undefined"').catch(() => false)); i++) await sleep(250);
    if (!ext) await ev(fs.readFileSync(arg('script', path.join(__dirname, '..', 'dist', 'gluttony.user.js')), 'utf8') + ';0');
    await sleep(1500);
    await ev('play_btn.elem.onclick(); 0');
    for (let i = 0; i < 60 && !(await ev('!!(slither && foods_c)').catch(() => false)); i++) await sleep(250);
    console.log('constants', await ev('JSON.stringify({nsp1,nsp2,nsp3,mamu,spangdv,default_msl,mscps,cst,protocol_version,grd,flux_grd,food:foods.slice(0,foods_c).map(f=>+f.sz.toFixed(1)).slice(0,30),sct:slither&&slither.sct})').catch(String));
    const t0 = Date.now(); let n = 0, deaths = 0;
    while (Date.now() - t0 < secs * 1000) {
      await sleep(every * 1000);
      const s = await ev('__gluttony.status()');
      console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s`, JSON.stringify(s));
      if (arg('record', null)) {
        const rec = await ev(`(() => { const B = __gluttony.state.box, R = Math.round, last = window.__recT || 0; let n = 0, out = [];
          for (const q of B) { if (q.w.t <= last || n++ % 3) continue; window.__recT = q.w.t;
            const S = (o) => [o.id, R(o.x), R(o.y), +o.ang.toFixed(2), +o.wang.toFixed(2), +o.sp.toFixed(1), +o.sc.toFixed(2), o.pts.length, o.pts.filter((_, i) => i % 3 === 0).map((p) => [R(p[0]), R(p[1])])];
            out.push({ t: +q.w.t.toFixed(3), me: S(q.w.me), score: q.w.me.score, mode: q.mode, boost: q.boost, snakes: q.w.snakes.map(S), foods: n % 36 === 1 ? q.w.foods.map((f) => [R(f.x), R(f.y), R(f.sz)]) : undefined }); }
          return out.map((o) => JSON.stringify(o)).join('\\n'); })()`);
        if (rec) fs.appendFileSync(arg('record'), rec + '\n');
      }
      if (s.games.length > deaths) {
        deaths = s.games.length;
        const box = await ev('JSON.stringify(__gluttony.state.lastDeath)');
        if (arg('deaths', null)) fs.writeFileSync(path.join(arg('deaths'), `death-${Date.now()}.json`), box);
      }
      if (shots && n++ % 4 === 1) { const r = await cmd('Page.captureScreenshot', { format: 'jpeg', quality: 70 }); fs.writeFileSync(path.join(shots, `live${n}.jpg`), Buffer.from(r.result.data, 'base64')); }
    }
  } finally {
    if (ws) { try { ws.send(JSON.stringify({ id: 1e9, method: 'Browser.close' })); } catch (e) { /* closing anyway */ } }
    await Promise.race([new Promise((r) => p.on('exit', r)), sleep(4000)]);
    p.kill();
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.log('left temp profile at', dir); }
  }
  process.exit();
})().catch((e) => { console.error(e); process.exit(1); });
