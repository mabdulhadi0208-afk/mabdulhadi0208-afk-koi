// Live UI updates, end to end (Linux/xvfb or macOS): the real main.js on the fake Mac against a local HTTP server that
// stands in for the ui-live release. A bad hash changes nothing; a good interface is verified and the hidden windows
// (panel, switcher) move onto it at once, while the open fan waits until it is closed; the fan still blooms with every
// app on it, sounds included; About says "Interface n (live)" and switches to the built-in interface and back; the
// update card opens on it; Hotkeys waits while a hotkey is recorded or the person types, then reloads quietly once idle,
// back on the same pane; a broken bundle is marked bad and every window comes back on the built-in interface.
// Never touches the network.
//   xvfb-run -a npx electron test/liveui-e2e.js --no-sandbox     (PASS/FAIL lines, also /tmp/koi-liveui.log)
const { app, ipcMain } = require('electron');
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), { execFileSync } = require('child_process');
const { ud } = require('./fake-mac');
const LOG = '/tmp/koi-liveui.log'; fs.writeFileSync(LOG, '');
let fails = 0; const out = s => { console.log(s); fs.appendFileSync(LOG, s + '\n'); };
const ok = (c, m) => { out((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(100); } return null; };
const ROOT = path.join(__dirname, '..'), Live = require('../liveui.js');
process.on('uncaughtException', e => { ok(false, 'uncaught: ' + e.message); });

const PK = fs.mkdtempSync(path.join(os.tmpdir(), 'koi-live-pack-'));
function bundle(n, change) {
  const o = path.join(PK, String(n)); execFileSync(process.execPath, [path.join(ROOT, 'tools/liveui-pack.js'), String(n), o], { stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  const m = JSON.parse(fs.readFileSync(path.join(o, 'manifest.json'), 'utf8')); const files = Live.readZip(fs.readFileSync(path.join(o, m.zip)));
  for (const [k, fn] of Object.entries(change)) files.set(k, Buffer.from(fn(files.get(k).toString('utf8'))));
  const zip = Live.writeZip([...files.entries()]); return { zip, manifest: { ...m, sha256: Live.sha256(zip), size: zip.length } };
}
const mark = (n) => (s) => s.replace('<head>', `<head><meta name="live-test" content="${n}">`);
let serve = {};
const srv = http.createServer((req, res) => { const m = /\/releases\/download\/ui-live\/(.+)$/.exec(req.url); const b = m && serve[m[1]]; if (!b) { res.writeHead(404); return res.end(); } res.writeHead(200); res.end(b); });
srv.listen(0, '127.0.0.1');
setTimeout(() => { out('FAIL timed out'); app.exit(1); }, 170000);
srv.once('listening', () => {
  process.env.KOI_LIVEUI_BASE = 'http://127.0.0.1:' + srv.address().port;
  process.env.KOI_LIVEUI_IDLE_MS = '1500'; process.env.KOI_LIVEUI_POLL_MS = '250';
  require('../main.js');
  app.whenReady().then(async () => {
    try {
      await sleep(400);
      const T = global.__koiTest, Lv = T.live, W = T.wins;
      const url = w => (w && !w.isDestroyed() ? w.webContents.getURL() : '');
      const js = (w, c) => w.webContents.executeJavaScript(c);
      ok(!!Lv && !Lv.info().live && Lv.info().network, 'Koi starts on the built-in interface, with only the fake release to ask');
      ok(!!(await until(() => url(W().overlay).includes(encodeURI(path.join(ROOT, 'renderer/app.html').replace(/\\/g, '/'))))), 'the fan loads from the built-in renderer folder');
      await sleep(6500);   // the icon cache warms up
      const pop0 = await T.popover({}); T.hidePopover(); await sleep(400);
      ok(!!pop0 && url(pop0).includes('/renderer/popover.html'), 'the menu-bar panel is made');

      const A = bundle(5, { 'renderer/app.html': mark(5), 'renderer/popover.html': mark(5), 'renderer/about.html': mark(5), 'renderer/switcher.html': mark(5), 'renderer/settings.html': mark(5), 'renderer/update.html': mark(5) });
      serve = { 'manifest.json': JSON.stringify({ ...A.manifest, sha256: '0'.repeat(64) }), 'ui-5.zip': A.zip };
      let r = await Lv.check('test'); ok(!r.ok && !Lv.info().live && !Lv.isStale(W().overlay), `a bundle that fails its hash changes nothing (${r.why})`);

      // the fan is open: it keeps its interface until it closes
      T.show(); await sleep(300);
      serve = { 'manifest.json': JSON.stringify(A.manifest), 'ui-5.zip': A.zip };
      r = await Lv.check('test'); ok(r.ok && Lv.info().n === 5 && fs.existsSync(path.join(ud, 'ui', '5', 'renderer', 'app.html')), 'interface 5 is downloaded, verified and unpacked to userData/ui/5');
      ok(!!(await until(() => /\/ui\/5\/renderer\/popover\.html/.test(url(W().popWin)), 6000)), 'the hidden menu-bar panel reloads on it at once');
      if (W().swWin) ok(!!(await until(() => /\/ui\/5\/renderer\/switcher\.html/.test(url(W().swWin)), 6000)), 'the hidden window switcher reloads on it at once');
      await sleep(1500);
      ok(W().overlay.isVisible() && !/\/ui\/5\//.test(url(W().overlay)), 'the open fan is never reloaded under the person');
      T.hide(); await sleep(1200);
      ok(!/\/ui\/5\//.test(url(W().overlay)), 'nor in the first seconds after it closes (it may open again)');
      ok(!!(await until(() => /\/ui\/5\/renderer\/app\.html\?mode=overlay/.test(url(W().overlay)), 8000)), 'once it has been closed a few seconds, the fan reloads on interface 5');
      const ov = W().overlay;
      ok(!!(await until(() => js(ov, `!!document.querySelector('meta[name="live-test"][content="5"]')`))), 'the new fan page runs');
      await sleep(600); T.show(); await sleep(700);
      const wedges = await js(ov, `[...document.querySelectorAll('.w')].filter(e=>getComputedStyle(e).visibility==='visible').length`);
      ok(ov.isVisible() && wedges >= 8, `and blooms with its apps (${wedges} wedges): settings and the app list came again`);
      T.hide(); await sleep(400);
      ipcMain.emit('pop:set', {}, 'sound', true); await sleep(1500);
      const nb = await js(ov, 'window.KOI_SND()'); ok(nb === 6, `the fan's sounds resolve from the bundle (../assets/sounds: ${nb}/6 decoded)`);
      ipcMain.emit('pop:set', {}, 'sound', false);
      ok(fs.existsSync(path.join(ud, 'ui', '5', 'assets', 'sounds', 'open.wav')), 'the sounds travel with the interface');
      ok(!/__KOI_VERSION__/.test(fs.readFileSync(path.join(ud, 'ui', '5', 'renderer', 'app.html'), 'utf8')), 'the film in the bundle carries the version, as in a release build');

      // About says so, and switches
      const ab = T.about();
      ok(!!(await until(() => /\/ui\/5\/renderer\/about\.html/.test(url(ab)) && js(ab, `document.getElementById('livelab').textContent === 'Interface 5 (live)' && !document.getElementById('livebtn').hidden`))), 'About opens on interface 5 and says "Interface 5 (live)", with Use the built-in interface');
      ok(!!(await until(() => js(ab, `/asks GitHub every few minutes for new screens; it sends nothing about you/.test(document.getElementById('liverow').textContent)`))), 'with the privacy line');
      { const fit = await js(ab, `(() => { let b = 0; for (const e of document.body.querySelectorAll('*')) { const r = e.getBoundingClientRect(); if (r.height && getComputedStyle(e).visibility !== 'hidden') b = Math.max(b, r.bottom); } return [Math.round(b), innerHeight]; })()`);
        ok(fit[0] <= fit[1], `About still fits its window with the interface row (${fit[0]} of ${fit[1]} px)`); }
      // LIVEUI_SHOTS=<dir>: pictures of the About row, light and dark (for review)
      if (process.env.LIVEUI_SHOTS) {
        ab.show(); await sleep(700);
        for (const t of ['light', 'dark']) { await js(ab, `document.documentElement.classList.toggle('dark', ${t === 'dark'}); 1`); await sleep(500); fs.writeFileSync(path.join(process.env.LIVEUI_SHOTS, `koi-live-${t}.png`), (await ab.webContents.capturePage()).toPNG()); }
      }
      await js(ab, `document.getElementById('livebtn').click()`);
      ok(!!(await until(() => !/\/ui\/5\//.test(url(ab)) && /renderer\/about\.html/.test(url(ab)) && js(ab, `document.getElementById('livelab').textContent === 'Built-in interface (chosen)' && document.getElementById('livebtn').textContent === 'Use live interface updates'`))), 'Use the built-in interface reloads About from the app, which offers live updates again');
      ok(!!(await until(() => !/\/ui\/5\//.test(url(W().overlay)) && !/\/ui\/5\//.test(url(W().popWin)))), 'the fan and the panel go back to the built-in interface too');
      await js(ab, `document.getElementById('livebtn').click()`);
      ok(!!(await until(() => Lv.info().live && /\/ui\/5\//.test(url(ab)))), 'and live interface updates come back on');
      ab.close();
      const card = T.updateCard({ status: 'available', latest: 'v9.9.9', current: '2.4.0' });
      ok(!!(await until(() => /\/ui\/5\/renderer\/update\.html/.test(url(card)))), 'the update card opens on the live interface');
      T.closeCard(); await sleep(400);

      // Hotkeys: waits while a hotkey is recorded or the person keeps working, then reloads once idle, same pane
      const sw = T.settings('keys');
      ok(!!(await until(() => /\/ui\/5\/renderer\/settings\.html/.test(url(sw)) && js(sw, `!!document.querySelector('#p-keys.on')`))), 'Hotkeys opens on interface 5, on the Shortcuts pane');
      await js(sw, `rec = { btn: document.body, done() {} }; 1`);
      const B = bundle(6, { 'renderer/settings.html': mark(6), 'renderer/popover.html': mark(6) });
      serve = { 'manifest.json': JSON.stringify(B.manifest), 'ui-6.zip': B.zip };
      r = await Lv.check('test'); ok(r.ok && Lv.info().n === 6, 'interface 6 arrives');
      await sleep(2500);
      ok(!/\/ui\/6\//.test(url(sw)), 'Hotkeys does not reload while a hotkey is being recorded, idle or not');
      await js(sw, `rec = null; 1`);
      for (let i = 0; i < 8; i++) { sw.webContents.sendInputEvent({ type: 'mouseMove', x: 200 + i * 4, y: 200 }); await sleep(300); }
      ok(!/\/ui\/6\//.test(url(sw)), 'nor while the person keeps using it');
      ok(!!(await until(() => /\/ui\/6\/renderer\/settings\.html/.test(url(sw)), 8000)), 'once idle, Hotkeys reloads quietly on interface 6');
      ok(!!(await until(() => js(sw, `!!document.querySelector('meta[name="live-test"][content="6"]') && !!document.querySelector('#p-keys.on')`))), 'back on the same pane (Shortcuts)');
      sw.close();

      // a broken bundle: every page throws on load. The hidden windows strike it twice; it is marked bad.
      const boom = s => s.replace('<head>', '<head><script>throw new Error("broken live bundle")</script>');
      const C = bundle(7, { 'renderer/app.html': boom, 'renderer/popover.html': boom, 'renderer/switcher.html': boom });
      serve = { 'manifest.json': JSON.stringify(C.manifest), 'ui-7.zip': C.zip };
      r = await Lv.check('test'); ok(r.ok && Lv.info().n === 7, 'a broken interface 7 downloads (its hash is fine)');
      ok(!!(await until(() => Lv.info().bad.includes(7), 15000)), 'its uncaught errors mark it bad');
      ok(!Lv.info().live && Lv.root() === ROOT, 'the built-in interface is back');
      ok(!!(await until(() => !/\/ui\/7\//.test(url(W().overlay)) && !/\/ui\/7\//.test(url(W().popWin)) && /renderer\/app\.html/.test(url(W().overlay)), 8000)), 'every window reloads on the built-in interface at once');
      await sleep(800); T.show(); await sleep(700);
      const w2 = await js(W().overlay, `[...document.querySelectorAll('.w')].filter(e=>getComputedStyle(e).visibility==='visible').length`);
      ok(W().overlay.isVisible() && w2 >= 8, `and the fan blooms again (${w2} wedges)`); T.hide();
      const st = JSON.parse(fs.readFileSync(path.join(ud, 'ui', 'live.json'), 'utf8'));
      ok(st.bad.includes(7) && st.active === 0, 'the bad mark is saved for the next launch');
      r = await Lv.check('again'); ok(!r.ok && (r.why === 'older' || r.why === 'unchanged'), 'the bad bundle is not taken again');
    } catch (e) { ok(false, 'crashed: ' + (e.stack || e)); }
    srv.close(); try { fs.rmSync(PK, { recursive: true, force: true }); } catch (e) {}
    out(fails ? `liveui-e2e: ${fails} failed` : 'liveui-e2e: all passed');
    app.exit(fails ? 1 : 0);
  });
});
