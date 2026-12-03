// Live UI updates: the screens (interface files only) can change without a full app release.
// CI (.github/workflows/live-ui.yml, scripts/liveui-pack.js) publishes ui-<n>.zip and manifest.json on the rolling
// prerelease `ui-live`. 5 s after the first window loads, then every 10 minutes while the app runs (an unref'd timer),
// and when the app is activated or focused (at most once per 2 minutes) this asks for manifest.json with If-None-Match,
// so a check where nothing changed costs one tiny request. A bundle with a higher n, a minShell this app's interface API
// (UI_API, uiapi.js) covers, and an appVersion not older than this app is downloaded, checked (size, sha256, the exact
// file list, every entry's CRC), unpacked to userData/ui/<n> (a temp folder, then an atomic rename; the last 2 kept) and
// used the next time a window loads (UI(file) / load(win, file)). The app decides when a visible window may reload
// (isStale(win) tells it the window runs an older interface). Only interface files are ever taken: html, css, js,
// fonts, images and sounds under the LIVE_PATHS; never the main process, the preload or native code.
// Safety: a live bundle whose window fails to load, crashes, or throws uncaught errors in its first 10 s twice is marked
// bad and the built-in interface comes back. Settings, About can switch to the built-in interface at any time.
// No network in tests or self tests unless a fake base URL is given.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');

const CHECK_EVERY = 10 * 60 * 1000, FIRST_DELAY = 5000, POKE_GAP = 2 * 60 * 1000, GUARD_MS = 10000, STRIKES = 2, KEEP = 2;
const MAX_ZIP = 40 * 1024 * 1024, MAX_MANIFEST = 256 * 1024, MAX_FILES = 2000;
const EXT = /\.(html|css|js|mjs|json|woff2?|ttf|otf|png|jpe?g|gif|webp|svg|ico|txt|wav|mp3|ogg|m4a)$/i;

/* ------------------------------------------------------------------ pure helpers (unit tested) */
const semver = v => String(v || '').replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
function cmpVer(a, b) { const A = semver(a), B = semver(b); for (let i = 0; i < 3; i++) { const d = (A[i] || 0) - (B[i] || 0); if (d) return d > 0 ? 1 : -1; } return 0; }
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const under = (name, p) => name === p || name.startsWith(p.replace(/\/$/, '') + '/');

// a file name inside a bundle: relative, forward slashes, no dot segments, under one of the live paths (and none of the
// excluded ones), an interface type
function safeEntry(name, livePaths, exclude = []) {
  if (typeof name !== 'string' || !name || name.length > 300 || /[\0\\:]/.test(name) || name.startsWith('/')) return false;
  const parts = name.split('/'); if (parts.some(p => !p || p === '.' || p === '..' || p.startsWith('.'))) return false;
  if (!EXT.test(name)) return false;
  if (exclude.some(p => under(name, p))) return false;
  return livePaths.some(p => under(name, p));
}

// Is this manifest one this app may take? { ok } or { ok: false, why, quiet }
function validateManifest(m, { current = 0, uiApi, appVersion, livePaths, exclude = [] }) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return { ok: false, why: 'not a manifest' };
  if (!Number.isInteger(m.n) || m.n < 1) return { ok: false, why: 'bad n' };
  if (m.n <= current) return { ok: false, why: 'older', quiet: true };
  if (!Number.isInteger(m.minShell) || m.minShell < 1) return { ok: false, why: 'bad minShell' };
  if (m.minShell > uiApi) return { ok: false, why: `needs a newer app (interface API ${m.minShell}, this app ${uiApi})`, quiet: true };
  if (typeof m.appVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(m.appVersion)) return { ok: false, why: 'bad appVersion' };
  if (cmpVer(m.appVersion, appVersion) < 0) return { ok: false, why: `built for ${m.appVersion}, older than this app (${appVersion})`, quiet: true };
  if (typeof m.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.sha256)) return { ok: false, why: 'bad sha256' };
  if (m.zip !== `ui-${m.n}.zip`) return { ok: false, why: 'bad zip name' };
  if (!Number.isInteger(m.size) || m.size < 22 || m.size > MAX_ZIP) return { ok: false, why: 'bad size' };
  if (!Array.isArray(m.files) || !m.files.length || m.files.length > MAX_FILES) return { ok: false, why: 'bad file list' };
  if (new Set(m.files).size !== m.files.length) return { ok: false, why: 'a file is listed twice' };
  for (const f of m.files) if (!safeEntry(f, livePaths, exclude)) return { ok: false, why: 'unsafe file ' + String(f).slice(0, 80) };
  return { ok: true };
}

