#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE_DIR="$ROOT_DIR/vendor/whisper.cpp"
OUTPUT_DIR="$ROOT_DIR/platforms/macos/Atlas/Resources/bin"
OUTPUT="$OUTPUT_DIR/whisper-cli"
STAMP="$ROOT_DIR/build/whisper-cli.commit"
EXPECTED_COMMIT="f049fff95a089aa9969deb009cdd4892b3e74916"
BUILD_RECIPE_VERSION="2"

test -f "$SOURCE_DIR/CMakeLists.txt"
ACTUAL_COMMIT="$(git -C "$SOURCE_DIR" rev-parse HEAD)"
if [[ "$ACTUAL_COMMIT" != "$EXPECTED_COMMIT" ]]; then
  echo "whisper.cpp must be pinned to $EXPECTED_COMMIT (found $ACTUAL_COMMIT)" >&2
  exit 1
fi

BUILD_ID="$ACTUAL_COMMIT:$BUILD_RECIPE_VERSION"
if [[ -x "$OUTPUT" && -f "$STAMP" && "$(tr -d '\n' < "$STAMP")" == "$BUILD_ID" ]]; then
  exit 0
fi

for ARCH in arm64 x86_64; do
  BUILD_DIR="$ROOT_DIR/build/whisper-$ARCH"
  cmake -S "$SOURCE_DIR" -B "$BUILD_DIR" \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_OSX_ARCHITECTURES="$ARCH" \
    -DBUILD_SHARED_LIBS=OFF \
    -DWHISPER_BUILD_TESTS=OFF \
    -DWHISPER_BUILD_EXAMPLES=ON \
    -DWHISPER_BUILD_SERVER=OFF \
    -DGGML_NATIVE=OFF
  cmake --build "$BUILD_DIR" --target whisper-cli --config Release --parallel
done

mkdir -p "$OUTPUT_DIR"
lipo -create \
  "$ROOT_DIR/build/whisper-arm64/bin/whisper-cli" \
  "$ROOT_DIR/build/whisper-x86_64/bin/whisper-cli" \
  -output "$OUTPUT"
chmod 755 "$OUTPUT"
printf '%s\n' "$BUILD_ID" > "$STAMP"
