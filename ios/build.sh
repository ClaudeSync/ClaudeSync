#!/bin/bash
# Builds the iPhone app on a Mac with Xcode: `build.sh` makes ios/dist/ClaudeSync.ipa for sideloading,
# `build.sh sim` makes ios/dist/sim/ClaudeSync.app for the simulator.
set -euo pipefail
cd "$(dirname "$0")"
export IPHONEOS_DEPLOYMENT_TARGET=16.4
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
bundle() { # <folder> <program> <platform>
  rm -rf "$1/ClaudeSync.app"; mkdir -p "$1/ClaudeSync.app"
  cp "$2" icons/*.png ../ui/licenses.txt "$1/ClaudeSync.app/"
  sed -e "s/VERSION/$version/" -e "s/PLATFORM/$3/" Info.plist > "$1/ClaudeSync.app/Info.plist"
  plutil -lint "$1/ClaudeSync.app/Info.plist"
  # No paid certificate: the program that puts the app on the iPhone signs it with the owner's own Apple ID.
  codesign --force --sign - "$1/ClaudeSync.app"
}
if [ "${1:-}" = sim ]; then
  cargo build --target aarch64-apple-ios-sim
  bundle dist/sim target/aarch64-apple-ios-sim/debug/ClaudeSync iPhoneSimulator
else
  cargo build --release --target aarch64-apple-ios
  bundle dist/Payload target/aarch64-apple-ios/release/ClaudeSync iPhoneOS
  (cd dist && rm -f ClaudeSync.ipa && zip -qr9 ClaudeSync.ipa Payload && ls -l ClaudeSync.ipa)
fi