/* ------------------------------------------------------------------ zip (stored and deflate; enough for our own bundles) */
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; }
// entries: [[name, Buffer]] -> one zip Buffer (fixed dates, so the same files give the same bytes)
function writeZip(entries) {
  const local = [], central = []; let off = 0;
  for (const [name, data] of entries) {
    const nb = Buffer.from(name, 'utf8'), comp = zlib.deflateRawSync(data, { level: 9 }), crc = crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt16LE(0, 10); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    local.push(h, nb, comp); central.push(c, nb); off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...local, cd, e]);
}
// one zip Buffer -> Map(name -> Buffer). Throws on anything it does not understand.
function readZip(buf) {
  let eo = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eo = i; break; }
  if (eo < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eo + 10), size = buf.readUInt32LE(eo + 12); let p = buf.readUInt32LE(eo + 16);
  if (count > MAX_FILES || p + size > eo) throw new Error('bad zip directory');
  const out = new Map(); let total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > eo || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip entry');
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + xl + cl;
    if (name.endsWith('/')) continue;   // a folder
    if (out.has(name)) throw new Error('a file is in the zip twice: ' + name);
    if (lo + 30 > eo || buf.readUInt32LE(lo) !== 0x04034b50) throw new Error('bad local header');
    const ds = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28), raw = buf.subarray(ds, ds + csize);
    if (raw.length !== csize) throw new Error('truncated zip');
    total += usize; if (total > MAX_ZIP * 4) throw new Error('zip too large');
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: Math.max(usize, 1) }) : null;
    if (!data) throw new Error('unknown zip method ' + method);
    if (data.length !== usize || crc32(data) !== crc) throw new Error('zip entry damaged: ' + name);
    out.set(name, data);
  }
  return out;
}

/* ------------------------------------------------------------------ HTTP GET (https, or http only for a test base), redirects, limits */
// resolves { status: 200 | 304, body, etag }. If-None-Match goes with every hop, so the file host can answer 304.
function get(url, { max, timeout = 20000, hops = 5, etag = '' } = {}) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch (e) { return reject(e); }
    const mod = require(u.protocol === 'http:' ? 'http' : 'https');
    const headers = { 'User-Agent': 'live-ui', Accept: '*/*' }; if (etag) headers['If-None-Match'] = etag;
    const req = mod.get(u, { headers, timeout }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops > 0) {
        res.resume(); const next = new URL(res.headers.location, u).toString();
        if (!/^https:/.test(next) && u.protocol === 'https:') return reject(new Error('redirect left https'));
        return resolve(get(next, { max, timeout, hops: hops - 1, etag }));
      }
      if (res.statusCode === 304 && etag) { res.resume(); return resolve({ status: 304, body: null, etag }); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const chunks = []; let n = 0;
      res.on('data', (c) => { n += c.length; if (n > max) { req.destroy(new Error('too large')); return; } chunks.push(c); });
      res.on('end', () => resolve({ status: 200, body: Buffer.concat(chunks), etag: String(res.headers.etag || '') })); res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timed out'))); req.on('error', reject);
  });
}

