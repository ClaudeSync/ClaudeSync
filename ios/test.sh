#!/bin/bash
# Tries the app in the iPhone simulator, against a stand-in for the computer (examples/desk.rs). Needs `build.sh sim`.
# `test.sh <simulator id>`; the pictures and the log land in ios/dist/test.
set -uo pipefail
cd "$(dirname "$0")"; out=$PWD/dist/test; rm -rf "$out"; mkdir -p "$out"; device=$1 id=app.claudesync.phone relay=http://127.0.0.1:3340 failed=0
bin=../target/debug/examples; "$bin/relay" > "$out/relay.log" 2>&1 & pids=$!; sleep 1
"$bin/desk" $relay 7K2QD-ABCDE-FGH12-34567 desk.json > "$out/desk.log" 2>&1 & pids="$pids $!"; trap 'kill $pids 2>/dev/null' EXIT
say() { echo "$1" | tee -a "$out/result.txt"; case "$1" in FAIL*) failed=1;; esac; }
until_line() { for _ in $(seq "$3"); do grep -q "$2" "$1" 2>/dev/null && return 0; sleep 1; done; return 1; }
tour() { # <name> <last line>
  SIMCTL_CHILD_CLAUDESYNC_RELAY=$relay SIMCTL_CHILD_CLAUDESYNC_SCRIPT=$PWD/tour.js xcrun simctl launch --console-pty --terminate-running-process "$device" $id > "$out/$1.log" 2>&1 & 
  local seen=0 line; for _ in $(seq 240); do
    while line=$(sed -n "$((seen + 1))p" "$out/$1.log" | tr -d '\r') && [ "$(wc -l < "$out/$1.log")" -gt $seen ]; do
      seen=$((seen + 1)); case "$line" in SHOT*) xcrun simctl io "$device" screenshot "$out/${line#SHOT }.png" >/dev/null 2>&1;; ok*|FAIL*) say "$line";; "DONE $2") return 0;; esac
    done; sleep .3
  done; say "FAIL the tour did not end"; tail -20 "$out/$1.log"
}
xcrun simctl install "$device" dist/sim/ClaudeSync.app && say "ok   installed" || say "FAIL not installed"
tour first first
# To the background and back.
xcrun simctl launch "$device" com.apple.Preferences >/dev/null; until_line "$out/desk.log" '^offline' 25 && say "ok   sleeps in the background" || say "FAIL still connected in the background"
sleep 2; xcrun simctl launch "$device" $id >/dev/null; for _ in $(seq 25); do [ "$(grep -c '^online' "$out/desk.log")" -ge 2 ] && break; sleep 1; done
[ "$(grep -c '^online' "$out/desk.log")" -ge 2 ] && say "ok   comes back" || say "FAIL did not come back"; sleep 2; xcrun simctl io "$device" screenshot "$out/back.png" >/dev/null 2>&1
tour second second
# Older iPhones have no glass of their own: the bar that the page draws instead.
SIMCTL_CHILD_CLAUDESYNC_GLASS=page tour third second
# What the camera does with the code. The question "Open in ClaudeSync?" is the system's.
xcrun simctl openurl "$device" "claudesync://pair/7K2QD-ABCDE-FGH12-34567"; sleep 4; xcrun simctl io "$device" screenshot "$out/camera.png" >/dev/null 2>&1
sips -Z 900 "$out"/*.png >/dev/null 2>&1; exit $failed
