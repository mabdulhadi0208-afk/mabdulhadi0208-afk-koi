#!/bin/bash
# CI helper: finish one arch of a Mac release once its signing (and, with the Developer ID, its notarization) is done.
# Used by the mac job and by the notary wait jobs (.github/workflows/notary-wait.yml), so both run the same checks.
#
#   finish.sh ARCH APP DMG VERSION
#
# With SIGN_MODE=devid (needs APPLE_TEAM_ID; no signing identity or keychain): staples APP and DMG and checks them
# (Developer ID, team, hardened runtime, timestamp, ticket, Gatekeeper, the helper's identifier and requirement).
# Then, in every mode: zips the app into dist/Koi-mac-ARCH.zip (what the updater downloads, made from the stapled app so
# the ticket travels with every update), puts the DMG at dist/Koi-mac-ARCH.dmg and verifies signature, version, the
# koi-switch helper (--selftest, --restore), that the zip unpacks to Koi.app VERSION and that the DMG holds it.
set -euo pipefail
ARCH=$1; APP=$2; DMG=$3; V=$4
CI="$(cd "$(dirname "$0")" && pwd)"
abs() { echo "$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"; }
APP=$(abs "$APP"); DMG=$(abs "$DMG")
mkdir -p dist
OUT_ZIP="$PWD/dist/Koi-mac-$ARCH.zip"; OUT_DMG="$PWD/dist/Koi-mac-$ARCH.dmg"
[ -d "$APP" ] || { echo "::error::$APP is missing"; exit 1; }
[ -s "$DMG" ] || { echo "::error::$DMG is missing"; exit 1; }
h="$APP/Contents/MacOS/koi-switch"

if [ "${SIGN_MODE:-}" = devid ]; then
  # the helper keeps its own identifier, and its designated requirement names the team
  codesign -dv "$h" 2>&1 | grep -q '^Identifier=com.koi.switcher.switch$' || { echo "::error::$h lost its identifier"; exit 1; }
  codesign -d -r- "$h" 2>&1 | grep -q 'anchor apple generic' || { echo "::error::$h has no Developer ID requirement"; exit 1; }
  bash "$CI/devid.sh" staple "$APP"
  bash "$CI/devid.sh" check-app "$APP"
  bash "$CI/devid.sh" staple "$DMG"
  bash "$CI/devid.sh" check-dmg "$DMG"
fi

rm -f "$OUT_ZIP"
ditto -c -k --sequesterRsrc --keepParent "$APP" "$OUT_ZIP"
[ "$DMG" = "$OUT_DMG" ] || cp -f "$DMG" "$OUT_DMG"
ls -la dist

echo "== $APP"; codesign -dv "$APP" 2>&1 | head -8
codesign --verify --deep --strict "$APP" || { echo "::error::signature invalid on $APP"; exit 1; }
got=$(defaults read "$APP/Contents/Info.plist" CFBundleShortVersionString); [ "$got" = "$V" ] || { echo "::error::$APP is $got, expected $V"; exit 1; }
# the window switcher helper ships inside the app, executable, signed and runnable
[ -x "$h" ] || { echo "::error::$h missing or not executable"; exit 1; }
codesign --verify --strict "$h" || { echo "::error::$h is not signed"; exit 1; }
"$h" --selftest >/dev/null || { echo "::error::$h --selftest failed"; exit 1; }
# Apple's Cmd+Tab must always be restorable by the signed helper
"$h" --restore >/dev/null || { echo "::error::$h --restore failed"; exit 1; }
# the zip must unpack to Koi.app with the right version, exactly like the updater does it
KZ="${RUNNER_TEMP:-/tmp}/kz-$ARCH"; rm -rf "$KZ"; mkdir -p "$KZ"
ditto -x -k "$OUT_ZIP" "$KZ"
got=$(defaults read "$KZ/Koi.app/Contents/Info.plist" CFBundleShortVersionString 2>/dev/null || true)
[ "$got" = "$V" ] || { echo "::error::the zip does not unpack to Koi.app $V"; exit 1; }
if [ "${SIGN_MODE:-}" = devid ]; then xcrun stapler validate "$KZ/Koi.app" || { echo "::error::the app in the zip carries no ticket"; exit 1; }; fi
rm -rf "$KZ"
# the DMG holds a signed Koi.app of this version
M=$(mktemp -d); hdiutil attach -nobrowse -quiet -readonly -mountpoint "$M" "$OUT_DMG" || { echo "::error::$(basename "$OUT_DMG") does not mount"; exit 1; }
got=$(defaults read "$M/Koi.app/Contents/Info.plist" CFBundleShortVersionString 2>/dev/null || true)
set +e; codesign --verify --deep --strict "$M/Koi.app"; sig=$?; set -e
hdiutil detach -quiet "$M" || hdiutil detach -force "$M" || true
[ "$got" = "$V" ] && [ "$sig" = 0 ] || { echo "::error::$(basename "$OUT_DMG") holds Koi.app '$got' (signature check $sig), expected a signed $V"; exit 1; }
echo "Koi $V for $ARCH is finished: $(basename "$OUT_ZIP") and $(basename "$OUT_DMG")"
