// Signs Koi.app after packing.
//
// Koi 2.3.2, Developer ID (KOI_DEVID=1, KOI_SIGN_IDENTITY and KOI_KEYCHAIN; CI imports the CSC_LINK secret with
// .github/ci/devid.sh): only the window switcher helper is signed here, first (inside out), with the Developer ID, the
// hardened runtime, a secure timestamp and its own stable identifier, com.koi.switcher.switch. It needs no entitlements:
// its event tap, window list and ScreenCaptureKit are permissions people grant (Accessibility, Input Monitoring, Screen
// Recording), not entitlements. electron-builder then signs everything else inside out and the app last (mac.signIgnore
// skips the helper so its identifier stays); CI then notarizes and staples it (.github/ci/devid.sh). Any failure fails the build: a Developer ID
// release never falls back to ad-hoc. The designated requirement then names the team (anchor apple generic, leaf
// subject OU F44TV4P765), which never changes, so macOS keeps Koi's permissions across every update from here on.
//
// With KOI_SIGN_IDENTITY alone (the SHA-1 of the self-signed certificate from tools/make-signing-cert.sh, the KOI_CERT_P12
// secret): sign everything with that one stable certificate, as before 2.3.2.
//
// Without either: ad-hoc sign, so Apple Silicon does not say "damaged". An ad-hoc signature has no certificate, and
// macOS ties an ad-hoc app's Accessibility grant to that exact build, even with the pinned identifier-only
// requirement below. Every update then leaves a stale grant: System Settings still shows Koi switched on, but
// macOS no longer trusts it. Koi 2.0.1 detects that and walks people through re-adding Koi.
const { execFileSync } = require('child_process');
const path = require('path'), fs = require('fs');
const run = args => execFileSync('codesign', args, { stdio: 'inherit' });
exports.default = async function (ctx) {
  if (ctx.electronPlatformName !== 'darwin') return;
  const app = path.join(ctx.appOutDir, ctx.packager.appInfo.productFilename + '.app');
  const id = (process.env.KOI_SIGN_IDENTITY || '').trim();
  // Koi 2.1: the window switcher helper must be in the bundle, executable, and signed like the rest of Koi.
  // A build without it fails here, loudly, instead of shipping a Koi whose Cmd+Tab switcher cannot start.
  const helper = path.join(app, 'Contents', 'MacOS', 'koi-switch');
  if (!fs.existsSync(helper)) throw new Error('koi-switch is missing from ' + helper + ' (run native/build.sh first)');
  fs.chmodSync(helper, 0o755);
  const kc0 = id && process.env.KOI_KEYCHAIN ? ['--keychain', process.env.KOI_KEYCHAIN] : [];
  if (process.env.KOI_DEVID === '1') {
    if (!id) throw new Error('KOI_DEVID is set but KOI_SIGN_IDENTITY is empty');
    run(['--force', '--sign', id, ...kc0, '--identifier', 'com.koi.switcher.switch', '--options', 'runtime', '--timestamp', helper]);
    run(['--verify', '--strict', helper]);
    console.log(String(require('child_process').spawnSync('codesign', ['-dv', '--verbose=2', helper]).stderr || 'koi-switch signed with the Developer ID'));
    return;   // electron-builder signs the rest of Koi.app (inside out); CI notarizes and staples it
  }
  try { run(['--force', '--sign', id || '-', ...kc0, '--identifier', 'com.koi.switcher.switch', helper]); }
  catch (e) { if (!id) throw e; console.log('::warning title=signing::helper: stable certificate failed, ad-hoc'); run(['--force', '--sign', '-', '--identifier', 'com.koi.switcher.switch', helper]); }
  let signed = false;
  if (id) {
    try {
      const kc = process.env.KOI_KEYCHAIN ? ['--keychain', process.env.KOI_KEYCHAIN] : [];
      run(['--force', '--deep', '--sign', id, ...kc, app]);
      run(['--verify', '--deep', '--strict', app]);
      signed = true;
      console.log('signed with the stable Koi certificate');
    } catch (e) { console.log('::warning title=signing::stable certificate failed (' + e.message + '); falling back to ad-hoc, permissions will not survive this update'); }
  }
  if (!signed) {
    run(['--force', '--deep', '--sign', '-', app]);
    run(['--force', '--sign', '-', '--identifier', 'com.koi.switcher', '-r=designated => identifier "com.koi.switcher"', app]);
    run(['--verify', '--deep', '--strict', app]);
    if (process.env.CI) console.log('::warning title=signing::ad-hoc signed (no KOI_CERT_P12 secret): people must re-add Koi in Accessibility after this update');
  }
  run(['--verify', '--strict', helper]);
  console.log(execFileSync('codesign', ['-d', '-r-', app]).toString());
};
