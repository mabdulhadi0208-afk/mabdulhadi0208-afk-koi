// Runs Koi's tests under xvfb (Linux) or directly (macOS): the smoke test, then the speed and idle harness.
//   npm test
const { spawnSync } = require('child_process'), path = require('path');
const electron = require('electron'), xvfb = process.platform === 'linux' ? ['xvfb-run', ['-a', '-s', '-screen 0 1440x900x24']] : null;
let failed = 0;
// the switcher's state machine, in plain Node (no Electron)
{ const r = spawnSync(process.execPath, [path.join(__dirname, 'switcher-unit.js')], { stdio: 'inherit' }); if (r.status !== 0) { failed++; console.log('FAIL switcher-unit.js exited', r.status); } }
// live interface updates, in plain Node: manifests, the zip, the packer's base check, a fake ui-live release
{ const r = spawnSync(process.execPath, [path.join(__dirname, 'liveui.js')], { stdio: 'inherit' }); if (r.status !== 0) { failed++; console.log('FAIL liveui.js exited', r.status); } }
for (const [name, env] of [['smoke.js', {}], ['whatsnew.js', {}], ['perm.js', {}], ['switcher.js', {}], ['flow.js', {}], ['sounds.js', {}], ['coldopen.js', { KOI_IDLE: '20', KOI_LABEL: 'npm-test' }], ['updater-e2e.js', {}], ['liveui-e2e.js', {}], ['harness.js', { KOI_SIM: '1', KOI_LABEL: 'npm-test', KOI_CPU: '10', KOI_RUNS: '2' }]]) {
  const args = [path.join(__dirname, name), '--no-sandbox'];
  const r = xvfb ? spawnSync(xvfb[0], [...xvfb[1], electron, ...args], { stdio: 'inherit', env: { ...process.env, ...env } }) : spawnSync(electron, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  if (r.status !== 0) { failed++; console.log('FAIL', name, 'exited', r.status); }
}
process.exit(failed ? 1 : 0);
