# Remove Third-Party Plugin Platform Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Archive the third-party plugin platform on a branch, then delete it from `main` — roughly 22,400 lines across Rust crates, the Swift plugin layer, the JavaScript packages, the FFI surface, and the plugin CLI.

**Architecture:** Deletion proceeds from the leaves inward: Swift consumers first (they are the only thing keeping the FFI symbols alive), then the JavaScript packages (no Rust depends on them), then the Rust crates and their FFI surface, then the generated bindings. Each task leaves the repository building and its test suites green.

**Tech Stack:** Rust (cargo workspace), Swift/SwiftUI (Xcode, two schemes), UniFFI bindings, pnpm workspace (removed by this plan).

## Global Constraints

- Both macOS schemes must pass: `Atlas Direct` / `Direct Debug` and `Atlas Store` / `Store Debug`.
- `cargo fmt --all --check`, `cargo clippy --workspace --all-targets`, and `cargo test --workspace` must stay clean. Two pre-existing clippy warnings in `crates/atlas-core/src/storage.rs` and `crates/atlas-core/src/search.rs` are unrelated and stay.
- Swift files are registered with `ruby platforms/macos/tools/add_launcher_files.rb` after any file is added or deleted. The script prunes stale references in both the `Atlas` and `AtlasTests` groups.
- UniFFI artifacts are regenerated only through `./scripts/generate_uniffi_swift.sh`. Never hand-edit `platforms/macos/Generated/AtlasFFI/`.
- `atlas-core`'s `features.rs` registry, `FeatureService`, and `FeatureStateStore` are retained — the next plan builds on them.
- Work on branch `refactor/remove-plugin-platform`, cut from `main`.

---

### Task 1: Archive the platform on a read-only branch

**Files:**
- No file changes. Git refs only.

**Interfaces:**
- Consumes: nothing.
- Produces: branch `archive/third-party-plugins` on `origin`, pointing at the last commit that contains the full plugin platform.

- [ ] **Step 1: Confirm the working tree is clean and on main**

Run: `git status --porcelain && git branch --show-current`
Expected: no output from the first command, `main` from the second.

- [ ] **Step 2: Create the archive branch at the current main**

```bash
git branch archive/third-party-plugins main
```

- [ ] **Step 3: Push it and verify**

```bash
git push -u origin archive/third-party-plugins
git log --oneline -1 origin/archive/third-party-plugins
```

Expected: the same SHA as `main`.

- [ ] **Step 4: Create the working branch**

```bash
git checkout -b refactor/remove-plugin-platform
```

---

### Task 2: Delete the Swift plugin layer and its tests

**Files:**
- Delete: `platforms/macos/Atlas/Plugins/` (15 files)
- Delete: `platforms/macos/Atlas/MainShell/MarketView.swift`
- Delete: `platforms/macos/AtlasTests/BlockKitNodeTests.swift`, `DynamicPluginViewTests.swift`, `PluginAIAdapterTests.swift`, `PluginAIJobStoreTests.swift`, `PluginDiagnosticsTests.swift`, `PluginFileSaveAdapterTests.swift`, `PluginImportBoundaryTests.swift`, `PluginPlatformServiceTests.swift`, `PluginSandboxTests.swift`, `PluginStorageAdapterTests.swift`, `PluginStoreTests.swift`, `RaycastPluginRuntimeTests.swift`
- Modify: `platforms/macos/Atlas/ContentView.swift` (lines 680-681, 761, 774-778, 890-910, 2917-2918)
- Modify: `platforms/macos/Atlas/AtlasApp.swift` (lines 21, 44-50, 61, 486, 577)
- Modify: `platforms/macos/Atlas/MainShell/PluginsTab.swift`

**Interfaces:**
- Consumes: nothing.
- Produces: a `PluginsTab` with two sidebar rows (`dashboard`, `commands`) and no `market` case; `ContentView` and `AtlasApp` free of `PluginPlatformService`, `PluginsService`, and `PluginCommandProvider`.

- [ ] **Step 1: Delete the Swift sources and tests**

