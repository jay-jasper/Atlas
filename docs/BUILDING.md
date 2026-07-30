# Building Atlas

Atlas requires macOS 14 or newer and Xcode 16. Clone with submodules, or initialize
them before the first build:

```bash
git submodule update --init --recursive
```

The Rust UDL is the public API source of truth. After changing the UDL or Rust FFI implementation, run `./scripts/generate_uniffi_swift.sh`. Commit the generated Swift, C header, and module maps, but never commit `libatlas_ffi.a` or `libatlas_ffi_store.a`. Those universal static libraries are ignored build artifacts generated locally and by CI through `scripts/build_uniffi_static.sh`.

The Direct Release build embeds a universal `whisper-cli` built from the pinned
`vendor/whisper.cpp` submodule. Rebuild it explicitly with
`./scripts/build_whisper_cli.sh`; verified model packs are installed under Atlas'
Application Support `Resources` directory and are not committed.

Run `./scripts/install_local.sh` to build and install into `~/Applications`, replacing the copy that is there. Several `Atlas.app` copies otherwise accumulate — the `Debug` product, the `Direct Debug` product, and an installed one — all sharing a bundle id, so Spotlight and the Dock launch whichever LaunchServices prefers rather than the build you just made.

`Atlas Direct` is the supported release scheme. `Atlas Store` remains a
non-blocking compatibility build only. Run
`ruby platforms/macos/tools/configure_distributions.rb` if build configurations
need to be recreated.

Store builds link `atlas_ffi_store`. `scripts/build_release.sh` verifies the
distribution invariants.

The dedicated Settings window is available through `⌘,` and contains global
settings plus per-tool settings, permissions, resources, and diagnostics.

Run `./scripts/verify_tool_release.sh` for the complete Direct gate: Rust format,
Clippy, workspace tests, generated-file checks, Direct Debug tests, Direct Release
build, and fresh-profile startup smoke. `Cargo.lock` is committed so CI and
releases resolve identical dependencies.

Run `scripts/audit_dependencies.sh` for RustSec scanning. Its two explicit exceptions are Linux-only XCap build dependencies that are not compiled into either macOS architecture; the macOS dependency graph currently completes with no advisories or maintenance warnings.


Atlas has no JavaScript toolchain. The third-party plugin platform that required
one was removed on 2026-07-29; its final state is archived on the
`archive/third-party-plugins` branch.
