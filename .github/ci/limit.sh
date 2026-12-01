#!/bin/bash
# CI helper: run a command with a hard time limit (hdiutil can hang for most of an hour on CI Macs).
# usage: limit.sh SECONDS command [args...]
# Stops the command and everything it started (TERM, then KILL) once it runs longer than SECONDS; exits 124 then.
# Otherwise exits with the command's own exit code. Plain bash, so it works on macOS without coreutils.
LIMIT=$1
shift
set -m   # the command gets its own process group, so its children can be stopped with it
"$@" &
pid=$!
t=0
while kill -0 "$pid" 2>/dev/null; do
  if [ "$t" -ge "$LIMIT" ]; then
    echo "::warning::stopped after $LIMIT s: $*"
    kill -TERM -- "-$pid" 2>/dev/null
    sleep 5
    kill -KILL -- "-$pid" 2>/dev/null
    wait "$pid" 2>/dev/null
    exit 124
  fi
  sleep 1
  t=$((t + 1))
done
wait "$pid"