```bash
git rm -r -q platforms/macos/Atlas/Plugins
git rm -q platforms/macos/Atlas/MainShell/MarketView.swift
git rm -q platforms/macos/AtlasTests/BlockKitNodeTests.swift \
  platforms/macos/AtlasTests/DynamicPluginViewTests.swift \
  platforms/macos/AtlasTests/PluginAIAdapterTests.swift \
  platforms/macos/AtlasTests/PluginAIJobStoreTests.swift \
  platforms/macos/AtlasTests/PluginDiagnosticsTests.swift \
  platforms/macos/AtlasTests/PluginFileSaveAdapterTests.swift \
  platforms/macos/AtlasTests/PluginImportBoundaryTests.swift \
  platforms/macos/AtlasTests/PluginPlatformServiceTests.swift \
  platforms/macos/AtlasTests/PluginSandboxTests.swift \
  platforms/macos/AtlasTests/PluginStorageAdapterTests.swift \
  platforms/macos/AtlasTests/PluginStoreTests.swift \
  platforms/macos/AtlasTests/RaycastPluginRuntimeTests.swift
```

- [ ] **Step 2: Strip the market case from PluginsTab**

In `platforms/macos/Atlas/MainShell/PluginsTab.swift`, delete the `case market` from the `Selection` enum, the `marketView` closure property, the sidebar row guarded by `#if !ATLAS_STORE`, and the `case .market:` arm of `detail`. The enum becomes:

```swift
    enum Selection: Hashable {
        case dashboard
        case commands
    }
```

- [ ] **Step 3: Unwire ContentView**

Delete these from `platforms/macos/Atlas/ContentView.swift`:

- the `@StateObject private var pluginsService = PluginsService()` and `@StateObject private var pluginPlatformService: PluginPlatformService` properties
- the `pluginPlatformService: PluginPlatformService? = nil` init parameter and the `_pluginPlatformService = StateObject(...)` assignment in `init`
- the `marketView:` argument passed to `PluginsTab(...)`
- the `PluginsPanel` branch, leaving:

```swift
            if isFeatureEnabled(.plugins) {
            }
```

which is then deleted entirely along with its `if` statement.

- [ ] **Step 4: Unwire AtlasApp**

Delete from `platforms/macos/Atlas/AtlasApp.swift`: the `let pluginPlatformService: PluginPlatformService` property, its construction in `init`, the two call sites passing it onward, the `pluginPlatformService: PluginPlatformService? = nil` parameter, and:

```swift
        let pluginCommandProvider = pluginPlatformService.map { PluginCommandProvider(service: $0) }
```

together with the `pluginCommandProvider` entry in the `providers` array (it is appended with `compactMap` or similar — remove the element and any now-unused optional flattening).

- [ ] **Step 5: Re-register files and build**

```bash
ruby platforms/macos/tools/add_launcher_files.rb
cd platforms/macos && xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" build 2>&1 | grep -E "^/.*error:|BUILD SUCCEEDED|BUILD FAILED"
```

Expected: `** BUILD SUCCEEDED **`. Any `cannot find 'X' in scope` error names a leftover reference — delete it and rebuild.

- [ ] **Step 6: Run both suites**

```bash
cd platforms/macos
xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" test 2>&1 | grep -E "Executed [0-9]+ tests, with|TEST SUCCEEDED|TEST FAILED"
xcodebuild -project Atlas.xcodeproj -scheme "Atlas Store" -configuration "Store Debug" test 2>&1 | grep -E "Executed [0-9]+ tests, with|TEST SUCCEEDED|TEST FAILED"
```

Expected: `** TEST SUCCEEDED **` from both, with roughly 200 fewer tests than before.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "refactor(macos): delete the Swift plugin layer"
```

---

### Task 3: Delete the JavaScript packages and the pnpm workspace

**Files:**
- Delete: `packages/atlas-api/`, `packages/atlas-raycast-compat/`, `packages/atlas-react-renderer/`
- Delete: `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`
- Delete: `scripts/test_raycast_compat.sh`
- Modify: `docs/BUILDING.md`

**Interfaces:**
- Consumes: nothing.
- Produces: a repository with no JavaScript toolchain.

- [ ] **Step 1: Delete the packages and workspace files**

```bash
git rm -r -q packages
git rm -q package.json pnpm-workspace.yaml pnpm-lock.yaml
git rm -q scripts/test_raycast_compat.sh
rm -rf node_modules
```

- [ ] **Step 2: Rewrite the JavaScript section of docs/BUILDING.md**

Replace the block that begins `Install the locked JavaScript workspace before Rust plugin-builder tests:` and the fenced command block plus the two paragraphs about the Raycast corpus with:

```markdown
Atlas has no JavaScript toolchain. The third-party plugin platform that required
one was removed on 2026-07-29; its final state is archived on the
`archive/third-party-plugins` branch.
```

- [ ] **Step 3: Verify nothing references the removed scripts**

Run: `grep -rn "pnpm\|atlas-api\|raycast-compat" --include="*.md" --include="*.sh" --include="*.yml" --include="*.yaml" . | grep -v "^./docs/superpowers/\|node_modules"`
Expected: no output.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "refactor: remove the JavaScript plugin SDK and workspace"
```

