#!/bin/bash
# CI helper: Developer ID signing and Apple notarization for the Mac release (macOS runners only).
# Reads its secrets from the environment, never prints them, and never writes the certificate anywhere but a
# throwaway keychain in $RUNNER_TEMP (removed again by "cleanup").
#
#   devid.sh keychain          import CSC_LINK (base64 .p12) / CSC_KEY_PASSWORD into a temporary keychain and put
#                              DEVID_SIGN (the identity's SHA-1) and DEVID_KEYCHAIN into $GITHUB_ENV
#   devid.sh sign FILE         sign FILE (a DMG or a single binary) with that identity: secure timestamp,
#                              hardened runtime for binaries; extra codesign arguments may follow FILE
#   devid.sh notarize FILE     send FILE (a .zip, .dmg or .pkg) to Apple's notary service and wait for the verdict;
#                              anything but Accepted prints Apple's log and fails (APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD,
#                              APPLE_TEAM_ID; NOTARY_TIMEOUT, default 45m)
#   devid.sh staple FILE       staple the notarization ticket to FILE (an .app or a .dmg) and validate it
#   devid.sh check-app APP     fail unless APP is signed by Developer ID with the hardened runtime and a secure
#                              timestamp, carries APPLE_TEAM_ID, has a stapled ticket and passes Gatekeeper
#   devid.sh check-dmg DMG     fail unless DMG is signed by the same team, stapled and accepted by Gatekeeper
#   devid.sh cleanup           remove the temporary keychain and restore the keychain search list
set -euo pipefail
cmd=${1:-}; shift || true
KC="${RUNNER_TEMP:-/tmp}/devid-sign.keychain-db"

need() { for v in "$@"; do if [ -z "${!v:-}" ]; then echo "::error::$v is not set"; exit 1; fi; done; }
team_of() { codesign -dv --verbose=2 "$1" 2>&1 | sed -n 's/^TeamIdentifier=//p' | head -1; }

