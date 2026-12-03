// The interface API: what a live interface bundle (liveui.js) may rely on in Koi's preload and main process.
// Bump UI_API whenever the preload's calls or events change (preload.js), or what the main process answers on them
// changes in a way the windows rely on; a live bundle built after the bump then only goes to apps that have it (its
// minShell). PRELOAD_SHA256 is the preload this UI_API was set for: test/liveui.js fails when preload.js changes without
// updating both (bump UI_API, then: sha256sum preload.js).
module.exports = {
  UI_API: 1,   // 1 (2.4.0): the first live interface; koiAPI.live for About
  PRELOAD_SHA256: '0951135a8cac595f02e2397e758b8cf4e8251620e9a047a8c73c1d96c97f2646',
  // what a live bundle carries: every window's page, styles, scripts and fonts (renderer/) and the fan's sounds, which
  // the fan loads as ../assets/sounds. Never main.js, preload.js, updater.js, switcher.js, the tray frames or native/.
  LIVE_PATHS: ['renderer', 'assets/sounds'],
  EXCLUDE: [],
  FROZEN: [],
  // changes that never ship to users (tests, tools, docs, workflows, CI scripts), so they do not hold a live interface back
  HARMLESS: [/^test\//, /^tools\//, /^\.github\//, /^docs\//, /^\.gitignore$/],
  REQUIRED: ['renderer/app.html', 'renderer/settings.html', 'renderer/about.html', 'renderer/popover.html', 'renderer/switcher.html', 'renderer/update.html', 'renderer/perm.html', 'renderer/koi.css', 'renderer/spring.js', 'renderer/uisound.js'],
  REPO: 'mabdulhadi0208-afk/mabdulhadi0208-afk-koi',
  // release.yml writes the version into the film (__KOI_VERSION__); a live bundle gets the same
  transform: (file, buf, version) => (file === 'renderer/app.html' ? Buffer.from(buf.toString('utf8').replace(/__KOI_VERSION__/g, version)) : buf),
};
