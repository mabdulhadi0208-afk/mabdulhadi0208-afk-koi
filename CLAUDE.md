# Koi: standing rules

**Every time Koi is updated, the cinematic intro and tutorial MUST be updated too** (`renderer/app.html`):
1. Rewrite `WHATS_NEW` (the "What is new" scene) with only that version's changes.
2. Add or adjust tutorial steps (`say('NN', ...)` in `tutorial()`) for any new or changed feature, and keep `STEPS` (currently 16) equal to the step count.
3. The version chip comes from the `v` query the app passes in, and from `__KOI_VERSION__`, which CI replaces with the `package.json` version.
4. Copy `renderer/app.html` to the web artifact (`koi.html`) and republish.

Speed and idle rules: the fan opens from memory and never waits on a scan, `ps` or icon extraction; only transform and
opacity animate; spring loops stop when settled; nothing loops, polls or animates while Koi is closed. `npm test` checks these.
No emojis anywhere in the app.

Look (2.2, Maison, the family look of Lumen 4.5 and Drop 1.6): warm paper (#f6f3ed) in light, deep ink (#0d0c0a) in dark,
hairlines, solid surfaces with at most one soft shadow, Instrument Serif for big titles and Geist for the interface
(`renderer/fonts`, OFL), and ONE accent, deep emerald #1f6b52. No rainbow, colour gradients, glow, blur or backdrop-filter.
Every button, row, tab and menu item gets the flow hover (`koi.css`, the `KoiFlow` selector in `spring.js`): its label,
icons and key caps must keep 3:1 contrast against the fill. `test/flow.js` checks this for real in every window, light
and dark, plus the CSS rules above, and (2.2.1) that every fill stays clipped inside its control (pixel diff),
also in the film at real window sizes. Flow timing lives in `--flow-in` / `--flow-out` (koi.css, app.html).
Interface sounds (2.2.1, the family SOUNDS spec): `renderer/uisound.js`, setting `uiSounds` (on by default), no
AudioContext before a gesture, suspended when quiet; `test/sounds.js` checks it.

Window switcher (2.1): `native/koi-switch.swift` (built by `native/build.sh` in CI, shipped as Koi.app/Contents/MacOS/koi-switch)
owns the Cmd+Tab event tap; `switcher.js` owns the logic; `renderer/switcher.html` is the panel. Apple's Cmd+Tab must
come back whenever the helper is not healthy (`koi-switch --restore`). `npm test` runs the switcher tests with a fake
helper (`test/fake-switch.js`) that speaks the same JSON-lines protocol.

Signing (2.3.2): with the `CSC_LINK` secret (Developer ID Application, team F44TV4P765) and `CSC_KEY_PASSWORD`, CI signs
`koi-switch` first in `build/afterPack.js` (hardened runtime, timestamp, identifier `com.koi.switcher.switch`, no
entitlements), electron-builder signs the rest inside out (`mac.signIgnore` keeps the helper's signature) with
`build/entitlements.mac.plist` (JIT, unsigned executable memory, Apple Events for Hide and Quit); its own notarization is
off. CI builds each arch in its own macOS job (`timeout-minutes: 55`; GitHub's macOS runners lose their network about an
hour in, so no macOS job may run past about 50 minutes): `.github/ci/devid.sh submit` sends the app (as a zip) and the
signed DMG to Apple together, the job uploads `koi-pending-<arch>` (signed app zip, DMG, submission ids), and
`devid.sh wait` polls both with short requests every 20 s until 47 minutes in (exit 75 = still in progress). If Apple is
slower, the job still ends green and up to three `notary-wait` stages (`.github/workflows/notary-wait.yml`, each on a
fresh runner, no signing identity needed) keep waiting for the SAME submissions; re-running a failed stage resumes the
wait. Whoever sees Accepted runs `.github/ci/finish.sh` (staple, check-app/check-dmg, helper `--selftest`/`--restore`,
version, updater zip made from the stapled app) and uploads `koi-mac-<arch>`. A Linux job publishes once both arches
exist (zips first, then DMGs). A rejection, or no answer after the last stage, fails the release with Apple's log. No `CSC_LINK`: the self-signed `KOI_CERT_P12` path, else ad-hoc. The updater never checks signatures (version and
size guard the install), so ad-hoc copies update to signed ones; the update card's Signed seal reads Koi's own signature.

