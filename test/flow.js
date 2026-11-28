// Koi 2.2: the Maison checks. Opens every Koi window in light and dark (menu-bar panel, Hotkeys and each of its
// sections, About, every update card state), then hovers every flow-hover control for real and checks that the label,
// icons and key caps contrast with the fill by at least 3:1 once the fill has grown. Also checks the 2.2 features:
// Undo for a removed app hotkey, export and import of settings, the shortcut sheet, the searchable app picker, the
// Hotkeys window remembering its size and place, and that no rainbow, blur or backdrop-filter is left in the CSS.
//   xvfb-run -a -s "-screen 0 1440x900x24" npx electron test/flow.js --no-sandbox   (KOI_SHOTS=dir saves screenshots)
const { app, ipcMain } = require('electron');
const fs = require('fs'), path = require('path'), os = require('os');
const { ud } = require('./fake-mac');
const LOG = '/tmp/koi-flow.log'; fs.writeFileSync(LOG, '');
let fails = 0; const out = s => { console.log(s); fs.appendFileSync(LOG, s + '\n'); };
const ok = (c, m) => { out((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const SHOTS = process.env.KOI_SHOTS || '';
const wins = new Set(); app.on('browser-window-created', (_e, w) => wins.add(w));
const errs = []; app.on('web-contents-created', (_e, wc) => wc.on('console-message', (...a) => { const e = a[0] && a[0].level !== undefined ? a[0] : { level: a[1], message: a[2] }; if (e.level === 'error' || e.level === 3) errs.push(e.message); }));
process.on('uncaughtException', e => ok(false, 'uncaught: ' + e.message));
require('../main.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const find = re => [...wins].find(w => !w.isDestroyed() && re.test(w.webContents.getURL()));
const R = path.join(__dirname, '..', 'renderer');

// in the page: list the visible flow controls, and measure one after it has been hovered
const LIST = `(()=>{const sel=window.KoiFlow;if(!sel)return [];return [...document.querySelectorAll(sel)].map((e,i)=>{e.dataset.fi=i;const r=e.getBoundingClientRect(),cs=getComputedStyle(e);
  let op=1;for(let n=e;n;n=n.parentElement)op*=+getComputedStyle(n).opacity;
  const vis=r.width>8&&r.height>8&&cs.visibility!=='hidden'&&cs.display!=='none'&&op>.5&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth&&!e.closest('[style*="display: none"]')&&(()=>{const h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!h&&(h===e||e.contains(h))})();
  return vis?{i,x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),r:{x:r.left,y:r.top,w:r.width,h:r.height},pos:cs.position,ov:cs.overflowX+'/'+cs.overflowY,name:(e.textContent||e.id||e.className).trim().replace(/\\s+/g,' ').slice(0,28)}:null}).filter(Boolean)})()`;
const MEASURE = i => `(()=>{const e=document.querySelector('[data-fi="${i}"]');if(!e)return null;
  const parse=c=>{let m=/rgba?\\(([^)]+)\\)/.exec(c);if(m){const p=m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number);return [p[0],p[1],p[2],p.length>3?p[3]:1]}
    m=/color\\(srgb ([^)]+)\\)/.exec(c);if(m){const p=m[1].split(/[ \\/]+/).filter(Boolean).map(Number);return [p[0]*255,p[1]*255,p[2]*255,p.length>3?p[3]:1]}return null};
  const bgOf=el=>{let acc=null;for(let n=el;n;n=n.parentElement){const c=parse(getComputedStyle(n).backgroundColor);if(c&&c[3]>0){acc=acc?mix(acc,c):c;if(acc[3]>=.99)return acc}}const root=document.documentElement.classList.contains('dark')?[13,12,10,1]:[246,243,237,1];return acc?mix(acc,root):root};
  const mix=(top,bot)=>{const a=top[3];return [top[0]*a+bot[0]*(1-a),top[1]*a+bot[1]*(1-a),top[2]*a+bot[2]*(1-a),Math.min(1,a+bot[3]*(1-a))]};
  const lum=c=>{const f=v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)};return .2126*f(c[0])+.7152*f(c[1])+.0722*f(c[2])};
  const ratio=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
  const fb=getComputedStyle(e,'::before'),fc=parse(fb.backgroundColor),m=/matrix\\(([^)]+)\\)/.exec(fb.transform),sc=m?+m[1].split(',')[0]:0;
  if(!fc)return {skip:'no fill'};const fill=fc[3]>=.99?fc:mix(fc,bgOf(e));
  let worst=99,what='';const check=(el,label)=>{const c=parse(getComputedStyle(el).color);if(!c||c[3]<.3)return;const col=c[3]>=.99?c:mix(c,fill);const r=ratio(col,fill);if(r<worst){worst=r;what=label}};
  check(e,'label');
  for(const d of e.querySelectorAll('*')){const cs=getComputedStyle(d);if(cs.display==='none'||cs.visibility==='hidden'||+cs.opacity<.3)continue;
    const hasText=[...d.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());const isIcon=d.tagName==='svg';if(hasText||isIcon||d.tagName==='KBD')check(d,d.tagName.toLowerCase()+(d.className&&typeof d.className==='string'?'.'+d.className.split(' ')[0]:''))}
  return {scale:+sc.toFixed(2),worst:+worst.toFixed(2),what}})()`;

// 2.2.1: the fill must stay inside its control. In 2.2.0 a later `all:unset` in the film undid the clip, and the fill of
// Done grew across the whole window. So every control must be positioned and clip, and a pixel diff around it at full
// fill must show nothing changed outside its box.
async function grab(wc, rr) { const img = await wc.capturePage(rr); const sz = img.getSize(), f = rr.width ? sz.width / rr.width : 1; return { b: img.toBitmap(), w: sz.width, h: sz.height, f }; }
function outside(a, b, rr, br, pad = 3) {
  if (a.w !== b.w || a.h !== b.h) return -1; let n = 0;
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
    const cx = rr.x + x / a.f, cy = rr.y + y / a.f;
    if (cx > br.x - pad && cx < br.x + br.w + pad && cy > br.y - pad && cy < br.y + br.h + pad) continue;
    const i = (y * a.w + x) * 4; if (Math.abs(a.b[i] - b.b[i]) + Math.abs(a.b[i + 1] - b.b[i + 1]) + Math.abs(a.b[i + 2] - b.b[i + 2]) > 60) n++;
  }
  return n;
}
async function hoverAll(w, tag, max = 40, shotName = '') {
  const wc = w.webContents; let list = await wc.executeJavaScript(LIST).catch(() => []);
  list = list.slice(0, max); let bad = [], n = 0;
  const [W, H] = w.getContentSize();
  for (const it of list) {
    if (it.pos === 'static' || !/hidden|clip/.test(it.ov)) bad.push(`${it.name}: fill not clipped (position ${it.pos}, overflow ${it.ov})`);
    const m = 40, rr = { x: Math.max(0, Math.floor(it.r.x - m)), y: Math.max(0, Math.floor(it.r.y - m)) }; rr.width = Math.min(W - rr.x, Math.ceil(it.r.w + 2 * m)); rr.height = Math.min(H - rr.y, Math.ceil(it.r.h + 2 * m));
    wc.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 }); await sleep(560);
    const before = await grab(wc, rr);
    wc.sendInputEvent({ type: 'mouseMove', x: it.x, y: it.y }); await sleep(900);
    const r = await wc.executeJavaScript(MEASURE(it.i)).catch(e => ({ err: e.message }));
    const after = await grab(wc, rr);
    const leak = outside(before, after, rr, it.r);
    if (leak > 12) bad.push(`${it.name}: the fill leaks outside the control (${leak} px)`);
    if (shotName && /Done|Start using/.test(it.name) && SHOTS) fs.writeFileSync(path.join(SHOTS, shotName + '-done-hover.png'), (await wc.capturePage()).toPNG());
    if (!r || r.skip || r.err) continue;
    n++;
    if (r.scale < .95) bad.push(`${it.name}: fill did not grow (${r.scale})`);
    else if (r.worst < 3) bad.push(`${it.name}: ${r.what} ${r.worst}:1`);
  }
  wc.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
  ok(n > 0 && !bad.length, `${tag}: ${n} flow controls fill on hover, stay clipped inside their box and keep 3:1 contrast` + (bad.length ? ' | ' + bad.slice(0, 5).join(' | ') : ''));
}
async function shot(w, name) {
  if (!SHOTS || !w || w.isDestroyed()) return;
  const img = await w.webContents.capturePage(); fs.writeFileSync(path.join(SHOTS, name + '.png'), img.toPNG());
}

app.whenReady().then(async () => {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const T = global.__koiTest; await sleep(2500);
  const ONLY = process.env.KOI_FLOW_ONLY || '';   // 'film' runs only the film checks (to prove the test catches 2.2.0)
  for (const theme of (ONLY ? [] : ['light', 'dark'])) {
    T.state().S.theme = theme;
    // the menu-bar panel
    const pw = await T.popover({ theme }); await sleep(1500);
    await shot(pw, `popover-${theme}`);
    await hoverAll(pw, `menu-bar panel (${theme})`);
    T.hidePopover(); await sleep(500);
    // Hotkeys, every section
    ipcMain.emit('pop:action', { sender: null }, 'hotkeys'); await sleep(1800);
    const sw = find(/settings\.html/);
    ok(!!sw, `Hotkeys opens (${theme})`);
    if (sw) {
      for (const p of ['summon', 'apps', 'switch', 'access', 'tips', 'keys', 'backup']) {
        await sw.webContents.executeJavaScript(`window.__go(${JSON.stringify(p)})`); await sleep(900);
        await shot(sw, `hotkeys-${p}-${theme}`);
        await hoverAll(sw, `Hotkeys, ${p} (${theme})`, 14);
      }
      sw.close(); await sleep(500);
    }
    // About
    const aw = T.about(); await sleep(1500); await shot(aw, `about-${theme}`); await hoverAll(aw, `About (${theme})`); aw.close(); await sleep(300);
    // the update card, every state
    for (const st of ['available', 'downloading', 'ready', 'error', 'installing']) {
      const c = T.updateCard({ status: st, latest: 'v2.2.0', current: '2.1.3', size: 98e6, bytes: 41e6, progress: 42, speed: 6.2e6, eta: 9, error: st === 'error' ? 'GitHub did not answer' : '', lastCheck: Date.now() });
      await sleep(1300); await shot(c, `update-${st}-${theme}`);
      if (st !== 'installing') await hoverAll(c, `update card, ${st} (${theme})`);
      const txt = await c.webContents.executeJavaScript(`[...document.querySelectorAll('.t b,.t small,.meta,#note')].map(e=>({w:e.scrollWidth,c:e.clientWidth,t:e.textContent}))`);
      const clipped = txt.filter(x => x.t && x.w > x.c + 1);
      ok(!clipped.length, `update card, ${st} (${theme}): no cut-off text` + (clipped.length ? ' (' + clipped.map(x => x.t).join(' | ') + ')' : ''));
    }
    T.closeCard(); await sleep(600);
  }

  // ---- the film (2.2.1): What is new runs to its end card at real window sizes, motion on and reduced; every button
  // there (Done, Watch the full tour, Skip) must keep its fill inside itself, and the content must stay visible ----
  for (const [fw, fh, reduce] of [[1520, 950, false], [1280, 800, true], [1920, 1080, false]]) {
    ipcMain.emit('pop:action', { sender: null }, 'whatsnew'); await sleep(1200);
    const tw = T.tourWin(); if (!tw) { ok(false, 'the film window opens'); continue; }
    tw.setContentSize(fw, fh); tw.center();
    if (reduce) { try { tw.webContents.debugger.attach(); await tw.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); } catch (e) {} }
    const tag = `film ${fw}x${fh}${reduce ? ' reduced motion' : ''}`;
    await sleep(3500); if (SHOTS) fs.writeFileSync(path.join(SHOTS, `film-${fw}x${fh}${reduce ? '-reduced' : ''}-whatsnew.png`), (await tw.webContents.capturePage()).toPNG());
    let end = false; for (let k = 0; k < 40 && !end; k++) { await sleep(500); end = await tw.webContents.executeJavaScript(`!!document.getElementById('st')&&+getComputedStyle(document.querySelector('#scene .btns')).opacity>.95`).catch(() => false); }
    ok(end, `${tag}: the film reaches its end card with Done`);
    const view = await tw.webContents.executeJavaScript(`(()=>{const W=innerWidth,H=innerHeight,big=[...document.querySelectorAll('#film *')].filter(e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return +cs.opacity>.2&&cs.visibility!=='hidden'&&r.width>W*1.05&&r.height>H*.6&&!e.matches('#bk,#vig,#scene,.pools,.bar,#pg,.wmk,.wmk *')});
      const t=document.getElementById('st').getBoundingClientRect(),hit=document.elementFromPoint(t.left+t.width/2,t.top+t.height/2);return {big:big.map(e=>e.tagName+'.'+e.className).slice(0,4),doneOnTop:!!hit&&!!hit.closest('#st')}})()`);
    ok(!view.big.length && view.doneOnTop, `${tag}: nothing oversized covers the scene, Done is on top (${JSON.stringify(view)})`);
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, `film-${fw}x${fh}${reduce ? '-reduced' : ''}-end.png`), (await tw.webContents.capturePage()).toPNG());
    await hoverAll(tw, tag, 12, `film-${fw}x${fh}${reduce ? '-reduced' : ''}`);
    tw.close(); await sleep(600);
  }

  if (ONLY === 'film') { out(fails ? `DONE with ${fails} FAIL` : 'DONE all PASS'); app.exit(fails ? 1 : 0); return; }
  // ---- 2.2 features ----
  T.state().S.theme = 'dark';
  T.setHotkeys('Alt+Space', [{ acc: 'Control+Alt+S', name: 'Safari', path: '/Applications/Safari.app' }, { acc: 'Control+Alt+T', name: 'Terminal', path: '/Applications/Terminal.app' }]);
  ipcMain.emit('pop:action', { sender: null }, 'shortcuts'); await sleep(1800);
  let sw = find(/settings\.html/);
  const keysOn = sw && await sw.webContents.executeJavaScript(`document.getElementById('p-keys').classList.contains('on')&&document.querySelectorAll('#keys .kr').length`);
  ok(keysOn >= 15, `? in the panel opens Hotkeys on the shortcut sheet (${keysOn} shortcuts listed)`);
  // Undo
  await sw.webContents.executeJavaScript(`window.__go('apps')`); await sleep(600);
  await sw.webContents.executeJavaScript(`document.querySelector('[data-x="0"]').click()`); await sleep(700);
  let names = () => T.state().S.hotkeys.map(h => h.name).join(',');
  const toast = await sw.webContents.executeJavaScript(`document.getElementById('toast').classList.contains('on')&&document.getElementById('toastT').textContent`);
  ok(names() === 'Terminal' && /Safari/.test(toast || ''), `removing an app hotkey shows Undo (${toast})`);
  await shot(sw, 'hotkeys-undo-dark');
  await sw.webContents.executeJavaScript(`document.getElementById('toastU').click()`); await sleep(700);
  ok(names() === 'Safari,Terminal', `Undo puts it back in its place (${names()})`);
  // the searchable picker
  await sw.webContents.executeJavaScript(`document.getElementById('add').click()`); await sleep(500);
  const pk = await sw.webContents.executeJavaScript(`(async()=>{const q=document.getElementById('pq');q.value='vis';q.dispatchEvent(new Event('input'));await new Promise(r=>setTimeout(r,80));return {n:document.querySelectorAll('#pls .res').length,first:(document.querySelector('#pls .res')||{}).textContent,focus:document.activeElement===q}})()`);
  ok(pk.n >= 1 && /Visual Studio Code/.test(pk.first) && pk.focus, `the app picker filters as you type (${pk.n}: ${pk.first})`);
  await shot(sw, 'hotkeys-picker-dark');
  await sw.webContents.executeJavaScript(`document.getElementById('pq').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);
  ok(await sw.webContents.executeJavaScript(`!document.getElementById('pick')&&document.getElementById('add').style.display===''`), 'Esc closes the picker');
  // export and import
  const f = path.join(os.tmpdir(), 'koi-export-' + process.pid + '.json');
  const ex = await sw.webContents.executeJavaScript(`koiAPI.s.exportTo(${JSON.stringify(f)})`);
  const data = JSON.parse(fs.readFileSync(f, 'utf8'));
  ok(ex.ok && data.koi === 'settings' && data.settings.hotkeys.length === 2 && data.settings.shortcut === 'Alt+Space', 'export writes the settings and both app hotkeys');
  T.setHotkeys('Alt+Space', []); T.state().S.theme = 'light';
  const im = await sw.webContents.executeJavaScript(`koiAPI.s.importFrom(${JSON.stringify(f)})`);
  ok(im.ok && im.hotkeys === 2 && names() === 'Safari,Terminal' && T.state().S.theme === 'dark', `import brings them back (${JSON.stringify(im)})`);
  fs.writeFileSync(f, '{"hello":1}');
  const bad = await sw.webContents.executeJavaScript(`koiAPI.s.importFrom(${JSON.stringify(f)})`);
  ok(!bad.ok && /not a Koi settings file/.test(bad.msg) && names() === 'Safari,Terminal', 'a file that is not Koi settings is refused and changes nothing');
  fs.rmSync(f, { force: true });
  // remembers size and place
  sw.setBounds({ x: 120, y: 90, width: 1010, height: 720 }); await sleep(700); sw.close(); await sleep(600);
  ipcMain.emit('pop:action', { sender: null }, 'hotkeys'); await sleep(1500); sw = find(/settings\.html/);
  const b = sw && sw.getBounds();
  ok(b && b.width === 1010 && b.height === 720, `Hotkeys reopens at its last size (${b && b.width}x${b && b.height})`);
  // Command 2 goes to the second section
  sw.webContents.sendInputEvent({ type: 'keyDown', keyCode: '2', modifiers: ['meta'] }); await sleep(400);
  ok(await sw.webContents.executeJavaScript(`document.getElementById('p-apps').classList.contains('on')`), 'Command 2 goes to App hotkeys');
  sw.close(); await sleep(400);

  // ---- the CSS rules ----
  const css = ['koi.css', 'popover.html', 'settings.html', 'update.html', 'about.html', 'perm.html', 'switcher.html', 'app.html'].map(n => [n, fs.readFileSync(path.join(R, n), 'utf8')]);
  const RAIN = /#5b8cff|#a66be3|#f4679b|#13c1cd|#fdb173|#e21583|#6519ce|#ff4f8b|#3fd4ff/i;
  ok(!css.filter(([, s]) => RAIN.test(s)).length, 'no Nova rainbow colours left' + css.filter(([, s]) => RAIN.test(s)).map(([n]) => ' ' + n).join(''));
  ok(!css.filter(([, s]) => /backdrop-filter|filter:\s*blur|blur\(/.test(s)).length, 'no blur or backdrop-filter anywhere');
  const kf = css.flatMap(([n, s]) => (s.match(/@keyframes [\w-]+\{[^@]*?\}\}/g) || []).map(k => [n, k]));
  const badKf = kf.filter(([, k]) => /[{;](filter|width|height|left|top|margin|background|color|box-shadow)\s*:/.test(k));
  ok(kf.length > 10 && !badKf.length, `every keyframe animates only transform and opacity (${kf.length} checked)` + badKf.map(([n, k]) => ' ' + n + ':' + k.slice(0, 30)).join(''));
  const inf = css.filter(([, s]) => /infinite/.test(s)).map(([n]) => n);
  ok(!inf.length, 'nothing loops forever' + (inf.length ? ' (' + inf.join(', ') + ')' : ''));
  ok(fs.existsSync(path.join(R, 'fonts', 'instrument-serif.woff2')) && fs.existsSync(path.join(R, 'fonts', 'geist.woff2')) && fs.existsSync(path.join(R, 'fonts', 'OFL-Geist.txt')), 'Instrument Serif and Geist ship with their licences');
  ok(errs.length === 0, 'no console errors' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
  out(fails ? `DONE with ${fails} FAIL` : 'DONE all PASS');
  app.exit(fails ? 1 : 0);
});