/* ------------------------------------------------------------------ the client */
// opts: { app, repo, bundled (the app folder that holds the repo layout), uiDir (where the pages live in that layout,
//         e.g. 'src/ui'), uiApi, livePaths, exclude, required (files a bundle must have), log, network (false in tests
//         and self tests unless faked), base (the GitHub web base; a test server in tests), dir (default userData/ui),
//         onReady(n), onBad(n), onStrike(n, count) (a window can load again to see if it was a one-off), checkEvery,
//         firstDelay, pokeGap }
function create(opts) {
  const log = (...a) => { try { (opts.log || (() => {}))('liveui:', ...a); } catch {} };
  const dir = opts.dir || path.join(opts.app.getPath('userData'), 'ui');
  const stateFile = path.join(dir, 'live.json');
  const uiDir = opts.uiDir || 'ui', exclude = opts.exclude || [];
  const appVersion = () => opts.appVersion || opts.app.getVersion();
  const every = opts.checkEvery || CHECK_EVERY, gap = opts.pokeGap === undefined ? POKE_GAP : opts.pokeGap;
  // `seen` is the conditional-request key: the manifest's ETag and its hash, only kept once that manifest was fully
  // dealt with (taken, or refused for what it says), and only for this app version and API.
  let st = { active: 0, builtIn: false, bad: [], strikes: {}, checkedAt: 0, last: '', seen: null };
  let root = opts.bundled, manifest = null, checking = null, timer = null, first = null, lastAsk = 0, asks = 0;

  function save() { try { fs.mkdirSync(dir, { recursive: true }); const t = stateFile + '.tmp'; fs.writeFileSync(t, JSON.stringify(st)); fs.renameSync(t, stateFile); } catch (e) { log('save failed', e.message); } }
  const bundleDir = (n) => path.join(dir, String(n));
  const ctx = (current) => ({ current, uiApi: opts.uiApi, appVersion: appVersion(), livePaths: opts.livePaths, exclude });
  const seenFor = () => `${appVersion()}/${opts.uiApi}`;
  // a bundle on disk this app may run: complete, not bad, made for this app or a newer one, and its API covered
  function usable(n) {
    if (!n || st.bad.includes(n)) return null;
    try {
      const m = JSON.parse(fs.readFileSync(path.join(bundleDir(n), 'manifest.json'), 'utf8'));
      const v = validateManifest(m, ctx(0));
      if (!v.ok || m.n !== n) return null;
      for (const f of opts.required || []) if (!fs.existsSync(path.join(bundleDir(n), f))) return null;
      return m;
    } catch { return null; }
  }
  function pick() {
    const m = st.builtIn ? null : usable(st.active);
    manifest = m; root = m ? bundleDir(m.n) : opts.bundled;
    return root;
  }
  function onDisk() { try { return fs.readdirSync(dir).filter(x => /^\d+$/.test(x)).map(Number); } catch { return []; } }
  function prune() {
    try {
      const keep = new Set(onDisk().filter(n => !st.bad.includes(n)).sort((a, b) => b - a).slice(0, KEEP));
      if (st.active) keep.add(st.active);
      for (const x of fs.readdirSync(dir)) {
        if ((/^\d+$/.test(x) && !keep.has(Number(x))) || x.startsWith('.tmp-')) fs.rmSync(path.join(dir, x), { recursive: true, force: true });
      }
    } catch {}
  }
  function init() {
    try { st = { ...st, ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) }; } catch {}
    if (!Array.isArray(st.bad)) st.bad = []; if (!st.strikes || typeof st.strikes !== 'object') st.strikes = {};
    st.active = Number.isInteger(st.active) ? st.active : 0;
    if (!st.seen || st.seen.for !== seenFor()) st.seen = null;   // a new app version asks afresh
    pick(); prune();
    if (st.active && !manifest && !st.builtIn) { log('bundle', st.active, 'is not usable with this app, the built-in interface runs'); }
    log(manifest ? `interface ${manifest.n} (live)` : st.builtIn ? 'built-in interface (chosen in Settings)' : 'built-in interface');
    return api;
  }

  async function check(why) {
    if (!opts.network) return { ok: false, why: 'offline in tests' };
    if (checking) return checking;
    lastAsk = Date.now(); asks++;
    checking = (async () => {
      const base = (opts.base || 'https://github.com').replace(/\/$/, '');
      const at = `${base}/${opts.repo}/releases/download/ui-live/`;
      let mres = null;
      try {
        mres = await get(at + 'manifest.json', { max: MAX_MANIFEST, timeout: 15000, etag: st.seen && st.seen.etag });
        st.checkedAt = Date.now();
        if (mres.status === 304) { st.last = 'unchanged'; save(); return { ok: false, why: 'unchanged', quiet: true }; }
        const mhash = sha256(mres.body);
        if (st.seen && st.seen.hash === mhash) { st.last = 'unchanged'; if (mres.etag) st.seen.etag = mres.etag; save(); return { ok: false, why: 'unchanged', quiet: true }; }
        const m = JSON.parse(mres.body.toString('utf8'));
        const current = Math.max(st.active || 0, ...st.bad, ...onDisk());
        const v = validateManifest(m, ctx(current));
        const remember = () => { st.seen = { for: seenFor(), etag: mres.etag || '', hash: mhash }; };
        if (!v.ok) { st.last = v.why; remember(); save(); if (!v.quiet) log('manifest refused:', v.why); return { ok: false, why: v.why }; }
        const zres = await get(at + m.zip, { max: m.size, timeout: 120000 }), zip = zres.body;
        if (zip.length !== m.size) throw new Error(`size ${zip.length}, manifest says ${m.size}`);
        if (sha256(zip) !== m.sha256) throw new Error('sha256 does not match the manifest');
        const files = readZip(zip), names = [...files.keys()].sort(), want = [...m.files].sort();
        if (names.join('\n') !== want.join('\n')) throw new Error('the zip does not hold the files the manifest lists');
        for (const f of opts.required || []) if (!files.has(f)) throw new Error('the bundle has no ' + f);
        // unpack to a temp folder, then one rename: a half-written bundle is never used
        fs.mkdirSync(dir, { recursive: true });
        const tmp = path.join(dir, `.tmp-${m.n}-${process.pid}-${Date.now()}`);
        for (const [name, data] of files) { const f = path.join(tmp, ...name.split('/')); if (!f.startsWith(tmp + path.sep)) throw new Error('path escapes'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); }
        fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(m));
        fs.rmSync(bundleDir(m.n), { recursive: true, force: true }); fs.renameSync(tmp, bundleDir(m.n));
        st.active = m.n; st.last = 'ok'; delete st.strikes[m.n]; remember(); save(); prune();
        const was = root; pick();
        log(`interface ${m.n} is ready (${files.size} files, ${why || 'check'})${st.builtIn ? ', kept aside: the built-in interface is chosen' : ''}`);
        if (root !== was) try { opts.onReady && opts.onReady(m.n); } catch (e) { log('onReady', e.message); }
        return { ok: true, n: m.n };
      } catch (e) {
        st.checkedAt = Date.now(); st.last = e.message; save(); log('check failed:', e.message);
        return { ok: false, why: e.message };
      } finally { checking = null; }
    })();
    return checking;
  }

  // 5 s after the first window loads, then every 10 minutes (unref'd: it never keeps the app alive)
  function start(delay = opts.firstDelay || FIRST_DELAY) {
    if (!opts.network || timer) return;
    first = setTimeout(() => check('launch'), delay); first.unref?.();
    timer = setInterval(() => check('every 10 minutes'), every); timer.unref?.();
  }
  function stop() { clearTimeout(first); clearInterval(timer); timer = first = null; }
  // the app was activated or a window focused: ask again, at most once per 2 minutes (and never before start())
  function poke(why) {
    if (!opts.network || !timer || checking || Date.now() - lastAsk < gap) return null;
    return check(why || 'focus');
  }

  // A strike against a live bundle: a window that fails to load, crashes, or throws an uncaught error in its first 10 s.
  // Two strikes and it is marked bad; the built-in interface comes back right away.
  function strike(n, why) {
    if (!n || st.bad.includes(n)) return;
    st.strikes[n] = (st.strikes[n] || 0) + 1; log(`interface ${n}: ${why} (strike ${st.strikes[n]} of ${STRIKES})`);
    if (st.strikes[n] >= STRIKES) {
      st.bad.push(n); if (st.active === n) st.active = 0; save(); pick();
      log(`interface ${n} marked bad, back to the built-in interface`);
      try { opts.onBad && opts.onBad(n); } catch (e) { log('onBad', e.message); }
    } else { save(); try { opts.onStrike && opts.onStrike(n, st.strikes[n]); } catch (e) { log('onStrike', e.message); } }
  }
  // Watch a window that loads pages from the live root for the first 10 s of every load.
  function watch(win) {
    if (win.__liveWatched) return; win.__liveWatched = true; const wc = win.webContents;
    const hit = (why, anyTime) => { const L = win.__live; if (!L || !L.n || L.struck || (!anyTime && Date.now() - L.at > GUARD_MS)) return; L.struck = true; strike(L.n, why); };
    wc.on('did-fail-load', (_e, code, desc, _url, main) => { if (main !== false && code !== -3) hit(`a window failed to load (${desc || code})`, true); });
    wc.on('render-process-gone', (_e, d) => { if (d && d.reason !== 'clean-exit') hit('a window crashed (' + (d && d.reason) + ')'); });
    wc.on('preload-error', () => hit('the preload failed'));
    wc.on('console-message', (e, ...old) => { const level = e && e.level !== undefined ? e.level : old[0], text = (e && e.message) || old[1] || ''; if ((level === 'error' || level === 3) && /Uncaught/.test(text)) hit('uncaught error: ' + String(text).slice(0, 160)); });
  }
  // Load a page through the live root and watch it for the first 10 s.
  function load(win, file, options) {
    const n = manifest ? manifest.n : 0, r = root;
    win.__live = { n, root: r, at: Date.now(), struck: false };
    watch(win);
    return win.loadFile(path.join(r, uiDir, file), options);
  }
  function useBuiltIn(on) { st.builtIn = !!on; save(); const was = root; pick(); log(on ? 'built-in interface chosen' : 'live interface allowed again'); if (!on && !manifest && opts.network) check('allowed again'); return { ...info(), changed: was !== root }; }
  function info() {
    const avail = usable(st.active);
    return { n: manifest ? manifest.n : 0, live: !!manifest, builtIn: !!st.builtIn, available: avail ? avail.n : 0, bad: [...st.bad], checkedAt: st.checkedAt || 0, network: !!opts.network, uiApi: opts.uiApi };
  }
  const api = { init, check, start, stop, poke, load, watch, strike, useBuiltIn, info, root: () => root, UI: (f) => path.join(root, uiDir, f),
    isStale: (win) => !!(win && win.__live && win.__live.root !== root), isLive: () => !!manifest, get asks() { return asks; }, get dir() { return dir; } };
  return api;
}

module.exports = { create, validateManifest, safeEntry, readZip, writeZip, crc32, sha256, cmpVer, get, CHECK_EVERY, FIRST_DELAY, POKE_GAP, GUARD_MS, STRIKES };
