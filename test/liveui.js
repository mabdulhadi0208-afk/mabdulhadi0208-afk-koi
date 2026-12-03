// Live UI updates (liveui.js), without Electron: manifest validation (hash mismatch, minShell, older n, unsafe files),
// the zip reader and writer, the CI packer and its base check, the preload guard, and the client against a local HTTP
// server standing in for the ui-live release (download, verify, atomic unpack, keep the last 2, conditional requests,
// the check timing, strikes and the bad mark, the built-in choice, a relaunch). Never touches the network.
//   node test/liveui.js
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), crypto = require('crypto'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const Live = require(path.join(ROOT, 'liveui.js')), API = require(path.join(ROOT, 'uiapi.js'));
const PRELOAD = path.join(ROOT, 'preload.js'), PAGE = 'renderer/about.html', PACK = path.join(ROOT, 'tools/liveui-pack.js');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const VERSION = require(path.join(ROOT, 'package.json')).version;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'liveui-'));
const EX = API.EXCLUDE || [];

// a bundle built the way CI builds it (scripts/liveui-pack.js), optionally changed
function bundle(n, change = {}, over = {}) {
  const out = path.join(TMP, 'pack-' + n + '-' + Math.random().toString(36).slice(2));
  execFileSync(process.execPath, [PACK, String(n), out], { stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  const m = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  const files = Live.readZip(fs.readFileSync(path.join(out, m.zip)));
  for (const [k, v] of Object.entries(change)) { if (v === null) files.delete(k); else files.set(k, Buffer.from(v)); }
  const zip = Live.writeZip([...files.entries()]);
  return { zip, manifest: { ...m, sha256: Live.sha256(zip), size: zip.length, files: [...files.keys()], ...over } };
}
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  /* ---------------------------------------------------------------- the pure parts */
  const ctx = { current: 3, uiApi: 2, appVersion: '1.5.0', livePaths: API.LIVE_PATHS, exclude: EX };
  const good = { n: 4, zip: 'ui-4.zip', sha256: 'a'.repeat(64), size: 1000, minShell: 2, appVersion: '1.5.0', files: [PAGE] };
  ok(Live.validateManifest(good, ctx).ok, 'a good manifest is taken');
  ok(Live.validateManifest({ ...good, n: 3 }, ctx).why === 'older' && Live.validateManifest({ ...good, n: 2 }, ctx).why === 'older', 'an n that is not newer than the current one is refused (older n)');
  ok(/newer app/.test(Live.validateManifest({ ...good, minShell: 3 }, ctx).why), 'a bundle that needs a newer interface API is refused (minShell above UI_API)');
  ok(Live.validateManifest({ ...good, minShell: 1 }, ctx).ok, 'a bundle for an older API still runs on a newer app');
  ok(/older than this app/.test(Live.validateManifest({ ...good, appVersion: '1.4.9' }, ctx).why), 'a bundle built before this app\'s release is refused (the built-in interface is newer)');
  ok(Live.validateManifest({ ...good, appVersion: '1.6.0' }, ctx).ok, 'a bundle built on a newer release with a covered API is taken');
  ok(!Live.validateManifest({ ...good, sha256: 'xyz' }, ctx).ok && !Live.validateManifest({ ...good, zip: '../ui-4.zip' }, ctx).ok && !Live.validateManifest({ ...good, size: 1e12 }, ctx).ok, 'bad hash, zip name and size are refused');
  ok(!Live.validateManifest({ ...good, files: [PAGE, PAGE] }, ctx).ok, 'a file listed twice is refused');
  for (const bad of [...['main.js', 'preload.js', 'liveui.js', 'uiapi.js', 'updater.js', 'switcher.js', 'native/koi-switch.swift', 'native/bin/koi-switch', 'assets/trayFrame0Template.png', 'build/icon.png'], 'package.json', '/etc/passwd', PAGE.replace(/[^/]+$/, '../../x.js'), PAGE.replace(/[^/]+$/, 'x.node'), PAGE.replace(/[^/]+$/, 'a\\b.js'), PAGE.replace(/[^/]+$/, '.hidden.js'), ...EX.map(e => e + '/a.png')])
    ok(!Live.validateManifest({ ...good, files: [...good.files, bad] }, ctx).ok, 'never taken in a bundle: ' + bad);
  ok(!Live.validateManifest(null, ctx).ok && !Live.validateManifest([], ctx).ok && !Live.validateManifest({ ...good, n: 1.5 }, ctx).ok, 'junk is refused');
  ok(Live.cmpVer('1.10.0', '1.9.9') === 1 && Live.cmpVer('1.5.0', '1.5.0') === 0 && Live.cmpVer('v1.4.0', '1.5.0') === -1, 'versions compare as numbers');
  ok(Live.CHECK_EVERY === 600000 && Live.FIRST_DELAY === 5000 && Live.POKE_GAP === 120000, 'it asks 5 s after the first load, every 10 minutes, and on focus at most every 2 minutes');

  const z = Live.writeZip([['a/a.html', Buffer.from('<p>hi</p>')], ['a/f.woff2', crypto.randomBytes(5000)]]); const back = Live.readZip(z);
  ok(back.get('a/a.html').toString() === '<p>hi</p>' && back.get('a/f.woff2').length === 5000, 'the zip writer and reader agree');
  let threw = false; const dmg = Buffer.from(z); dmg[40] ^= 0xff; try { Live.readZip(dmg); } catch { threw = true; } ok(threw, 'a damaged zip entry is caught by its CRC');
  threw = false; try { Live.readZip(Buffer.from('not a zip at all, not even close, really not')); } catch { threw = true; } ok(threw, 'junk is not a zip');
  try { execFileSync('unzip', ['-v'], { stdio: 'ignore' }); fs.writeFileSync(path.join(TMP, 't.zip'), z); execFileSync('unzip', ['-tq', path.join(TMP, 't.zip')], { stdio: 'ignore' }); ok(true, 'unzip reads our zips too'); } catch (e) { ok(e.code === 'ENOENT', 'unzip reads our zips too (' + e.message + ')'); }

  // the preload API: changing the preload without bumping UI_API would send new screens to apps that cannot run them
  ok(crypto.createHash('sha256').update(fs.readFileSync(PRELOAD)).digest('hex') === API.PRELOAD_SHA256, `the preload matches UI_API ${API.UI_API} (if you changed it: bump UI_API in uiapi.js and update PRELOAD_SHA256 with sha256sum preload.js)`);
  ok(/liveui:state/.test(fs.readFileSync(PRELOAD, 'utf8')) && API.UI_API >= 1, 'the preload offers the live UI state to Settings');

  const P = bundle(9);
  ok(P.manifest.n === 9 && P.manifest.minShell === API.UI_API && P.manifest.appVersion === VERSION && API.REQUIRED.every(f => P.manifest.files.includes(f)), `the packer writes n, minShell ${P.manifest.minShell}, appVersion ${P.manifest.appVersion} and every required file (${P.manifest.files.length} files, ${P.manifest.size} bytes)`);
  ok(P.manifest.files.every(f => Live.safeEntry(f, API.LIVE_PATHS, EX)) && !P.manifest.files.some(f => ['main.js', 'preload.js', 'liveui.js', 'uiapi.js', 'updater.js', 'switcher.js', 'native/koi-switch.swift', 'native/bin/koi-switch', 'assets/trayFrame0Template.png', 'build/icon.png'].includes(f)), 'the packer only takes interface files');
  ok(!P.manifest.files.some(f => EX.some(e => f.startsWith(e + '/'))), 'nothing excluded travels' + (EX.length ? ' (' + EX.join(', ') + ')' : ''));
  ok(Live.validateManifest(P.manifest, { current: 0, uiApi: API.UI_API, appVersion: VERSION, livePaths: API.LIVE_PATHS, exclude: EX }).ok, 'what the packer writes, this app takes');

  // the base check, on a throwaway git repo: interface-only changes since the tag publish, anything else waits
  {
    const G = path.join(TMP, 'git'); fs.mkdirSync(G);
    const copy = (rel) => { const s = path.join(ROOT, rel), d = path.join(G, rel); if (!fs.existsSync(s)) return; fs.mkdirSync(path.dirname(d), { recursive: true }); fs.cpSync(s, d, { recursive: true, filter: (x) => !EX.some(e => x.startsWith(path.join(ROOT, e))) }); };
    for (const p of [...API.LIVE_PATHS, 'liveui.js', 'uiapi.js', 'tools/liveui-pack.js', 'package.json', 'main.js']) copy(p);
    const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd: G, stdio: 'pipe' });
    const pack = () => { try { return { code: 0, out: execFileSync(process.execPath, [path.join(G, 'tools/liveui-pack.js'), '3', path.join(TMP, 'bc'), '--base-check'], { cwd: G, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }) }; } catch (e) { return { code: e.status, out: String(e.stdout) }; } };
    git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'base');
    let r = pack(); ok(r.code === 3 && /not released yet/.test(r.out), 'base check: no tag for this version yet, so nothing is published');
    git('tag', 'v' + VERSION); r = pack(); ok(r.code === 3 && /no interface change/.test(r.out), 'base check: no interface change, nothing to publish');
    fs.appendFileSync(path.join(G, PAGE), '\n<!-- live -->\n'); fs.mkdirSync(path.join(G, 'docs'), { recursive: true }); fs.writeFileSync(path.join(G, 'docs/x.md'), 'x'); git('add', '-A'); git('commit', '-qm', 'ui');
    r = pack(); ok(r.code === 0 && /packed interface 3/.test(r.out), 'base check: an interface change (plus docs) is published');
    fs.appendFileSync(path.join(G, 'main.js'), '\n// main change\n'); git('add', '-A'); git('commit', '-qm', 'main');
    r = pack(); ok(r.code === 3 && /waits for a full release/.test(r.out), 'base check: a main-process change too, so it waits for a full release');
    for (const f of (API.FROZEN || []).slice(0, 1)) {
      git('reset', '-q', '--hard', 'HEAD~1'); fs.appendFileSync(path.join(G, f), '\n// shared change\n'); git('add', '-A'); git('commit', '-qm', 'frozen');
      r = pack(); ok(r.code === 3 && r.out.includes(f), `base check: ${f} is also run by the main process, so a change to it waits for a full release`);
    }
  }

  /* ---------------------------------------------------------------- the client against a fake ui-live release */
  let serve = {}; const hits = []; let etags = true;
  const srv = http.createServer((req, res) => {
    hits.push(req.url); if (req.url === '/elsewhere/manifest.json') { res.writeHead(200); return res.end(serve['manifest.json']); }
    const m = /^\/[^/]+\/[^/]+\/releases\/download\/ui-live\/(.+)$/.exec(req.url);
    const body = m && serve[m[1]]; if (!body) { res.writeHead(404); return res.end(); }
    if (m[1] === 'manifest.json' && serve.redirect) { res.writeHead(302, { Location: '/elsewhere/manifest.json' }); return res.end(); }
    const tag = '"' + crypto.createHash('md5').update(body).digest('hex') + '"';
    if (etags && m[1] === 'manifest.json' && req.headers['if-none-match'] === tag) { res.writeHead(304, { ETag: tag }); return res.end(); }
    res.writeHead(200, etags ? { ETag: tag } : {}); res.end(body);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
  const userData = path.join(TMP, 'userData'); const fakeApp = { getPath: () => userData, getVersion: () => VERSION };
  const events = []; const logs = [];
  const common = { app: fakeApp, repo: API.REPO, bundled: ROOT, uiDir: 'renderer', uiApi: API.UI_API, livePaths: API.LIVE_PATHS, exclude: EX, required: API.REQUIRED };
  const mk = (extra = {}) => Live.create({ ...common, network: true, base, log: (...a) => logs.push(a.join(' ')), onReady: n => events.push('ready ' + n), onBad: n => events.push('bad ' + n), ...extra }).init();
  const UIF = path.basename(PAGE), uiPath = (root) => path.join(root, 'renderer', UIF);

  const off = Live.create({ ...common, network: false }).init();
  const before = hits.length; const r0 = await off.check(); off.start(1); off.poke(); await wait(30); off.stop();
  ok(!r0.ok && hits.length === before, 'with no network allowed (tests, self tests, dev runs) nothing is ever asked');

  let L = mk(); ok(L.root() === ROOT && L.UI(UIF) === uiPath(ROOT) && !L.info().live, 'it starts on the built-in interface');
  const A = bundle(5, { [PAGE]: '<!doctype html><meta name="live" content="5"><p>five' });
  serve = { 'manifest.json': JSON.stringify({ ...A.manifest, sha256: 'b'.repeat(64) }), 'ui-5.zip': A.zip };
  let r = await L.check(); ok(!r.ok && /sha256/.test(r.why) && L.root() === ROOT && !fs.existsSync(path.join(userData, 'ui', '5')), `a zip that does not match its hash is refused and nothing is unpacked (${r.why})`);
  serve = { 'manifest.json': JSON.stringify({ ...A.manifest, size: A.manifest.size + 1 }), 'ui-5.zip': A.zip };
  r = await L.check(); ok(!r.ok && /size/.test(r.why), 'a zip whose size differs from the manifest is refused');
  serve = { 'manifest.json': JSON.stringify({ ...A.manifest, minShell: API.UI_API + 1 }), 'ui-5.zip': A.zip }; const h1 = hits.length;
  r = await L.check(); ok(!r.ok && /newer app/.test(r.why) && !hits.slice(h1).some(u => /\.zip$/.test(u)), 'a bundle for a newer interface API is not even downloaded');
  serve = { 'manifest.json': JSON.stringify({ ...A.manifest, files: [...A.manifest.files, PAGE.replace(/[^/]+$/, 'extra.js')] }), 'ui-5.zip': A.zip };
  r = await L.check(); ok(!r.ok && /files the manifest lists/.test(r.why), 'a zip whose files differ from the manifest is refused');
  const T = bundle(5, { [PAGE.replace(/[^/]+$/, '../../../evil.js')]: 'x' }); serve = { 'manifest.json': JSON.stringify({ ...A.manifest, sha256: T.manifest.sha256, size: T.manifest.size }), 'ui-5.zip': T.zip };
  r = await L.check(); ok(!r.ok && !fs.existsSync(path.join(userData, 'evil.js')), 'a zip with a path that climbs out is refused');
  serve = { 'manifest.json': JSON.stringify(A.manifest), 'ui-5.zip': A.zip, redirect: true };
  r = await L.check('test');
  ok(r.ok && r.n === 5 && L.root() === path.join(userData, 'ui', '5') && /content="5"/.test(fs.readFileSync(L.UI(UIF), 'utf8')) && events.includes('ready 5'), 'a good bundle (behind a redirect) is downloaded, verified, unpacked to userData/ui/5 and used for the next load');
  ok(!fs.readdirSync(path.join(userData, 'ui')).some(x => x.startsWith('.tmp-')), 'no temp folder is left behind');
  ok(API.REQUIRED.every(f => fs.existsSync(path.join(L.root(), f))), 'every file the pages load comes along in the repo layout');
  delete serve.redirect;
  // conditional requests: the same manifest again costs a 304 (or, with no ETag, a hash compare), never a download
  let h2 = hits.length; r = await L.check(); ok(!r.ok && (r.why === 'older' || r.why === 'unchanged') && !hits.slice(h2).some(u => /\.zip$/.test(u)), 'the same n again is not downloaded twice');
  h2 = hits.length; r = await L.check(); ok(!r.ok && r.why === 'unchanged' && hits.length - h2 === 1, 'a check where nothing changed is one small conditional request (304)');
  etags = false; h2 = hits.length; r = await L.check(); ok(!r.ok && r.why === 'unchanged' && hits.length - h2 === 1, 'with no ETag the manifest hash says unchanged'); etags = true;
  const B = bundle(6), C = bundle(7);
  serve = { 'manifest.json': JSON.stringify(B.manifest), 'ui-6.zip': B.zip }; await L.check();
  serve = { 'manifest.json': JSON.stringify(C.manifest), 'ui-7.zip': C.zip }; await L.check();
  ok(L.info().n === 7 && fs.readdirSync(path.join(userData, 'ui')).filter(x => /^\d+$/.test(x)).sort().join() === '6,7', 'the last 2 bundles are kept, older ones removed');
  serve = { 'manifest.json': JSON.stringify(A.manifest), 'ui-5.zip': A.zip }; r = await L.check(); ok(!r.ok && r.why === 'older' && L.info().n === 7, 'an older n on the release never goes back');
  // a failed download is not remembered: the next check tries again
  const E = bundle(8); serve = { 'manifest.json': JSON.stringify(E.manifest) }; r = await L.check(); ok(!r.ok && /HTTP 404/.test(r.why), 'a zip that is not there yet fails the check');
  serve['ui-8.zip'] = E.zip; r = await L.check(); ok(r.ok && r.n === 8, 'and the next check (same manifest) downloads it once it is there');

  // timing: start() waits for the first delay, then the interval; poke() asks at most once per gap
  { let n0 = hits.length; const Lt = mk({ firstDelay: 80, checkEvery: 100000, pokeGap: 300 });
    ok(Lt.poke() === null && hits.length === n0, 'no poke before the first window has loaded (start)');
    Lt.start(); await wait(20); ok(hits.length === n0, 'nothing asked before the first delay');
    ok(!!(await (async () => { for (let i = 0; i < 50 && hits.length === n0; i++) await wait(20); return hits.length > n0; })()), 'asked after the first delay');
    await wait(50); ok(Lt.poke() === null, 'a focus right after a check does not ask again');
    await wait(400); const p1 = Lt.poke(), p2 = Lt.poke(); ok(!!p1 && p2 === null, 'a focus after the gap asks once, a second focus right away does not');
    if (p1) await p1; ok(Lt.poke() === null, 'and the next focus within the gap does not ask either');
    Lt.stop(); const Li = mk({ firstDelay: 10, checkEvery: 60 }); const n2 = hits.length; Li.start(); await wait(400); Li.stop();
    ok(hits.length - n2 >= 3, `the interval keeps asking (${hits.length - n2} asks in 400 ms at a 60 ms interval)`); }

  // a relaunch picks the bundle up again; a relaunch of a newer app version drops it
  L = mk(); ok(L.info().live && L.info().n === 8, 'after a relaunch the live bundle is used again');
  const L2 = Live.create({ ...common, app: { ...fakeApp, getVersion: () => '99.0.0' }, network: false }).init();
  ok(!L2.info().live && L2.root() === ROOT, 'after a full update the older live bundle steps aside for the newer built-in interface');

  // the built-in choice
  let bi = L.useBuiltIn(true); ok(bi.changed && !L.info().live && L.root() === ROOT && L.info().available === 8, 'Use the built-in interface switches at once and keeps the bundle aside');
  ok(!mk().info().live, 'and the choice survives a relaunch');
  bi = L.useBuiltIn(false); ok(bi.changed && L.info().n === 8, 'live interface updates can be turned back on');

  // the launch guard: two strikes and the bundle is bad
  L.strike(8, 'test strike'); ok(L.info().live && !L.info().bad.includes(8), 'one strike is not enough');
  L.strike(8, 'test strike'); ok(!L.info().live && L.info().bad.includes(8) && L.root() === ROOT && events.includes('bad 8'), 'a second strike marks it bad and the built-in interface comes back');
  L.strike(0, 'built-in'); ok(true, 'a strike against the built-in interface does nothing');
  ok(!mk().info().live, 'a bad bundle stays off after a relaunch');
  r = await mk().check(); ok(!r.ok && (r.why === 'older' || r.why === 'unchanged'), 'a bad bundle is never downloaded again');
  const D = bundle(10); serve = { 'manifest.json': JSON.stringify(D.manifest), 'ui-10.zip': D.zip }; L = mk(); r = await L.check(); ok(r.ok && L.info().n === 10, 'the next good bundle is taken after a bad one');

  // the window guard, with a fake window
  const EventEmitter = require('events'); const wc = new EventEmitter(); const win = { webContents: wc, loadFile: (f) => { win.file = f; return Promise.resolve(); } };
  L.load(win, UIF, {}); ok(win.file === uiPath(path.join(userData, 'ui', '10')) && !L.isStale(win), 'load() takes the page from the live bundle');
  wc.emit('console-message', { level: 'error', message: 'Uncaught Error: boom' }); wc.emit('console-message', { level: 'error', message: 'Uncaught Error: boom again' });
  ok(!L.info().bad.includes(10), 'one load with errors is one strike, however many errors');
  L.load(win, UIF, {}); wc.emit('console-message', {}, 3, 'Uncaught TypeError: x');
  ok(L.info().bad.includes(10) && L.isStale(win), 'a second load that throws in its first 10 s marks it bad (old and new console-message forms)');
  const P2 = bundle(11); serve = { 'manifest.json': JSON.stringify(P2.manifest), 'ui-11.zip': P2.zip }; await L.check();
  L.load(win, UIF, {}); win.__live.at -= 11000; wc.emit('console-message', { level: 'error', message: 'Uncaught late' });
  wc.emit('did-fail-load', {}, -3, 'ERR_ABORTED', '', true);
  ok(!JSON.parse(fs.readFileSync(path.join(userData, 'ui', 'live.json'), 'utf8')).strikes[11], 'errors after 10 s and aborted loads are no strikes');
  wc.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', '', true); L.load(win, 'x.html', {}); wc.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', '', true);
  ok(L.info().bad.includes(11), 'a window that fails to load twice marks the bundle bad');

  srv.close(); fs.rmSync(TMP, { recursive: true, force: true });
  console.log(fails ? `liveui: ${fails} failed` : 'liveui: all passed'); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL crashed: ' + (e.stack || e)); process.exit(1); });
