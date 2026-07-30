#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo run -p tool-catalog-gen -- check --manifest config/tools.toml --repo-root .
./scripts/generate_uniffi_swift.sh
git diff --exit-code -- \
  crates/atlas-core/src/generated_features.rs \
  platforms/macos/Atlas/Tools/GeneratedToolCatalog.swift \
  platforms/macos/Atlas/Resources/Localizable.xcstrings \
  platforms/macos/Generated
xcodebuild test \
  -project platforms/macos/Atlas.xcodeproj \
  -scheme "Atlas Direct" \
  -configuration "Direct Debug" \
  -destination "platform=macOS" \
  CODE_SIGNING_ALLOWED=NO
xcodebuild build \
  -project platforms/macos/Atlas.xcodeproj \
  -scheme "Atlas Direct" \
  -configuration "Direct Release" \
  -destination "generic/platform=macOS" \
  CODE_SIGNING_ALLOWED=NO
./scripts/smoke_test_fresh_profile.sh
