// Screenshots of every Koi surface: popover, Hotkeys window and the tour/intro (light + dark), update card states.
//   KOI_SHOTS=/tmp/lumen-shots/42-koi-after xvfb-run -a -s "-screen 0 1440x900x24" npx electron test/shots.js --no-sandbox
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'), path = require('path');
const { ud } = require('./fake-mac');
const P = process.env.KOI_SHOTS || '/tmp/lumen-shots/42-koi-x', R = path.join(__dirname, '..', 'renderer'), PRE = path.join(__dirname, '..', 'preload.js');
const LOG = '/tmp/koi-shots.log'; fs.writeFileSync(LOG, '');
const log = (...a) => { const s = a.join(' '); console.log(s); fs.appendFileSync(LOG, s + '\n'); };
const wins = new Set(); app.on('browser-window-created', (_e, w) => wins.add(w));
const errs = []; app.on('web-contents-created', (_e, wc) => wc.on('console-message', (...a) => { const e = a[0] && a[0].level !== undefined ? a[0] : { level: a[1], message: a[2], sourceId: a[4], lineNumber: a[3] }; if (e.level === 'error' || e.level === 3) errs.push(`${e.message} @${e.sourceId}:${e.lineNumber}`); }));
require('../main.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const WALL = `background:linear-gradient(160deg,#2b2925,#1a1916)!important`;
const WALL_L = `background:linear-gradient(160deg,#d9d3c7,#c9c2b4)!important`;
async function cap(w, name, wall = WALL) {
  await w.webContents.insertCSS(`html{${wall}}`); await sleep(150);
  const img = await w.webContents.capturePage(); fs.writeFileSync(`${P}-${name}.png`, img.toPNG()); log('SHOT', `${P}-${name}.png`, img.getSize().width + 'x' + img.getSize().height);
}
const find = re => [...wins].find(w => !w.isDestroyed() && re.test(w.webContents.getURL()));
app.whenReady().then(async () => {
  await sleep(2500);
  const api = global.__koiTest;          // present in Koi 2.0 (KOI_TEST=1); the 1.0 build is driven through its demo modes
  // ---- popover ----
  for (const theme of ['light', 'dark']) {
    let w;
    if (api && api.popover) { w = await api.popover({ theme }); }
    else { w = new BrowserWindow({ width: 344, height: 640, show: true, frame: false, webPreferences: { contextIsolation: true } }); await w.loadFile(path.join(R, 'popover.html')); await w.webContents.executeJavaScript(`document.body.classList.toggle('dk',${theme === 'dark'})`); }
    await sleep(1600); await cap(w, 'popover-' + theme, theme === 'dark' ? WALL : WALL_L); if (!(api && api.popover)) w.destroy(); else api.hidePopover();
    await sleep(400);
  }
  // ---- update card states ----
  // 2.3.1: the card shows an update from just below this build to this build (2.3.0 showed "Koi 2.0.0" next to a newer
  // number, which read like a downgrade). The current version comes from package.json, the one below it is computed.
  const PV = require('../package.json').version, NEW = 'v' + PV;
  const OLD = (() => { const [a, b, c] = PV.split('.').map(Number); return c > 0 ? `${a}.${b}.${c - 1}` : b > 0 ? `${a}.${b - 1}.0` : `${Math.max(0, a - 1)}.0.0`; })();
  const states = [['available', { status: 'available', latest: NEW, current: OLD, size: 98e6, lastCheck: Date.now() }], ['downloading', { status: 'downloading', latest: NEW, current: OLD, size: 98e6, bytes: 41e6, progress: 42, speed: 6.2e6, eta: 9, lastCheck: Date.now() }], ['ready', { status: 'ready', latest: NEW, current: OLD, lastCheck: Date.now() }], ['installing', { status: 'installing', latest: NEW, current: OLD }], ['error', { status: 'error', latest: NEW, current: OLD, error: 'GitHub did not answer' }], ['uptodate', { status: 'uptodate', latest: NEW, current: PV }]];
  // 2.3.2: a Developer ID signed, notarized copy wears the seal on the card
  const SG = { name: 'Nauman Munir', team: 'F44TV4P765', ours: true, notarized: true };
  for (const [n, s] of states) {
    let w; s.signed = SG;
    if (api && api.updateCard) w = await api.updateCard(s);
    else { if (n !== 'downloading') continue; w = new BrowserWindow({ width: 540, height: 200, show: true, frame: false, webPreferences: { contextIsolation: true } }); await w.loadFile(path.join(R, 'update.html')); }
    await sleep(1500); await cap(w, 'update-' + n);
    if (!(api && api.updateCard)) w.destroy();
  }
  if (api && api.closeCard) api.closeCard();
  if (api && api.about) { const w = api.about(); await sleep(1500); await cap(w, 'about', ''); w.close(); }
  // ---- Hotkeys window and tour, dark then light (2.3.1: light captures too) ----
  const setTheme = async t => { if (api && api.popover) { await api.popover({ theme: t }); await sleep(300); api.hidePopover(); await sleep(400); } };
  for (const theme of ['dark', 'light']) {
    const sfx = theme === 'dark' ? '' : '-light';
    await setTheme(theme);
    ipcMain.emit('pop:action', { sender: null }, 'hotkeys'); await sleep(2200);
    { const w = find(/settings\.html/); if (w) { await cap(w, 'settings' + sfx, ''); w.close(); await sleep(500); } }
    ipcMain.emit('pop:action', { sender: null }, 'tour');
    const t0 = Date.now(); const marks = (theme === 'dark' ? (process.env.KOI_TOUR || '2200,5800,11000,18500,26000,37000') : (process.env.KOI_TOUR_L || '11000,26000,37000')).split(',').map(Number);
    for (const ms of marks) { await sleep(Math.max(0, t0 + ms - Date.now())); const w = find(/mode=tour/); if (w && theme === 'light') { await w.webContents.executeJavaScript(`(()=>{const b=document.querySelector('#th [data-v="l"]');if(b&&!b.classList.contains('on'))b.click();return 1})()`).catch(() => {}); await sleep(700); } if (w) await cap(w, 'tour' + sfx + '-' + String(ms).padStart(5, '0'), ''); }
    { const w = find(/mode=tour/); if (w) { w.close(); await sleep(800); } }
  }
  await setTheme('dark');
  log('CONSOLE ERRORS', errs.length, errs.slice(0, 8).join(' | '));
  app.exit(0);
});