case "$cmd" in
  keychain)
    need CSC_LINK CSC_KEY_PASSWORD
    KP=$(openssl rand -hex 16)
    P12="${RUNNER_TEMP:-/tmp}/devid.p12"
    umask 077
    printf '%s' "$CSC_LINK" | base64 --decode > "$P12"
    security delete-keychain "$KC" 2>/dev/null || true
    security create-keychain -p "$KP" "$KC"
    security set-keychain-settings -lut 21600 "$KC"
    security unlock-keychain -p "$KP" "$KC"
    security import "$P12" -k "$KC" -P "$CSC_KEY_PASSWORD" -T /usr/bin/codesign -T /usr/bin/security >/dev/null
    rm -f "$P12"
    security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KP" "$KC" >/dev/null
    # keep the user's own keychains in the search list (a self-hosted Mac needs its login keychain back afterwards)
    security list-keychains -d user | tr -d '"' | sed 's/^ *//' > "${RUNNER_TEMP:-/tmp}/devid-keychains.txt"
    # shellcheck disable=SC2046
    security list-keychains -d user -s "$KC" $(cat "${RUNNER_TEMP:-/tmp}/devid-keychains.txt")
    ids=$(security find-identity -v -p codesigning "$KC")
    H=$(awk '/Developer ID Application/{print $2; exit}' <<<"$ids")
    if [ -z "$H" ]; then echo "::error::CSC_LINK holds no Developer ID Application identity"; exit 1; fi
    NAME=$(awk -v h="$H" '$2==h{sub(/^[^"]*"/,""); sub(/".*$/,""); print; exit}' <<<"$ids")
    echo "DEVID_SIGN=$H" >> "$GITHUB_ENV"
    echo "DEVID_KEYCHAIN=$KC" >> "$GITHUB_ENV"
    echo "Developer ID identity ready: $NAME"
    ;;
  sign)
    need DEVID_SIGN DEVID_KEYCHAIN
    f=$1; shift
    codesign --force --timestamp --sign "$DEVID_SIGN" --keychain "$DEVID_KEYCHAIN" "$@" "$f"
    codesign --verify --strict --verbose=2 "$f"
    ;;
  notarize)
    need APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
    f=$1
    out="${RUNNER_TEMP:-/tmp}/notary-$(basename "$f").json"
    echo "sending $(basename "$f") to Apple's notary service (waits up to ${NOTARY_TIMEOUT:-140m})"
    set +e
    xcrun notarytool submit "$f" --apple-id "$APPLE_ID" --password "$APPLE_APP_SPECIFIC_PASSWORD" --team-id "$APPLE_TEAM_ID" \
      --wait --timeout "${NOTARY_TIMEOUT:-140m}" --output-format json > "$out"
    rc=$?
    set -e
    id=$(plutil -extract id raw -o - "$out" 2>/dev/null || sed -n 's/.*"id" *: *"\([^"]*\)".*/\1/p' "$out" | head -1)
    st=$(plutil -extract status raw -o - "$out" 2>/dev/null || sed -n 's/.*"status" *: *"\([^"]*\)".*/\1/p' "$out" | head -1)
    echo "notary submission ${id:-?}: ${st:-no answer} (exit $rc)"
    if [ "$rc" != 0 ] || [ "$st" != "Accepted" ]; then
      if [ -n "$id" ]; then xcrun notarytool log "$id" --apple-id "$APPLE_ID" --password "$APPLE_APP_SPECIFIC_PASSWORD" --team-id "$APPLE_TEAM_ID" || true; fi
      echo "::error::notarization of $(basename "$f") was not accepted (${st:-no answer})"
      exit 1
    fi
    ;;
  staple)
    f=$1
    for i in 1 2 3; do xcrun stapler staple "$f" && break; echo "::warning::stapler attempt $i failed, trying again"; sleep 15; done
    xcrun stapler validate "$f"
    ;;
  check-app)
    need APPLE_TEAM_ID
    a=$1
    codesign --verify --deep --strict --verbose=2 "$a"
    info=$(codesign -dv --verbose=4 "$a" 2>&1)
    grep -q '^Authority=Developer ID Application:' <<<"$info" || { echo "::error::$a is not signed by a Developer ID Application certificate"; exit 1; }
    grep -Eq '^CodeDirectory.*flags=.*runtime' <<<"$info" || { echo "::error::$a is not signed with the hardened runtime"; exit 1; }
    grep -q '^Timestamp=' <<<"$info" || { echo "::error::$a has no secure timestamp"; exit 1; }
    [ "$(team_of "$a")" = "$APPLE_TEAM_ID" ] || { echo "::error::$a is signed by another team"; exit 1; }
    # every Mach-O inside must carry the same team (an ad-hoc leftover would fail notarization or library validation)
    while IFS= read -r -d '' m; do
      kind=$(file -b "$m")
      if grep -q 'Mach-O' <<<"$kind"; then
        [ "$(team_of "$m")" = "$APPLE_TEAM_ID" ] || { echo "::error::${m#"$a"/} is not signed by the team"; exit 1; }
        if grep -q 'executable' <<<"$kind"; then
          mi=$(codesign -dv --verbose=4 "$m" 2>&1)
          grep -Eq 'flags=.*runtime' <<<"$mi" || { echo "::error::${m#"$a"/} lacks the hardened runtime"; exit 1; }
        fi
      fi
    done < <(find "$a/Contents" -type f \( -perm -u+x -o -name '*.dylib' -o -name '*.node' \) -print0)
    echo "entitlements of $(basename "$a"):"; codesign -d --entitlements - --xml "$a" 2>/dev/null | plutil -p - 2>/dev/null || true
    xcrun stapler validate "$a"
    gk=$(spctl -a -vvv -t exec "$a" 2>&1 || true); echo "$gk"
    grep -q 'source=Notarized Developer ID' <<<"$gk" || { echo "::error::Gatekeeper does not accept $a as notarized"; exit 1; }
    echo "$(basename "$a"): Developer ID, hardened runtime, timestamped, notarized and stapled"
    ;;
  check-dmg)
    need APPLE_TEAM_ID
    d=$1
    codesign --verify --strict --verbose=2 "$d"
    [ "$(team_of "$d")" = "$APPLE_TEAM_ID" ] || { echo "::error::$d is not signed by the team"; exit 1; }
    xcrun stapler validate "$d"
    gk=$(spctl -a -vvv -t open --context context:primary-signature "$d" 2>&1 || true); echo "$gk"
    grep -q 'source=Notarized Developer ID' <<<"$gk" || { echo "::error::Gatekeeper does not accept $d as notarized"; exit 1; }
    echo "$(basename "$d"): signed, notarized and stapled"
    ;;
  cleanup)
    security delete-keychain "$KC" 2>/dev/null || true
    L="${RUNNER_TEMP:-/tmp}/devid-keychains.txt"
    # shellcheck disable=SC2046
    if [ -s "$L" ]; then security list-keychains -d user -s $(cat "$L") || true; fi
    rm -f "${RUNNER_TEMP:-/tmp}/devid.p12"
    ;;
  *)
    echo "usage: devid.sh keychain|sign FILE|notarize FILE|staple FILE|check-app APP|check-dmg DMG|cleanup"; exit 2 ;;
esac
