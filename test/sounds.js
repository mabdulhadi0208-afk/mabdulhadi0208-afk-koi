// Koi 2.2.1: interface sounds (the family spec, SOUNDS.md). No AudioContext before a gesture; after one, entering a
// flow-hover control ticks and pressing a button tocks; hover ticks are throttled to one per 45 ms; the "Interface
// sounds" switch in the menu-bar panel silences them everywhere. The AudioContext is a counting stub.
//   xvfb-run -a npx electron test/sounds.js --no-sandbox
const { app, ipcMain } = require('electron');
const fs = require('fs');
require('./fake-mac');
const LOG = '/tmp/koi-sounds.log'; fs.writeFileSync(LOG, '');
let fails = 0; const out = s => { console.log(s); fs.appendFileSync(LOG, s + '\n'); };
const ok = (c, m) => { out((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const errs = []; app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (...a) => { const e = a[0] && a[0].level !== undefined ? a[0] : { level: a[1], message: a[2] }; if (e.level === 'error' || e.level === 3) errs.push(e.message); });
  // a stub AudioContext that only counts what would sound
  wc.on('dom-ready', () => wc.executeJavaScript(`(()=>{if(window.__stub)return;window.__stub={made:0,osc:0};const N=()=>({connect(){},disconnect(){},start(){},stop(){},gain:{value:1,setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}},frequency:{value:0,setValueAtTime(){},exponentialRampToValueAtTime(){}},Q:{}});
    window.AudioContext=function(){__stub.made++;this.state='running';this.currentTime=0;this.sampleRate=8000;this.destination={}};
    Object.assign(AudioContext.prototype,{createGain:N,createBiquadFilter:N,createOscillator(){__stub.osc++;return N()},createBufferSource:N,createBuffer(){return {getChannelData:()=>new Float32Array(48)}},resume(){},suspend(){}})})()`).catch(() => {}));
});
require('../main.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const T = global.__koiTest; await sleep(2500);
  const pw = await T.popover({ theme: 'light' }); await sleep(1400); const wc = pw.webContents;
  const js = s => wc.executeJavaScript(s);
  const at = async sel => js(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [Math.round(r.left+r.width/2),Math.round(r.top+r.height/2)]})()`);
  const move = (x, y) => wc.sendInputEvent({ type: 'mouseMove', x, y });
  const press = async (x, y) => { wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 }); await sleep(120); };
  const st = () => js('({...KoiSound.stats(),made:__stub.made,osc:__stub.osc})');
  const [hx, hy] = await at('#hd'), [ax, ay] = await at('#r-sound'), [bx, by] = await at('#r-login'), [sx, sy] = await at('#s-size button[data-v="1.2"]');
  move(ax, ay); await sleep(100); move(bx, by); await sleep(100);
  let s = await st(); ok(s.made === 0 && s.hover === 0, `no AudioContext and no sound before a gesture (${JSON.stringify(s)})`);
  await press(hx, hy); s = await st(); ok(s.armed && s.made === 0, 'a click on plain panel space arms the sounds without making a sound');
  move(1, 1); await sleep(60); move(ax, ay); await sleep(80); s = await st();
  ok(s.hover === 1 && s.made === 1 && s.osc >= 1, `pointing at a row plays the hover tick (${s.hover} tick, ${s.made} context)`);
  await sleep(60); const burst = await js(`(()=>{const a=KoiSound.stats().hover,rows=[...document.querySelectorAll('.res')];rows.slice(0,6).forEach(r=>KoiSound.hover(r));return KoiSound.stats().hover-a})()`);
  ok(burst === 1, `sweeping across six rows at once ticks once: one per 45 ms (${burst})`);
  await sleep(80); move(1, 1); await sleep(60); move(bx, by); await sleep(60); s = await st(); ok(s.hover === 3, `the next row ticks again after the throttle (${s.hover})`);
  await press(sx, sy); s = await st(); ok(s.click === 1, `pressing a segment plays the click (${s.click})`);
  const [ux, uy] = await at('#r-auto'); await press(ux, uy); s = await st(); ok(s.done === 1, 'flipping a switch plays the two-note done');
  ok(s.made === 1, 'one shared AudioContext');
  // the switch turns them off, everywhere
  ipcMain.emit('pop:set', {}, 'uiSounds', false); await sleep(200);
  const before = await st(); move(1, 1); await sleep(80); move(ax, ay); await sleep(80); await press(sx, sy); const after = await st();
  ok(after.hover === before.hover && after.click === before.click && after.osc === before.osc, 'Interface sounds off: silence');
  ok(T.state().S.uiSounds === false, 'the setting is saved');
  ipcMain.emit('pop:set', {}, 'uiSounds', true); await sleep(200); move(1, 1); await sleep(80); move(ax, ay); await sleep(80); ok((await st()).hover === after.hover + 1, 'switched back on, the ticks return');
  const files = ['popover.html', 'settings.html', 'update.html', 'about.html', 'perm.html', 'switcher.html', 'app.html'].filter(f => !/uisound\.js/.test(fs.readFileSync(require('path').join(__dirname, '..', 'renderer', f), 'utf8')));
  ok(!files.length, 'every Koi window loads the interface sounds' + (files.length ? ' (missing: ' + files.join(', ') + ')' : ''));
  ok(errs.length === 0, 'no console errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  out(fails ? `DONE with ${fails} FAIL` : 'DONE all PASS'); app.exit(fails ? 1 : 0);
});
