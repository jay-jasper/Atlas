#!/usr/bin/env bash
# Builds Atlas and installs it to ~/Applications, replacing whatever is there.
#
# Without this, several Atlas.app copies accumulate — Debug, Direct Debug,
# ~/Applications — all sharing one bundle id. Spotlight and the Dock then launch
# whichever one LaunchServices happens to prefer, which is rarely the one that
# was just built, and the app appears to have reverted.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIGURATION="${1:-Direct Debug}"
SCHEME="Atlas Direct"
case "$CONFIGURATION" in
  Store*) SCHEME="Atlas Store" ;;
esac
DESTINATION="$HOME/Applications/Atlas.app"

echo "==> Building $SCHEME / $CONFIGURATION"
xcodebuild \
  -project "$ROOT_DIR/platforms/macos/Atlas.xcodeproj" \
  -scheme "$SCHEME" \
  -configuration "$CONFIGURATION" \
  build \
  | grep -E "error:|\*\* BUILD" || true

BUILT_APP="$(xcodebuild \
  -project "$ROOT_DIR/platforms/macos/Atlas.xcodeproj" \
  -scheme "$SCHEME" \
  -configuration "$CONFIGURATION" \
  -showBuildSettings 2>/dev/null \
  | awk -F' = ' '/ TARGET_BUILD_DIR /{print $2; exit}')/Atlas.app"

test -d "$BUILT_APP" || { echo "Build product missing: $BUILT_APP" >&2; exit 1; }

# Build phases that were deleted leave their products behind in incremental
# builds; ship only what the current project produces.
rm -rf "$BUILT_APP/Contents/Helpers"

echo "==> Stopping running copies"
pkill -x Atlas 2>/dev/null || true
sleep 1

echo "==> Installing to $DESTINATION"
rm -rf "$DESTINATION"
ditto "$BUILT_APP" "$DESTINATION"

LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Versions/Current/Frameworks/LaunchServices.framework/Versions/Current/Support/lsregister"
"$LSREGISTER" -f "$DESTINATION"

echo "==> Stale copies"
STALE=0
while IFS= read -r app; do
  [ "$app" = "$DESTINATION" ] && continue
  case "$app" in
    "$ROOT_DIR"/*) continue ;;   # build outputs inside the repo are expected
  esac
  # mdfind matches names loosely; only real bundles matter.
  [ -x "$app/Contents/MacOS/Atlas" ] || continue
  echo "    $app  ($(stat -f '%Sm' "$app/Contents/MacOS/Atlas"))"
  STALE=1
done < <(mdfind -name "Atlas.app" 2>/dev/null | grep -v DerivedData || true)
[ "$STALE" -eq 0 ] && echo "    none"

echo "==> Installed $(stat -f '%Sm' "$DESTINATION/Contents/MacOS/Atlas")"
open "$DESTINATION"