---

### Task 4: Delete the Rust plugin crates and the plugin CLI

**Files:**
- Delete: `crates/atlas-plugin-host/`, `crates/atlas-plugin-builder/`, `crates/atlas-plugin-js/`, `crates/atlas-plugin-package/`, `crates/atlas-plugin-protocol/`, `crates/atlas-plugin-runner/`, `crates/atlas-ui-schema/`, `crates/atlas-module-loader/`, `crates/atlas-module-sdk/`
- Delete: `tools/atlas-plugin/`
- Modify: `Cargo.toml` (workspace members)
- Modify: `crates/atlas-core/Cargo.toml`, `crates/atlas-core/src/lib.rs`
- Modify: `crates/atlas-ffi/Cargo.toml`

**Interfaces:**
- Consumes: nothing.
- Produces: a nine-crate workspace: `atlas-ai`, `atlas-core`, `atlas-ffi`, plus the two `tools/` members.

- [ ] **Step 1: Delete the crates**

```bash
git rm -r -q crates/atlas-plugin-host crates/atlas-plugin-builder crates/atlas-plugin-js \
  crates/atlas-plugin-package crates/atlas-plugin-protocol crates/atlas-plugin-runner \
  crates/atlas-ui-schema crates/atlas-module-loader crates/atlas-module-sdk tools/atlas-plugin
```

- [ ] **Step 2: Trim the workspace members**

`Cargo.toml` becomes:

```toml
[workspace]
members = [
    "crates/atlas-ai",
    "crates/atlas-core",
    "crates/atlas-ffi",
    "tools/uniffi-swift-bindgen",
]
resolver = "2"
```

- [ ] **Step 3: Drop the dynamic-modules feature from atlas-core**

In `crates/atlas-core/Cargo.toml`, delete the `[features]` block and the `atlas-module-loader` dependency line. In `crates/atlas-core/src/lib.rs`, delete any `#[cfg(feature = "dynamic-modules")]` module declarations and re-exports.

- [ ] **Step 4: Drop the executable-plugins feature from atlas-ffi**

In `crates/atlas-ffi/Cargo.toml`, delete the `[features]` block and every `atlas-plugin-*` and `atlas-ui-schema` dependency.

- [ ] **Step 5: Check what breaks**

Run: `cargo check --workspace --all-targets 2>&1 | grep -E "^error" | head -20`
Expected: errors only in `crates/atlas-ffi/src/lib.rs`, naming the plugin functions removed in Task 5.

- [ ] **Step 6: Commit the crate deletion together with Task 5**

Do not commit yet — the workspace does not build until the FFI surface is gone.

---

### Task 5: Strip the plugin surface from the FFI crate

**Files:**
- Modify: `crates/atlas-ffi/src/atlas.udl`
- Modify: `crates/atlas-ffi/src/lib.rs`

**Interfaces:**
- Consumes: the crate deletions from Task 4.
- Produces: a UDL with no `plugin_*` functions and no plugin dictionaries; a `lib.rs` that compiles against `atlas-ai` and `atlas-core` only.

- [ ] **Step 1: Enumerate the plugin surface in the UDL**

Run: `grep -n "plugin\|Plugin" crates/atlas-ffi/src/atlas.udl`
Expected: 44 lines. Every one is deleted in the next step, including the dictionaries (`PluginInstallPreview`, `PluginStageResult`, `PluginStatusRecord`, `PluginCapabilityGrant`, `PluginHostEvent`, `PluginDiagnosticRecord`, and any enum they reference) and the `PluginPlatformCallback` callback interface.

