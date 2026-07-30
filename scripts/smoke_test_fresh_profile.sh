#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/atlas-smoke.XXXXXX")"
DERIVED_DATA="$TEMP_DIR/DerivedData"
PROFILE_HOME="$TEMP_DIR/home"
MARKER="$TEMP_DIR/ready"
STDERR_LOG="$TEMP_DIR/stderr.log"
STDOUT_LOG="$TEMP_DIR/stdout.log"

cleanup() {
  if [[ -n "${APP_PID:-}" ]] && kill -0 "$APP_PID" 2>/dev/null; then
    kill "$APP_PID" 2>/dev/null || true
  fi
  rm -rf "$TEMP_DIR"
}
trap cleanup EXIT

mkdir -p "$PROFILE_HOME"
xcodebuild build \
  -project "$ROOT_DIR/platforms/macos/Atlas.xcodeproj" \
  -scheme "Atlas Direct" \
  -configuration "Direct Release" \
  -destination "generic/platform=macOS" \
  -derivedDataPath "$DERIVED_DATA" \
  CODE_SIGNING_ALLOWED=NO \
  SWIFT_TREAT_WARNINGS_AS_ERRORS=YES \
  GCC_TREAT_WARNINGS_AS_ERRORS=YES

ATLAS_BINARY="$DERIVED_DATA/Build/Products/Direct Release/Atlas.app/Contents/MacOS/Atlas"
if [[ ! -x "$ATLAS_BINARY" ]]; then
  echo "Fresh-profile smoke binary is missing: $ATLAS_BINARY" >&2
  exit 1
fi

HOME="$PROFILE_HOME" \
ATLAS_STARTUP_SMOKE_OUTPUT="$MARKER" \
"$ATLAS_BINARY" >"$STDOUT_LOG" 2>"$STDERR_LOG" &
APP_PID=$!

for _ in {1..200}; do
  if [[ -f "$MARKER" ]] && [[ "$(tr -d '\r\n' < "$MARKER")" == "ready" ]]; then
    break
  fi
  if ! kill -0 "$APP_PID" 2>/dev/null; then
    break
  fi
  sleep 0.1
done

wait "$APP_PID" || true
unset APP_PID

if [[ ! -f "$MARKER" ]] || [[ "$(tr -d '\r\n' < "$MARKER")" != "ready" ]]; then
  echo "Fresh-profile startup did not become ready within 20 seconds." >&2
  sed -n '1,120p' "$STDERR_LOG" >&2
  exit 1
fi

if grep -Eiq 'fatal|crash|permission prompt' "$STDERR_LOG"; then
  echo "Fresh-profile startup emitted a blocked error." >&2
  sed -n '1,120p' "$STDERR_LOG" >&2
  exit 1
fi

echo "Fresh-profile startup smoke passed."
