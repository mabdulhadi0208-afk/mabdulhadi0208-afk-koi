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


Live UI updates (2.4): every window's page ships like a website deploy, the moment it is pushed, with no build, no Apple
notarization and no restart. How a UI-only change ships: change files under `renderer/` (or `assets/sounds/`) and push to
`main`, with NO version bump. `.github/workflows/live-ui.yml` runs `test/liveui.js`, packs the interface with
`tools/liveui-pack.js` (`ui-<n>.zip` plus `manifest.json`: n = the run number, sha256, size, minShell, appVersion, files;
`__KOI_VERSION__` is written into app.html as release.yml does) and uploads the zip, then the manifest, to the rolling
prerelease `ui-live` (never Latest: the updater reads releases/latest; release.yml skips a push whose version is already
tagged). It only publishes when everything changed since the tag `v<version>` is interface, tests, tools, docs or
workflows (`--base-check`); if main.js, preload.js, updater.js, switcher.js, liveui.js, uiapi.js, native/, build/ or
package.json changed too, or the version is not released yet, it waits for the next full release. The standing rules
above (WHATS_NEW, the tutorial STEPS, the koi.html artifact) apply to full releases only: a live push does not rewrite
What is new, but if it changes renderer/app.html, still copy it to koi.html. Never live: main.js, preload.js, updater.js,
switcher.js, the tray frames, native/koi-switch.swift and anything that is not an interface file type
(`liveui.js` `safeEntry`). Bump `UI_API` in `uiapi.js` whenever the preload's calls or events change, or what main
answers on them changes in a way the pages rely on, and update `PRELOAD_SHA256` (`sha256sum preload.js`); `test/liveui.js`
fails until you do, and a bundle with a higher minShell only goes to apps that have the new preload. App side:
`liveui.js` (manifest with If-None-Match, size + sha256 + exact file list + CRC, atomic unpack to `userData/ui/<n>`, the
last 2 kept) and the "live interface" blocks in main.js; every page loads through `loadUI` (the update card too). It asks
5 s after the fan first loads, every 10 minutes (unref'd), and when the panel, Hotkeys or About is opened or focused (at
most once per 2 minutes); never as the fan opens. Apply rule: the fan, the switcher and the panel reload while hidden
(never while open, nor within 3 s of the fan opening or closing; the fan gets its settings and apps again on every load);
Hotkeys and About reload when hidden, or after 60 s without input, never while a hotkey is being recorded or something is
typed, and Hotkeys comes back on its pane; the film, the permission cards and the update card take it on their next open.
Safety: a load that fails, crashes or throws an uncaught error in its first 10 s is a strike, two mark the bundle bad
(`userData/ui/live.json`) and every window reloads on the built-in interface. About shows "Interface n (live)", Use the
built-in interface (and back) and the privacy line. No network in tests or dev runs: only an unpackaged build reads
`KOI_LIVEUI_BASE`, `KOI_LIVEUI_IDLE_MS`, `KOI_LIVEUI_POLL_MS`; `test/liveui.js` and `test/liveui-e2e.js` are in `npm test`.