- [ ] **Step 2: Delete them from the UDL**

Remove every declaration found in Step 1 from `crates/atlas-ffi/src/atlas.udl`. Verify:

Run: `grep -ci "plugin" crates/atlas-ffi/src/atlas.udl`
Expected: `0`

- [ ] **Step 3: Delete the matching Rust implementations**

In `crates/atlas-ffi/src/lib.rs`, delete every `#[cfg(feature = "executable-plugins")]` item, the plugin statics (`PLUGIN_STORAGE`, `PLUGIN_STORAGE_ROOT`, and their `Lazy`/`OnceLock` declarations), the plugin dictionaries and their `From` conversions, the callback bridge, and the `executable_plugins_unavailable()` helper. Verify:

Run: `grep -ci "plugin" crates/atlas-ffi/src/lib.rs`
Expected: `0`

- [ ] **Step 4: Build and test the workspace**

```bash
cargo fmt --all
cargo check --workspace --all-targets 2>&1 | grep -E "^error" | head
cargo test --workspace 2>&1 | grep -E "^error|test result: FAILED|panicked" | head
```

Expected: no output from either grep.

- [ ] **Step 5: Commit crates plus FFI together**

```bash
git add -A
git commit -m "refactor(rust): delete the plugin crates and their FFI surface"
```

---

### Task 6: Regenerate bindings and finish the removal

**Files:**
- Modify: `platforms/macos/Generated/AtlasFFI/atlas.swift`, `atlasFFI.h`
- Modify: `platforms/macos/Atlas/DistributionChannel.swift`
- Modify: `docs/superpowers/specs/2026-07-23-plugin-platform-p0-foundation-design.md`, `2026-07-20-js-plugin-track-and-cross-platform-ui.md`, `2026-05-24-plugin-system-design.md`

**Interfaces:**
- Consumes: the FFI surface from Task 5.
- Produces: generated bindings with no plugin symbols; a `DistributionPolicy` without `allowsExecutablePlugins`.

- [ ] **Step 1: Regenerate the UniFFI artifacts**

```bash
./scripts/generate_uniffi_swift.sh
```

Expected: `Generated UniFFI Swift artifacts in .../Generated/AtlasFFI`. This rebuilds both universal static libraries and takes several minutes.

- [ ] **Step 2: Verify the bindings dropped the plugin symbols**

Run: `grep -ci "plugin" platforms/macos/Generated/AtlasFFI/atlas.swift`
Expected: `0`

- [ ] **Step 3: Remove allowsExecutablePlugins**

In `platforms/macos/Atlas/DistributionChannel.swift`, delete the `allowsExecutablePlugins` property. Then check for callers:

Run: `grep -rn "allowsExecutablePlugins" platforms/macos/Atlas --include="*.swift"`
Expected: no output. If any remain, delete the branch that uses it, keeping the non-plugin path.

- [ ] **Step 4: Mark the plugin specs superseded**

Insert immediately after the `# ` title line of each of the three spec files:

```markdown
> **Superseded 2026-07-29.** The third-party plugin platform was removed from
> Atlas. Its final state is archived on the `archive/third-party-plugins`
> branch. This document is kept as a design record only.
```

- [ ] **Step 5: Full verification**

```bash
cargo fmt --all --check && echo FMT_OK
cargo test --workspace 2>&1 | grep -cE "test result: ok"
ruby platforms/macos/tools/add_launcher_files.rb
cd platforms/macos
xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" test 2>&1 | grep -E "TEST SUCCEEDED|TEST FAILED"
xcodebuild -project Atlas.xcodeproj -scheme "Atlas Store" -configuration "Store Debug" test 2>&1 | grep -E "TEST SUCCEEDED|TEST FAILED"
```

Expected: `FMT_OK`, a non-zero count of passing Rust suites, and `** TEST SUCCEEDED **` twice.

- [ ] **Step 6: Commit and merge**

```bash
git add -A
git commit -m "refactor: regenerate bindings and retire the plugin distribution policy"
git checkout main
git merge --ff-only refactor/remove-plugin-platform
git branch -d refactor/remove-plugin-platform
```
