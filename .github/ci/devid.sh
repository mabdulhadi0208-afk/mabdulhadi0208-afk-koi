#!/bin/bash
# CI helper: Developer ID signing and Apple notarization for the Mac release (macOS runners only).
# Reads its secrets from the environment, never prints them, and never writes the certificate anywhere but a
# throwaway keychain in $RUNNER_TEMP (removed again by "cleanup").
#
#   devid.sh keychain          import CSC_LINK (base64 .p12) / CSC_KEY_PASSWORD into a temporary keychain and put
#                              DEVID_SIGN (the identity's SHA-1) and DEVID_KEYCHAIN into $GITHUB_ENV
#   devid.sh sign FILE         sign FILE (a DMG or a single binary) with that identity: secure timestamp,
#                              hardened runtime for binaries; extra codesign arguments may follow FILE
#   devid.sh submit FILE       upload FILE (a .zip, .dmg or .pkg) to Apple's notary service WITHOUT waiting and keep
#                              the submission id in $RUNNER_TEMP (APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID)
#   devid.sh wait FILE...      poll every submitted FILE (notarytool info, one short request every 20 s, a dropped
#                              request is simply tried again) until all are Accepted; anything else prints Apple's log
#                              and fails (exit 1). At NOTARY_DEADLINE (epoch seconds; default 40 minutes from now)
#                              it stops and exits 75 (still in progress): the ids stay in $RUNNER_TEMP/notary, so a
#                              later job that restores that folder can wait for the SAME submissions
#                              GitHub's macOS runners lose their network about an hour into a job, so no single
#                              connection is kept open for the whole wait (as notarytool submit --wait does)
#   devid.sh notarize FILE     submit FILE, then wait for it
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
ND="${RUNNER_TEMP:-/tmp}/notary"
LIMIT="$(cd "$(dirname "$0")" && pwd)/limit.sh"
# a field of notarytool's JSON answer (plutil on macOS, sed if the answer is not clean JSON)
field() { plutil -extract "$1" raw -o - "$2" 2>/dev/null || sed -n "s/.*\"$1\" *: *\"\([^\"]*\)\".*/\1/p" "$2" | head -1; }
notary() { # notary SECONDS SUBCOMMAND ARGS... : one notarytool request with a hard time limit
  local t=$1; shift
  local sub=$1; shift
  bash "$LIMIT" "$t" xcrun notarytool "$sub" "$@" --apple-id "$APPLE_ID" --password "$APPLE_APP_SPECIFIC_PASSWORD" --team-id "$APPLE_TEAM_ID"
}
# seconds since FILE was submitted (0 if that is unknown)
age() { local t0; t0=$(cat "$ND/$(basename "$1").t0" 2>/dev/null || true); echo $(( $(date +%s) - ${t0:-$(date +%s)} )); }
submit_one() {
  local f=$1 base id="" rc i
  base=$(basename "$f")
  mkdir -p "$ND"
  for i in 1 2 3; do
    set +e
    notary 900 submit "$f" --output-format json > "$ND/$base.submit.json" 2> "$ND/$base.submit.err"
    rc=$?
    set -e
    id=$(field id "$ND/$base.submit.json" || true)
    if [ "$rc" = 0 ] && [ -n "$id" ]; then break; fi
    id=""
    echo "::warning::upload of $base to the notary service failed (attempt $i, exit $rc): $(tail -1 "$ND/$base.submit.err" 2>/dev/null)"
    sleep 20
  done
  [ -n "$id" ] || { echo "::error::could not send $base to Apple's notary service"; exit 1; }
  echo "$id" > "$ND/$base.id"
  date +%s > "$ND/$base.t0"
  echo "$base sent to Apple's notary service: submission $id"
}
wait_all() {
  local deadline=${NOTARY_DEADLINE:-$(( $(date +%s) + 2400 ))}
  local pending=("$@") next f base id st rc now last=0
  for f in "$@"; do [ -s "$ND/$(basename "$f").id" ] || { echo "::error::$(basename "$f") was never submitted"; exit 1; }; done
  echo "waiting for Apple's notary service: $(for f in "$@"; do basename "$f"; done | tr '\n' ' ')(until $(date -r "$deadline" '+%H:%M:%S' 2>/dev/null || echo "$deadline"))"
  while [ ${#pending[@]} -gt 0 ]; do
    next=()
    for f in "${pending[@]}"; do
      base=$(basename "$f"); id=$(cat "$ND/$base.id")
      set +e
      notary 60 info "$id" --output-format json > "$ND/$base.info.json" 2> "$ND/$base.info.err"
      rc=$?
      set -e
      st=$(field status "$ND/$base.info.json" || true)
      case "$st" in
        Accepted)
          echo "$base: Accepted after $(age "$f") s (submission $id)" ;;
        "In Progress"|"")
          [ "$rc" = 0 ] || echo "  $base: status request failed (exit $rc), trying again: $(tail -1 "$ND/$base.info.err" 2>/dev/null)"
          next+=("$f") ;;
        *)
          echo "::group::Apple's notary log for $base ($id)"
          notary 120 log "$id" || true
          echo "::endgroup::"
          echo "::error::notarization of $base was not accepted ($st, submission $id)"
          exit 1 ;;
      esac
    done
    pending=(${next[@]+"${next[@]}"})
    [ ${#pending[@]} -gt 0 ] || break
    now=$(date +%s)
    if [ "$now" -ge "$deadline" ]; then
      # exit 75 = still in progress (not a rejection): the caller keeps the submissions and waits again later
      for f in "${pending[@]}"; do echo "$(basename "$f") still in progress at the deadline after $(age "$f") s (submission $(cat "$ND/$(basename "$f").id"))"; done
      exit 75
    fi
    if [ $(( now - last )) -ge 300 ]; then
      echo "still in progress: $(for f in "${pending[@]}"; do printf '%s (%s s) ' "$(basename "$f")" "$(age "$f")"; done)"
      last=$now
    fi
    sleep 20
  done
}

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
  submit)
    need APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
    submit_one "$1"
    ;;
  wait)
    need APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
    [ $# -gt 0 ] || { echo "usage: devid.sh wait FILE..."; exit 2; }
    wait_all "$@"
    ;;
  notarize)
    need APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
    submit_one "$1"
    wait_all "$1"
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
    echo "usage: devid.sh keychain|sign FILE|submit FILE|wait FILE...|notarize FILE|staple FILE|check-app APP|check-dmg DMG|cleanup"; exit 2 ;;
esac
