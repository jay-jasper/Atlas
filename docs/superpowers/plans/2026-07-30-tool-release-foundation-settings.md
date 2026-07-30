# Tool Release Foundation and Settings UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the shared release foundation and hybrid settings UI from the approved spec, remove the defunct Plugins tool, and make Monitoring, Screenshot, and Transcription release-ready reference integrations.

**Architecture:** `config/tools.toml` becomes the language-neutral source for tool metadata, localization, release status, and resource declarations; a Rust generator emits the Rust registry, Swift module/catalog declarations, and String Catalog. A process-wide `ToolPlatform` owns lifecycle, settings, permissions, resources, diagnostics, and three pilot runtimes, while SwiftUI subscribes to immutable snapshots.

**Tech Stack:** Rust 2021, serde/toml, Swift 5.10, SwiftUI, XCTest, UniFFI, CryptoKit, Security/Keychain, URLSession, whisper.cpp v1.9.1, Xcode 16, macOS 14+.

## Global Constraints

- Target Atlas Direct only; do not add new App Store behavior or make Store compatibility a release claim.
- Raise the supported operating-system floor to macOS 14.0.
- Support Simplified Chinese and English through localization keys; new user-facing strings must not be hard-coded in SwiftUI.
- A tool may be configured after installation while disabled; installation must not request permissions, download resources, or start services.
- Old development-preview tool settings may reset; no migration from the old per-tool `UserDefaults` formats is required.
- Store ordinary tool settings under `Application Support/Atlas/Settings/<tool-id>.json`; store secrets only in Keychain services prefixed `ai.atlas.`.
- Download large resources on demand over HTTPS, verify a pinned SHA-256 digest, stage them outside the final path, and move atomically only after verification.
- Hardware integration is covered by deterministic adapter tests; real-device testing is not a release gate.
- Production catalog visibility is limited to `releaseReady`; Debug builds may show lower readiness states through Diagnostics.
- Keep Calculator, JSON, Regex, and encoding commands in Launcher; do not register them as installable tools.
- Preserve user data on uninstall unless the user explicitly selects data deletion.
- Run file, network, hashing, recursive scan, external process, and model work off the main thread.
- Follow TDD, run the focused test before and after every implementation, and commit each task independently.

---

## File and Responsibility Map

| Path | Responsibility |
|---|---|
| `config/tools.toml` | Canonical tool, localization, resource, permission, edition, and readiness data |
| `tools/tool-catalog-gen/` | Parse/validate the manifest and generate Rust, Swift, String Catalog, and readiness output |
| `crates/atlas-core/src/generated_features.rs` | Generated feature IDs and edition requirements |
| `platforms/macos/Atlas/Tools/GeneratedToolCatalog.swift` | Generated `AtlasModule`, `ToolSection`, and catalog declarations |
| `platforms/macos/Atlas/Resources/Localizable.xcstrings` | Generated Chinese/English tool metadata plus hand-maintained settings copy |
| `platforms/macos/Atlas/Tools/ToolManifest.swift` | Hand-written manifest value types and localization accessors |
| `platforms/macos/Atlas/Tools/ToolErrors.swift` | Stable error taxonomy, recovery destinations, and redaction |
| `platforms/macos/Atlas/Tools/ToolDiagnostics.swift` | Diagnostic issue/snapshot models and aggregation |
| `platforms/macos/Atlas/Tools/ToolSettingsStore.swift` | Versioned JSON settings envelopes, atomic writes, corruption recovery |
| `platforms/macos/Atlas/Tools/ToolSecretStore.swift` | Generic scoped Keychain access |
| `platforms/macos/Atlas/Tools/ToolPermissionCenter.swift` | Injectable permission status/request adapter |
| `platforms/macos/Atlas/Tools/ResourcePackManager.swift` | Download, cancellation, streaming hash verification, install, update, delete |
| `platforms/macos/Atlas/Tools/ToolRuntimeRegistry.swift` | Type-erased runtime and settings registrations |
| `platforms/macos/Atlas/Tools/ToolLifecycleCoordinator.swift` | Install/configure/enable/disable/uninstall state machine |
| `platforms/macos/Atlas/Tools/ToolPlatform.swift` | Process-wide composition root and observable snapshots |
| `platforms/macos/Atlas/Settings/` | Dedicated settings window, navigation, search, and global sections |
| `platforms/macos/Atlas/Tools/Pilots/` | Monitoring, Screenshot, and Transcription runtime/settings adapters |
| `docs/release/tool-readiness-matrix.md` | Generated and reviewed evidence matrix for every retained tool |
| `scripts/verify_tool_release.sh` | Direct release gate, generated-file check, localization check, and smoke test |

---

### Task 1: Establish the macOS 14 Floor and Recursive Source Registration

**Files:**
- Modify: `platforms/macos/Atlas.xcodeproj/project.pbxproj`
- Modify: `platforms/macos/tools/add_launcher_files.rb`
- Modify: `platforms/macos/tools/xcode_add.rb`
- Create: `platforms/macos/Atlas/Resources/Localizable.xcstrings`
- Test: `platforms/macos/tools/test_source_registration.rb`

**Interfaces:**
- Produces: idempotent recursive registration for Swift sources under `Atlas/Tools`, `Atlas/Settings`, and resources under `Atlas/Resources`.

- [ ] **Step 1: Write the failing registration test**

```ruby
require "tmpdir"
require "fileutils"
require "xcodeproj"

project_path = File.expand_path("../Atlas.xcodeproj", __dir__)
project = Xcodeproj::Project.open(project_path)

abort "macOS floor is not 14.0" unless project.build_configurations.all? {
  |configuration| configuration.build_settings["MACOSX_DEPLOYMENT_TARGET"] == "14.0"
}

atlas = project.targets.fetch(project.targets.index { |target| target.name == "Atlas" })
resources = atlas.resources_build_phase.files_references.map(&:path)
abort "Localizable.xcstrings is not registered" unless resources.include?("Localizable.xcstrings")
```

- [ ] **Step 2: Run the test and confirm the baseline failure**

Run: `ruby platforms/macos/tools/test_source_registration.rb`

Expected: exit 1 with `macOS floor is not 14.0`.

- [ ] **Step 3: Raise every project deployment target**

Change every `MACOSX_DEPLOYMENT_TARGET = 13.0;` in the project file to:

```text
MACOSX_DEPLOYMENT_TARGET = 14.0;
```

- [ ] **Step 4: Make registration recursive and resource-aware**

Add these helpers to `add_launcher_files.rb` and use them for `Tools`, `Settings`, and `Resources`:

```ruby
def add_source_tree(parent, target, root, relative_path)
  group = relative_path.split("/").reduce(parent) do |current, segment|
    current[segment] || current.new_group(segment, segment)
  end
  Dir.glob(File.join(root, relative_path, "**", "*.swift")).sort.each do |path|
    relative = path.delete_prefix(File.join(root, relative_path) + "/")
    add_file(group, target, relative)
  end
end

def add_resource(group, target, filename)
  reference = group.files.find { |file| file.path == filename } || group.new_reference(filename)
  target.resources_build_phase.add_file_reference(reference) unless
    target.resources_build_phase.files_references.include?(reference)
end
```

Create `Atlas/Resources/Localizable.xcstrings` as a valid empty String Catalog (`sourceLanguage` `en`, empty `strings`, version `1.0`) before running registration, then register it. Extend `xcode_add.rb` so `resource` selects `resources_build_phase` instead of `source_build_phase`.

- [ ] **Step 5: Run the focused gate**

Run:

```bash
ruby platforms/macos/tools/add_launcher_files.rb
ruby platforms/macos/tools/test_source_registration.rb
xcodebuild build -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -destination 'platform=macOS' CODE_SIGNING_ALLOWED=NO
```

Expected: registration test exits 0 and Xcode reports `BUILD SUCCEEDED`.

- [ ] **Step 6: Commit**

```bash
git add platforms/macos/Atlas.xcodeproj/project.pbxproj platforms/macos/tools platforms/macos/Atlas/Resources/Localizable.xcstrings
git commit -m "build(macos): require macOS 14 and register settings resources"
```

---

### Task 2: Create and Validate the Canonical Tool Manifest

**Files:**
- Create: `config/tools.toml`
- Create: `tools/tool-catalog-gen/Cargo.toml`
- Create: `tools/tool-catalog-gen/src/lib.rs`
- Create: `tools/tool-catalog-gen/src/main.rs`
- Modify: `Cargo.toml`
- Modify: `Cargo.lock`
- Test: `tools/tool-catalog-gen/src/lib.rs`

**Interfaces:**
- Produces: `Manifest`, `ToolRecord`, `ResourceRecord`, `Readiness`, `validate(&Manifest) -> Result<(), Vec<String>>`.
- Tool IDs after removal: 61 IDs; `plugins` must not exist.

- [ ] **Step 1: Add parser validation tests**

```rust
#[test]
fn rejects_duplicate_ids_and_unsafe_locations() {
    let input = r#"
manifest_version = 1

[[tool]]
id = "screenshot"
swift_case = "screenshot"
title_key = "tool.screenshot.title"
title_zh = "截图"
title_en = "Screenshot"
summary_key = "tool.screenshot.summary"
summary_zh = "截图"
summary_en = "Capture"
category = "captureRecording"
icon = "camera"
edition = "free"
min_macos = "14.0"
readiness = "functional"
settings_locations = ["directory:../escape"]

[[tool]]
id = "screenshot"
swift_case = "screenshot"
title_key = "tool.screenshot.title"
title_zh = "截图"
title_en = "Screenshot"
summary_key = "tool.screenshot.summary"
summary_zh = "截图"
summary_en = "Capture"
category = "captureRecording"
icon = "camera"
edition = "free"
min_macos = "14.0"
readiness = "functional"
"#;
    let manifest: Manifest = toml::from_str(input).unwrap();
    let errors = validate(&manifest).unwrap_err().join("\n");
    assert!(errors.contains("duplicate tool id: screenshot"));
    assert!(errors.contains("unsafe relative path: ../escape"));
}

#[test]
fn production_manifest_has_no_plugins_tool() {
    let manifest = load_manifest("../../config/tools.toml").unwrap();
    assert!(!manifest.tools.iter().any(|tool| tool.id == "plugins"));
    assert_eq!(manifest.tools.len(), 61);
}
```

- [ ] **Step 2: Run and verify failure**

Run: `cargo test -p tool-catalog-gen`

Expected: Cargo cannot find package `tool-catalog-gen`.

- [ ] **Step 3: Define the manifest types and validation**

Use serde with these exact fields:

```rust
#[derive(Debug, Clone, Deserialize)]
pub struct Manifest {
    pub manifest_version: u32,
    #[serde(default)]
    pub resources: Vec<ResourceRecord>,
    #[serde(rename = "tool")]
    pub tools: Vec<ToolRecord>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ToolRecord {
    pub id: String,
    pub swift_case: String,
    pub title_key: String,
    pub title_zh: String,
    pub title_en: String,
    pub summary_key: String,
    pub summary_zh: String,
    pub summary_en: String,
    pub category: String,
    pub icon: String,
    pub edition: String,
    pub min_macos: String,
    pub readiness: Readiness,
    pub runtime_binding: Option<String>,
    pub settings_binding: Option<String>,
    #[serde(default)]
    pub permissions: Vec<String>,
    pub settings_section: Option<String>,
    #[serde(default)]
    pub resources: Vec<String>,
    #[serde(default)]
    pub settings_locations: Vec<String>,
    #[serde(default)]
    pub data_locations: Vec<String>,
    pub known_limitations_key: Option<String>,
    pub known_limitations_zh: Option<String>,
    pub known_limitations_en: Option<String>,
    #[serde(default)]
    pub evidence: EvidenceRecord,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct EvidenceRecord {
    pub production: String,
    pub core_workflow: String,
    pub settings: String,
    pub permissions: String,
    pub resources: String,
    pub background_work: String,
    pub errors: String,
    pub localization: String,
    pub tests: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Readiness {
    Draft,
    Functional,
    ReleaseCandidate,
    ReleaseReady,
}
```

Validation must reject duplicate IDs, duplicate Swift cases, missing bilingual text, non-HTTPS resource URLs, non-64-character lowercase SHA-256 values, absolute/traversing paths, foreign Keychain services, missing resource references, and `releaseReady` tools without both `runtime_binding` and `settings_binding`. Evidence uses `repository/path#symbol-or-suite`, `NotRequired:<reason>` for a genuinely inapplicable dimension, or `Missing`; validation treats empty values as `Missing`, verifies that every repository path exists, requires a non-empty reason for `NotRequired`, and rejects any status above `draft` when a required evidence field is missing.

- [ ] **Step 4: Populate all retained tool records**

Transcribe every existing title, summary, category, icon, edition, settings section, permission, settings/data location, and known limitation from `OfficialToolCatalog.swift`, `AtlasModule.swift`, and `ToolSection.swift`. For each evidence field, record the concrete current implementation or test as `repository/path#symbol-or-suite`, `NotRequired:<reason>` when that dimension does not apply, or `Missing` when the repository has no evidence. The manifest must contain exactly these sorted IDs:

```text
ai-load-monitor alt-tab app-audio app-cleaner aspect-guide audio-hub
audio-meter audio-recording automation battery-health bluetooth-battery
browser-router calendar chapter-marker clipboard color-picker color-sampler
ddc-control disk-usage drag-shelf env-manager flow-inbox fn-key gif-processing
hosts keyboard-display keyboard-sounds lan-transfer live-caption monitoring
network-monitor noise-gate notch now-playing obs-control packet-monitor pomodoro
privacy proxy quick-switches recording-editor recording-indicator rss
scene-system scratchpad screenshot scripting scroll-smoothing skills
sound-feedback subtitles system-utilities teleprompter text-expansion tokenbar
totp transcription translation watermark web-wallpaper window-manager
```

Set Monitoring, Screenshot, and Transcription to `releaseCandidate`; set retained tools with a real vertical slice to `functional`; set entries whose production provider always fails to `draft`. Add the five Whisper resources in Task 8, not in this task.

- [ ] **Step 5: Run parser tests**

Run: `cargo test -p tool-catalog-gen`

Expected: all generator unit tests pass and the manifest count is 61.

- [ ] **Step 6: Commit**

```bash
git add Cargo.toml Cargo.lock config/tools.toml tools/tool-catalog-gen
git commit -m "feat(tools): add canonical tool manifest"
```

---

### Task 3: Generate and Consume Rust, Swift, and Localization Artifacts

**Files:**
- Modify: `tools/tool-catalog-gen/src/lib.rs`
- Modify: `tools/tool-catalog-gen/src/main.rs`
- Create: `crates/atlas-core/src/generated_features.rs`
- Modify: `crates/atlas-core/src/features.rs`
- Create: `platforms/macos/Atlas/Tools/ToolManifest.swift`
- Create: `platforms/macos/Atlas/Tools/GeneratedToolCatalog.swift`
- Create: `platforms/macos/Atlas/Tools/GeneratedResourceCatalog.swift`
- Modify: `platforms/macos/Atlas/AtlasModule.swift`
- Modify: `platforms/macos/Atlas/Tools/OfficialToolCatalog.swift`
- Modify: `platforms/macos/Atlas/Tools/ToolSection.swift`
- Create: `platforms/macos/Atlas/Resources/Localizable.xcstrings`
- Modify: `platforms/macos/AtlasTests/ToolCatalogTests.swift`

**Interfaces:**
- Produces: `FEATURE_DEFINITIONS: &[FeatureDefinition]`, generated `AtlasModule`, generated `ToolSection`, `OfficialToolCatalog.all`, `OfficialToolCatalog.releaseTools`, and `GeneratedResourceCatalog.all`.

- [ ] **Step 1: Add failing generator and catalog assertions**

Add to `ToolCatalogTests.swift`:

```swift
func testGeneratedCatalogMatchesTheRustRegistryAndHasNoPlugins() throws {
    let rust = Set(try AtlasBridge.listFeatures().map(\.name))
    let swift = Set(OfficialToolCatalog.all.map(\.id))
    XCTAssertEqual(swift, rust)
    XCTAssertNil(AtlasModule(rawValue: "plugins"))
    XCTAssertEqual(swift.count, 61)
}

func testEveryReleaseToolHasBilingualMetadata() {
    for tool in OfficialToolCatalog.releaseTools {
        XCTAssertNotEqual(tool.localizedTitle(locale: Locale(identifier: "zh-Hans")),
                          tool.localizedTitle(locale: Locale(identifier: "en")))
        XCTAssertFalse(tool.localizedSummary(locale: Locale(identifier: "zh-Hans")).isEmpty)
        XCTAssertFalse(tool.localizedSummary(locale: Locale(identifier: "en")).isEmpty)
    }
}
```

- [ ] **Step 2: Run and verify failure**

Run:

```bash
cargo run -p tool-catalog-gen -- --check
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolCatalogTests CODE_SIGNING_ALLOWED=NO
```

Expected: generator rejects missing output arguments and Swift fails on `releaseTools`.

- [ ] **Step 3: Implement deterministic generation**

The CLI accepts:

```text
tool-catalog-gen generate --manifest config/tools.toml --repo-root .
tool-catalog-gen check --manifest config/tools.toml --repo-root .
```

Generate to temporary strings first, normalize line endings to `\n`, then either atomically write or compare these outputs in `check` mode: `generated_features.rs`, `AtlasModule.swift`, `GeneratedToolCatalog.swift`, `GeneratedResourceCatalog.swift`, `ToolSection.swift`, and `Localizable.xcstrings`. For the String Catalog, replace and sort only `tool.*` keys while preserving every hand-maintained non-tool key. Rust output must use:

```rust
#[derive(Debug, Clone, Copy)]
pub struct FeatureDefinition {
    pub id: &'static str,
    pub required_edition: Edition,
}

pub const FEATURE_DEFINITIONS: &[FeatureDefinition] = &[
    FeatureDefinition { id: "monitoring", required_edition: Edition::Free },
];
```

`FeatureManager::new()` becomes an iterator over `FEATURE_DEFINITIONS`, and `required_edition()` looks up the generated definition. Replace the hard-coded sorted-name test with `FEATURE_DEFINITIONS` sorted IDs.

- [ ] **Step 4: Define hand-written Swift value types**

`ToolManifest.swift` owns the stable API consumed by generated code:

```swift
enum ToolReadiness: String, Codable, CaseIterable {
    case draft
    case functional
    case releaseCandidate
    case releaseReady
}

struct OfficialTool: Identifiable {
    let module: AtlasModule
    let titleKey: String
    let summaryKey: String
    let category: ShellToolGroup
    let icon: String
    let permissions: [ToolPermission]
    let settingsSection: ToolSection?
    let resourceIDs: [String]
    let settingsLocations: [ToolDataLocation]
    let dataLocations: [ToolDataLocation]
    let readiness: ToolReadiness
    let knownLimitationsKey: String?

    var id: String { module.rawValue }
    var title: String { String(localized: String.LocalizationValue(titleKey)) }
    var summary: String { String(localized: String.LocalizationValue(summaryKey)) }

    func localizedTitle(locale: Locale) -> String {
        String(localized: String.LocalizationValue(titleKey), bundle: .main, locale: locale)
    }

    func localizedSummary(locale: Locale) -> String {
        String(localized: String.LocalizationValue(summaryKey), bundle: .main, locale: locale)
    }
}
```

Generated Swift replaces the bodies of `AtlasModule.swift`, `OfficialToolCatalog.swift`, and the enum/mapping portion of `ToolSection.swift`; keep custom `ToolSection.tabs` in a hand-written extension.

- [ ] **Step 5: Generate, register, and run all focused tests**

Run:

```bash
cargo run -p tool-catalog-gen -- generate --manifest config/tools.toml --repo-root .
ruby platforms/macos/tools/add_launcher_files.rb
cargo test -p atlas-core -p tool-catalog-gen
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolCatalogTests CODE_SIGNING_ALLOWED=NO
cargo run -p tool-catalog-gen -- check --manifest config/tools.toml --repo-root .
```

Expected: all tests pass and check mode reports no differences.

- [ ] **Step 6: Commit**

```bash
git add config tools crates/atlas-core platforms/macos/Atlas platforms/macos/AtlasTests platforms/macos/Atlas.xcodeproj Cargo.lock
git commit -m "feat(tools): generate registries and localizations from manifest"
```

---

### Task 4: Add the Reviewed Readiness Matrix and Production Visibility

**Files:**
- Create: `docs/release/tool-readiness-matrix.md`
- Modify: `tools/tool-catalog-gen/src/lib.rs`
- Modify: `platforms/macos/Atlas/Tools/ToolStoreView.swift`
- Modify: `platforms/macos/Atlas/Tools/ToolStoreFilter.swift`
- Modify: `platforms/macos/AtlasTests/ToolStoreFilterTests.swift`
- Modify: `platforms/macos/AtlasTests/ToolCatalogTests.swift`

**Interfaces:**
- Produces: `ToolCatalogAudience.debug` and `.release`; generated matrix rows with source/test evidence.

- [ ] **Step 1: Write visibility tests**

```swift
func testReleaseAudienceOnlyReturnsReleaseReadyTools() {
    let tools = OfficialToolCatalog.tools(for: .release)
    XCTAssertTrue(tools.isEmpty, "Pilots are promoted only after their contracts pass")
    XCTAssertTrue(tools.allSatisfy { $0.readiness == .releaseReady })
}

func testDebugAudienceReturnsEveryRetainedTool() {
    XCTAssertEqual(OfficialToolCatalog.tools(for: .debug).count, 61)
}
```

- [ ] **Step 2: Run and verify failure**

Run: `xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolStoreFilterTests CODE_SIGNING_ALLOWED=NO`

Expected: compilation fails because `ToolCatalogAudience` does not exist.

- [ ] **Step 3: Generate the matrix and expose audience filtering**

Add:

```swift
enum ToolCatalogAudience {
    case debug
    case release
}

extension OfficialToolCatalog {
    static func tools(for audience: ToolCatalogAudience) -> [OfficialTool] {
        switch audience {
        case .debug: all
        case .release: all.filter { $0.readiness == .releaseReady }
        }
    }
}
```

The generator writes one matrix row per tool with these columns:

```text
Tool | Status | Production implementation | Core workflow | Settings
Permissions | Resources | Background work | Errors | Localization
Tests | Known limitations
```

Every evidence cell contains a real repository path and symbol/test suite name, or a reviewed `NotRequired:<reason>`. A missing evidence cell is written as `Missing` and forces status `draft`; it is never emitted as a blank field.

- [ ] **Step 4: Filter the production store**

`ToolStoreView` receives an `audience` argument. Atlas Direct Release passes `.release`; Debug passes `.debug` using:

```swift
#if DEBUG
private let toolCatalogAudience: ToolCatalogAudience = .debug
#else
private let toolCatalogAudience: ToolCatalogAudience = .release
#endif
```

The installed count is computed from the selected audience, so hidden tools do not inflate release totals.

- [ ] **Step 5: Run and commit**

Run:

```bash
cargo run -p tool-catalog-gen -- generate --manifest config/tools.toml --repo-root .
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolStoreFilterTests -only-testing:AtlasTests/ToolCatalogTests CODE_SIGNING_ALLOWED=NO
```

Expected: all selected tests pass and the matrix contains 61 data rows.

```bash
git add config/tools.toml docs/release tools/tool-catalog-gen platforms/macos/Atlas platforms/macos/AtlasTests
git commit -m "feat(tools): gate the production catalog by readiness"
```

---

### Task 5: Introduce Stable Errors, Redacted Logging, and Diagnostics

**Files:**
- Create: `platforms/macos/Atlas/Tools/ToolErrors.swift`
- Create: `platforms/macos/Atlas/Tools/ToolDiagnostics.swift`
- Create: `platforms/macos/AtlasTests/ToolErrorsTests.swift`
- Create: `platforms/macos/AtlasTests/ToolDiagnosticsTests.swift`

**Interfaces:**
- Produces: `ToolErrorKind`, `ToolRecoveryDestination`, `ToolUserError`, `ToolDiagnosticIssue`, `ToolDiagnosticSnapshot`, `ToolDiagnosticsCenter`, `SensitiveValueRedactor`.

- [ ] **Step 1: Write taxonomy and redaction tests**

```swift
func testRedactorRemovesSecretsAndUserPayloads() {
    let input = "Authorization: Bearer secret-123 clipboard=private words file=/Users/lee/secret.txt"
    let output = SensitiveValueRedactor.redact(
        input,
        secrets: ["secret-123", "private words"],
        userPaths: ["/Users/lee/secret.txt"]
    )
    XCTAssertFalse(output.contains("secret-123"))
    XCTAssertFalse(output.contains("private words"))
    XCTAssertFalse(output.contains("/Users/lee/secret.txt"))
    XCTAssertTrue(output.contains("<redacted>"))
}

func testDiagnosticSnapshotUsesStableCodes() {
    let issue = ToolDiagnosticIssue(
        severity: .error,
        code: "resource.sha256_mismatch",
        message: "Resource verification failed",
        recovery: .retry
    )
    let snapshot = ToolDiagnosticSnapshot(toolID: "transcription", issues: [issue])
    XCTAssertEqual(snapshot.health, .unavailable)
    XCTAssertEqual(snapshot.issues.map(\.code), ["resource.sha256_mismatch"])
}
```

- [ ] **Step 2: Run and verify failure**

Run: `xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolErrorsTests -only-testing:AtlasTests/ToolDiagnosticsTests CODE_SIGNING_ALLOWED=NO`

Expected: missing-type compilation failures.

- [ ] **Step 3: Implement exact model boundaries**

```swift
enum ToolErrorKind: String, Codable {
    case configuration, permission, resource, compatibility, externalService, internalFailure
}

enum ToolRecoveryDestination: Equatable {
    case retry
    case toolSettings(String)
    case systemSettings(URL)
    case resource(String)
    case none
}

struct ToolUserError: LocalizedError, Equatable {
    let code: String
    let kind: ToolErrorKind
    let message: String
    let recoverySuggestion: String
    let isRetryable: Bool
    let destination: ToolRecoveryDestination
    var errorDescription: String? { message }
}
```

`ToolDiagnosticsCenter` is `@MainActor`, stores snapshots by tool ID, publishes only changed snapshots, and never stores raw underlying errors. Convert underlying errors through a registration-provided mapper after redaction.

- [ ] **Step 4: Run and commit**

Run the Step 2 command and expect both suites to pass.

```bash
ruby platforms/macos/tools/add_launcher_files.rb
git add platforms/macos/Atlas/Tools platforms/macos/AtlasTests platforms/macos/Atlas.xcodeproj
git commit -m "feat(tools): add stable errors and diagnostics"
```

---

### Task 6: Build Versioned JSON Settings and Generic Keychain Storage

**Files:**
- Create: `platforms/macos/Atlas/Tools/ToolSettingsStore.swift`
- Create: `platforms/macos/Atlas/Tools/ToolSecretStore.swift`
- Create: `platforms/macos/AtlasTests/ToolSettingsStoreTests.swift`
- Create: `platforms/macos/AtlasTests/ToolSecretStoreTests.swift`

**Interfaces:**
- Produces: `ToolSettingsStore.load/save/reset`, `ToolSettingsEnvelope`, `ToolSecretStoring`.

- [ ] **Step 1: Write round-trip, corruption, and scope tests**

```swift
private struct DemoSettings: Codable, Equatable {
    var enabled: Bool
    var interval: Double
}

func testSettingsRoundTripUsesVersionedEnvelope() throws {
    let store = ToolSettingsStore(root: root)
    let value = DemoSettings(enabled: true, interval: 2)
    try store.save(value, toolID: "monitoring", schemaVersion: 1)
    XCTAssertEqual(
        try store.load(DemoSettings.self, toolID: "monitoring", schemaVersion: 1,
                       defaultValue: DemoSettings(enabled: false, interval: 1)),
        value
    )
}

func testCorruptSettingsAreBackedUpAndReset() throws {
    try Data("not-json".utf8).write(to: root.appendingPathComponent("monitoring.json"))
    let store = ToolSettingsStore(root: root)
    let fallback = DemoSettings(enabled: false, interval: 1)
    XCTAssertEqual(try store.load(DemoSettings.self, toolID: "monitoring",
                                  schemaVersion: 1, defaultValue: fallback), fallback)
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.path)
        .filter { $0.hasPrefix("monitoring.corrupt-") }.count, 1)
}

func testSecretStoreRejectsForeignService() throws {
    let store = ToolSecretStore(client: .inMemory())
    XCTAssertThrowsError(try store.set(Data("x".utf8), service: "com.other", account: "token"))
}
```

- [ ] **Step 2: Run and verify failure**

Run: `xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolSettingsStoreTests -only-testing:AtlasTests/ToolSecretStoreTests CODE_SIGNING_ALLOWED=NO`

Expected: missing-type failures.

- [ ] **Step 3: Implement atomic settings envelopes**

```swift
struct ToolSettingsEnvelope<Value: Codable>: Codable {
    let schemaVersion: Int
    let value: Value
}

struct ToolSettingsStore {
    let root: URL

    func load<Value: Codable>(
        _ type: Value.Type,
        toolID: String,
        schemaVersion: Int,
        defaultValue: Value
    ) throws -> Value

    func save<Value: Codable>(
        _ value: Value,
        toolID: String,
        schemaVersion: Int
    ) throws

    func reset(toolID: String) throws
}
```

Validate tool IDs against `^[a-z0-9]+(?:-[a-z0-9]+)*$`. Use `Data.write(to:options:.atomic)`. On decode or schema mismatch, move the original file to `<tool-id>.corrupt-<UTC timestamp>.json`, write the default envelope, and return the default.

- [ ] **Step 4: Extract a generic Keychain client**

Adapt the Security calls from `TokenBarKeychainSecretStore` into:

```swift
protocol ToolSecretStoring {
    func data(service: String, account: String) throws -> Data?
    func set(_ data: Data, service: String, account: String) throws
    func remove(service: String, account: String) throws
}
```

All three methods reject services without the `ai.atlas.` prefix before invoking Security.

- [ ] **Step 5: Run and commit**

Run the Step 2 command and expect both suites to pass.

```bash
git add platforms/macos/Atlas/Tools platforms/macos/AtlasTests
git commit -m "feat(settings): add versioned tool storage and secret vault"
```

---

### Task 7: Centralize Permission Status and Requests

**Files:**
- Create: `platforms/macos/Atlas/Tools/ToolPermissionCenter.swift`
- Modify: `platforms/macos/Atlas/MainShell/PermissionStatusRow.swift`
- Create: `platforms/macos/AtlasTests/ToolPermissionCenterTests.swift`

**Interfaces:**
- Produces: `ToolPermissionStatus`, `ToolPermissionAuthorizing`, `ToolPermissionCenter.live`.

- [ ] **Step 1: Write request-order and no-install-prompt tests**

```swift
@MainActor
func testRequestOnlyTouchesMissingPermissionsInDeclarationOrder() async {
    let fake = RecordingPermissionAuthorizer(statuses: [
        .screenRecording: .granted,
        .microphone: .denied,
        .speechRecognition: .notDetermined,
    ])
    let center = ToolPermissionCenter(authorizer: fake)
    let result = await center.ensure([.screenRecording, .microphone, .speechRecognition])
    XCTAssertEqual(fake.requested, [.speechRecognition])
    XCTAssertEqual(result[.microphone], .denied)
}
```

- [ ] **Step 2: Run and verify failure**

Run: `xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolPermissionCenterTests CODE_SIGNING_ALLOWED=NO`

Expected: missing-type failures.

- [ ] **Step 3: Implement injectable authorization**

```swift
enum ToolPermissionStatus: String, Codable {
    case notDetermined, granted, denied, restricted, unavailable
}

protocol ToolPermissionAuthorizing: AnyObject {
    func status(for permission: ToolPermission) -> ToolPermissionStatus
    func request(_ permission: ToolPermission) async -> ToolPermissionStatus
    func settingsURL(for permission: ToolPermission) -> URL
}
```

The live adapter uses AX trust, CoreGraphics screen capture, AVFoundation microphone, Speech recognition, and EventKit full access. `PermissionStatusSection` consumes the center rather than polling static properties; refresh on app activation and a low-frequency three-second timer only while the permission page is visible.

- [ ] **Step 4: Run and commit**

Run the Step 2 command and expect pass.

```bash
git add platforms/macos/Atlas/Tools platforms/macos/Atlas/MainShell platforms/macos/AtlasTests
git commit -m "feat(settings): centralize tool permissions"
```

---

### Task 8: Implement Verified On-Demand Resource Packs

**Files:**
- Modify: `config/tools.toml`
- Create: `platforms/macos/Atlas/Tools/ResourcePackManager.swift`
- Create: `platforms/macos/Atlas/Tools/ResourceIntegrityVerifier.swift`
- Modify: `platforms/macos/Atlas/Tools/GeneratedResourceCatalog.swift`
- Create: `platforms/macos/AtlasTests/ResourcePackManagerTests.swift`
- Modify: `tools/tool-catalog-gen/src/lib.rs`

**Interfaces:**
- Produces: `ResourcePackDescriptor`, `ResourcePackState`, `ResourceDownloading`, `ResourcePackManager`.

- [ ] **Step 1: Add the exact Whisper resource records**

Use these pinned Hugging Face LFS SHA-256 values:

```toml
[[resource]]
id = "whisper-tiny"
version = "whisper.cpp-v1.9.1"
url = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin"
file_name = "ggml-tiny.bin"
size_bytes = 77691713
sha256 = "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21"

[[resource]]
id = "whisper-base"
version = "whisper.cpp-v1.9.1"
url = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin"
file_name = "ggml-base.bin"
size_bytes = 147951465
sha256 = "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe"

[[resource]]
id = "whisper-small"
version = "whisper.cpp-v1.9.1"
url = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin"
file_name = "ggml-small.bin"
size_bytes = 487601967
sha256 = "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b"

[[resource]]
id = "whisper-medium"
version = "whisper.cpp-v1.9.1"
url = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.bin"
file_name = "ggml-medium.bin"
size_bytes = 1533763059
sha256 = "6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208"

[[resource]]
id = "whisper-large-v3"
version = "whisper.cpp-v1.9.1"
url = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3.bin"
file_name = "ggml-large-v3.bin"
size_bytes = 3095033483
sha256 = "64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2"
```

- [ ] **Step 2: Write successful, mismatch, cancellation, and delete tests**

```swift
@MainActor
func testHashMismatchNeverInstallsTheStagedFile() async {
    let downloader = StubResourceDownloader(data: Data("wrong".utf8))
    let manager = ResourcePackManager(root: root, downloader: downloader)
    await manager.download(descriptor)
    XCTAssertEqual(manager.state(for: descriptor.id), .failed(code: "resource.sha256_mismatch"))
    XCTAssertFalse(FileManager.default.fileExists(atPath: manager.installedURL(for: descriptor).path))
}

@MainActor
func testDeleteRemovesOnlyTheSelectedResource() async throws {
    try await manager.installFixture(descriptor)
    try await manager.installFixture(otherDescriptor)
    try await manager.delete(descriptor.id)
    XCTAssertFalse(manager.isInstalled(descriptor.id))
    XCTAssertTrue(manager.isInstalled(otherDescriptor.id))
}
```

- [ ] **Step 3: Run and verify failure**

Run: `xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ResourcePackManagerTests CODE_SIGNING_ALLOWED=NO`

Expected: missing-type failures.

- [ ] **Step 4: Implement streaming verification and atomic install**

```swift
enum ResourcePackState: Equatable {
    case notInstalled
    case downloading
    case installed(URL)
    case failed(code: String)
}

protocol ResourceDownloading {
    func download(from url: URL) async throws -> URL
}
```

The generator emits every `[[resource]]` record into `GeneratedResourceCatalog.all` as a `ResourcePackDescriptor`. `ResourceIntegrityVerifier` reads `FileHandle` chunks of 1 MiB and feeds incremental `CryptoKit.SHA256`; it never maps a whole model into memory. `ResourcePackManager` tracks one cancellable `Task` per resource, moves the URLSession temporary file to `<root>/.staging/<UUID>`, verifies byte count and hash, then atomically replaces `<root>/<id>/<version>/<file_name>`. Delete standardizes the target and refuses any path outside `root`.

- [ ] **Step 5: Run and commit**

Run:

```bash
cargo run -p tool-catalog-gen -- generate --manifest config/tools.toml --repo-root .
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ResourcePackManagerTests CODE_SIGNING_ALLOWED=NO
```

Expected: resource tests pass and generated artifacts are current.

```bash
git add config/tools.toml tools/tool-catalog-gen platforms/macos/Atlas/Tools platforms/macos/AtlasTests platforms/macos/Atlas/Resources
git commit -m "feat(resources): add verified on-demand packs"
```

---

### Task 9: Build the Runtime Registry and Lifecycle State Machine

**Files:**
- Create: `platforms/macos/Atlas/Tools/ToolRuntimeRegistry.swift`
- Create: `platforms/macos/Atlas/Tools/ToolLifecycleCoordinator.swift`
- Create: `platforms/macos/AtlasTests/ToolLifecycleCoordinatorTests.swift`
- Modify: `platforms/macos/Atlas/Tools/ToolInstallStore.swift`
- Modify: `platforms/macos/AtlasTests/ToolInstallStoreTests.swift`

**Interfaces:**
- Produces: `ToolRuntimeRegistration`, `ToolRuntimeRegistry`, `ToolPhase`, `ToolStateSnapshot`, async lifecycle methods.

- [ ] **Step 1: Write state-order and rollback tests**

```swift
@MainActor
func testInstallCreatesDefaultsWithoutPermissionResourceOrStart() async throws {
    try await coordinator.install("monitoring")
    XCTAssertTrue(installStore.isInstalled("monitoring"))
    XCTAssertEqual(permissionSpy.requests, [])
    XCTAssertEqual(resourceSpy.downloads, [])
    XCTAssertEqual(runtimeSpy.starts, 0)
}

@MainActor
func testEnableFailureStopsPartialRuntimeAndRollsBackFeature() async {
    runtimeSpy.startError = DemoError.failed
    await coordinator.enable("monitoring")
    XCTAssertEqual(runtimeSpy.starts, 1)
    XCTAssertEqual(runtimeSpy.stops, 1)
    XCTAssertFalse(featureSpy.enabled["monitoring", default: false])
    XCTAssertEqual(coordinator.snapshot(for: "monitoring").phase, .installedDisabled)
}

@MainActor
func testDisableWaitsForRuntimeStopBeforePersistingDisabled() async throws {
    try await coordinator.install("monitoring")
    await coordinator.enable("monitoring")
    await coordinator.disable("monitoring")
    XCTAssertEqual(runtimeSpy.events.suffix(2), ["stop", "feature:false"])
}
```

- [ ] **Step 2: Run and verify failure**

Run: `xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolLifecycleCoordinatorTests CODE_SIGNING_ALLOWED=NO`

Expected: missing-type failures.

- [ ] **Step 3: Define the runtime and lifecycle APIs**

```swift
@MainActor
struct ToolRuntimeRegistration {
    let toolID: String
    let validateConfiguration: () async -> [ToolDiagnosticIssue]
    let start: () async throws -> Void
    let stop: () async throws -> Void
    let health: () async -> ToolDiagnosticSnapshot
    let resetSettings: () throws -> Void
}

enum ToolPhase: Equatable {
    case notInstalled
    case installedUnconfigured
    case installedDisabled
    case enabling
    case running
    case disabling
}

struct ToolStateSnapshot: Equatable {
    let toolID: String
    let phase: ToolPhase
    let diagnostics: ToolDiagnosticSnapshot
}
```

`enable` performs compatibility, configuration, resource, permission, Rust feature toggle, runtime start, and health in that order. Any failure executes runtime stop, toggles the Rust feature off, persists disabled, publishes the error snapshot, and returns. `disable` stops runtime before toggling/persisting disabled. `uninstall` always attempts disable, settings reset, declared legacy cleanup, surface cleanup callback, and install-record removal; collect failures without rollback.

- [ ] **Step 4: Reset development-preview install state**

Change install storage to `tools.installed.v2`, delete `migrateIfNeeded`, and filter stored IDs against `OfficialToolCatalog.all`. This is the approved full reset; installation still persists after the reset.

- [ ] **Step 5: Run and commit**

Run:

```bash
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolLifecycleCoordinatorTests -only-testing:AtlasTests/ToolInstallStoreTests CODE_SIGNING_ALLOWED=NO
```

Expected: both suites pass.

```bash
git add platforms/macos/Atlas/Tools platforms/macos/AtlasTests
git commit -m "feat(tools): add lifecycle coordinator and runtime registry"
```

---

### Task 10: Integrate Monitoring as the Lifecycle Reference

**Files:**
- Create: `platforms/macos/Atlas/Tools/Pilots/MonitoringToolRuntime.swift`
- Create: `platforms/macos/Atlas/Tools/Pilots/MonitoringToolSettingsView.swift`
- Modify: `crates/atlas-ffi/src/atlas.udl`
- Modify: `crates/atlas-ffi/src/lib.rs`
- Modify: `platforms/macos/Atlas/MonitoringService.swift`
- Modify: `platforms/macos/Atlas/ContentView.swift`
- Modify: `platforms/macos/AtlasTests/MonitoringServiceTests.swift`
- Create: `platforms/macos/AtlasTests/MonitoringToolRuntimeTests.swift`
- Regenerate: `platforms/macos/Generated/AtlasFFI/`

**Interfaces:**
- Produces: `MonitoringToolSettings`, `MonitoringToolModel`, configurable `startMonitoring(intervalMs:)`.

- [ ] **Step 1: Write interval and lifecycle tests**

```swift
@MainActor
func testMonitoringRuntimeStartsOnceAndStopsCleanly() async throws {
    let provider = RecordingMonitoringProvider()
    let model = MonitoringToolModel()
    let runtime = MonitoringToolRuntime(provider: provider, model: model, intervalMilliseconds: 2_000)
    try await runtime.start()
    try await runtime.stop()
    XCTAssertEqual(provider.startedIntervals, [2_000])
    XCTAssertEqual(provider.stopCount, 1)
    XCTAssertNil(model.snapshot)
}
```

Add a Rust Tokio paused-time test that starts monitoring with `250` ms and observes at least two callbacks before one second of virtual time.

- [ ] **Step 2: Run and verify failure**

Run:

```bash
cargo test -p atlas-ffi monitoring
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/MonitoringToolRuntimeTests CODE_SIGNING_ALLOWED=NO
```

Expected: UDL/service signatures do not accept an interval.

- [ ] **Step 3: Extend the FFI contract**

Change UDL to:

```udl
[Throws=AtlasError]
void start_monitoring(SystemMonitorCallback callback, u32 interval_ms);
```

Clamp Rust input to `250...60_000`, use `tokio::time::interval`, tick immediately once, and stop by aborting the stored handle. Update `MonitoringProviding`:

```swift
func startMonitoring(
    intervalMilliseconds: UInt32,
    callback: @escaping (MonitoringSystemSnapshot) -> Void
) throws
```

- [ ] **Step 4: Add JSON-backed settings and observable model**

```swift
struct MonitoringToolSettings: Codable, Equatable {
    var intervalMilliseconds: UInt32 = 1_000
    var showCPU = true
    var showMemory = true
    var showNetwork = true
}

@MainActor
final class MonitoringToolModel: ObservableObject {
    @Published private(set) var snapshot: MonitoringSystemSnapshot?
    func accept(_ snapshot: MonitoringSystemSnapshot) { self.snapshot = snapshot }
    func clear() { snapshot = nil }
}
```

The settings view edits the JSON-backed model while disabled. Runtime start loads validated settings and passes the interval to `MonitoringService`.

- [ ] **Step 5: Remove the pilot's direct `ContentView` lifecycle branch**

Replace direct `startMonitoring()` and `AtlasBridge.stopMonitoring()` calls for the `monitoring` ID with the coordinator snapshot/model. Other tool branches stay until their later category plans.

- [ ] **Step 6: Regenerate, test, and commit**

Run:

```bash
./scripts/generate_uniffi_swift.sh
cargo test -p atlas-ffi -p atlas-core
ruby platforms/macos/tools/add_launcher_files.rb
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/MonitoringServiceTests -only-testing:AtlasTests/MonitoringToolRuntimeTests CODE_SIGNING_ALLOWED=NO
```

Expected: Rust and Swift monitoring suites pass.

```bash
git add crates/atlas-ffi platforms/macos/Generated platforms/macos/Atlas platforms/macos/AtlasTests
git commit -m "feat(monitoring): adopt the tool lifecycle platform"
```

---

### Task 11: Integrate Screenshot Settings and Permission Diagnostics

**Files:**
- Create: `platforms/macos/Atlas/Tools/Pilots/ScreenshotToolRuntime.swift`
- Create: `platforms/macos/Atlas/Tools/Pilots/ScreenshotToolSettingsView.swift`
- Modify: `platforms/macos/Atlas/ScreenshotFeatureSettings.swift`
- Modify: `platforms/macos/Atlas/ScreenshotFeatureSettingsPanel.swift`
- Modify: `platforms/macos/Atlas/ContentView.swift`
- Modify: `platforms/macos/AtlasTests/ScreenshotFeatureSettingsTests.swift`
- Create: `platforms/macos/AtlasTests/ScreenshotToolRuntimeTests.swift`

**Interfaces:**
- Produces: Codable `ScreenshotFeatureSettings`, JSON-backed `ScreenshotFeatureSettingsStore`, permission-only Screenshot runtime.

- [ ] **Step 1: Write JSON and disabled-configuration tests**

```swift
func testScreenshotSettingsRoundTripAllSubfeatures() throws {
    var settings = ScreenshotFeatureSettings.defaultEnabled
    settings.setEnabled(false, for: .cloudUpload)
    let store = ScreenshotFeatureSettingsStore(settingsStore: ToolSettingsStore(root: root))
    try store.save(settings)
    XCTAssertFalse(try store.load().isEnabled(.cloudUpload))
}

@MainActor
func testInstallDoesNotRequestScreenRecordingButEnableDoes() async throws {
    try await coordinator.install("screenshot")
    XCTAssertEqual(permissionSpy.requests, [])
    await coordinator.enable("screenshot")
    XCTAssertEqual(permissionSpy.requests, [.screenRecording])
}
```

- [ ] **Step 2: Run and verify failure**

Run: `xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ScreenshotFeatureSettingsTests -only-testing:AtlasTests/ScreenshotToolRuntimeTests CODE_SIGNING_ALLOWED=NO`

Expected: existing store requires `UserDefaults` and settings are not Codable.

- [ ] **Step 3: Add stable Codable encoding**

Encode the internal enum dictionary as `[String: Bool]`:

```swift
extension ScreenshotFeatureSettings: Codable {
    private enum CodingKeys: String, CodingKey { case enabled }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
            .decode([String: Bool].self, forKey: .enabled)
        enabledByFeature = Dictionary(uniqueKeysWithValues:
            ScreenshotSubfeature.allCases.map { feature in
                (feature, values[feature.rawValue, default: true])
            })
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(Dictionary(uniqueKeysWithValues:
            ScreenshotSubfeature.allCases.map { ($0.rawValue, isEnabled($0)) }),
            forKey: .enabled)
    }
}
```

Make the store delegate to `ToolSettingsStore` with tool ID `screenshot`, schema version `1`.

- [ ] **Step 4: Register permission and settings behavior**

Screenshot runtime has no persistent background service. Its configuration validator requires at least one capture mode. Enable requests screen recording permission; stop closes the selection overlay, screenshot editor, recording service, GIF recorder, and floating thumbnail. The settings page remains enabled when the tool is disabled.

- [ ] **Step 5: Run and commit**

Run the Step 2 command and expect pass.

```bash
git add platforms/macos/Atlas platforms/macos/AtlasTests
git commit -m "feat(screenshot): adopt JSON settings and lifecycle diagnostics"
```

---

### Task 12: Make Whisper Transcription Self-Contained and Resource-Backed

**Files:**
- Create: `.gitmodules`
- Add submodule: `vendor/whisper.cpp` pinned to `f049fff95a089aa9969deb009cdd4892b3e74916`
- Create: `scripts/build_whisper_cli.sh`
- Create: `platforms/macos/Atlas/Tools/Pilots/TranscriptionToolRuntime.swift`
- Create: `platforms/macos/Atlas/Tools/Pilots/TranscriptionToolSettingsView.swift`
- Modify: `platforms/macos/Atlas/Transcription/TranscriptionModel.swift`
- Modify: `platforms/macos/Atlas/Transcription/SpeechFileTranscriber.swift`
- Modify: `platforms/macos/Atlas/Transcription/TranscriptionService.swift`
- Modify: `platforms/macos/Atlas/Transcription/TranscriptionPanel.swift`
- Modify: `platforms/macos/AtlasTests/TranscriptionTests.swift`
- Create: `platforms/macos/AtlasTests/TranscriptionToolRuntimeTests.swift`

**Interfaces:**
- Produces: bundled universal `whisper-cli`, resource-backed model lookup, `TranscriptionToolSettings`.

- [ ] **Step 1: Add failing production-path tests**

```swift
func testEveryWhisperModelMapsToAManifestResource() {
    for model in WhisperModel.allCases {
        XCTAssertNotNil(GeneratedResourceCatalog.resource(for: model.resourceID))
    }
}

func testLargeModelUsesTheExistingLargeV3Artifact() {
    XCTAssertEqual(WhisperModel.largeV3.resourceID, "whisper-large-v3")
    XCTAssertTrue(WhisperModel.largeV3.fileName.hasSuffix("large-v3.bin"))
}

@MainActor
func testTranscriptionRuntimeIsUnavailableWithoutBinaryOrModel() async {
    let snapshot = await runtime.health()
    XCTAssertEqual(snapshot.issues.map(\.code).sorted(),
                   ["resource.missing", "transcription.executable_missing"])
}
```

- [ ] **Step 2: Run and verify failure**

Run: `xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/TranscriptionTests -only-testing:AtlasTests/TranscriptionToolRuntimeTests CODE_SIGNING_ALLOWED=NO`

Expected: `largeV3`, `resourceID`, and runtime are missing.

- [ ] **Step 3: Pin and build whisper.cpp**

Add submodule:

```bash
git submodule add https://github.com/ggml-org/whisper.cpp vendor/whisper.cpp
git -C vendor/whisper.cpp checkout f049fff95a089aa9969deb009cdd4892b3e74916
```

`build_whisper_cli.sh` builds arm64 and x86_64 with tests/examples disabled except the CLI, then creates a universal binary:

```bash
cmake -S vendor/whisper.cpp -B build/whisper-arm64 \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_ARCHITECTURES=arm64 \
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON
cmake --build build/whisper-arm64 --target whisper-cli --config Release
cmake -S vendor/whisper.cpp -B build/whisper-x86_64 \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_ARCHITECTURES=x86_64 \
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON
cmake --build build/whisper-x86_64 --target whisper-cli --config Release
lipo -create build/whisper-arm64/bin/whisper-cli build/whisper-x86_64/bin/whisper-cli \
  -output platforms/macos/Atlas/Resources/bin/whisper-cli
```

Register the binary as a copied resource and add a Direct Release build-script dependency that runs this script when the output is absent or the submodule commit changes.

- [ ] **Step 4: Replace the invalid model mapping**

Use:

```swift
enum WhisperModel: String, CaseIterable, Identifiable, Codable {
    case tiny, base, small, medium
    case largeV3 = "large-v3"

    var resourceID: String { "whisper-\(rawValue)" }
    var fileName: String { "ggml-\(rawValue).bin" }
}
```

Delete URL construction and the old `WhisperModelStore.download`. The model store resolves only through `ResourcePackManager.installedURL(for:)`. Remove `UnavailableTranscriber` from the production target.

- [ ] **Step 5: Add settings and runtime**

```swift
enum TranscriptionProvider: String, Codable, CaseIterable {
    case whisper
    case appleSpeech
}

struct TranscriptionToolSettings: Codable, Equatable {
    var provider: TranscriptionProvider = .whisper
    var model: WhisperModel = .base
    var outputSRT = true
}
```

Whisper selection requires the selected model resource and bundled executable. Apple Speech requires speech-recognition permission and no model. `TranscriptionService` receives settings, resource manager, and both injected transcribers; long work stays detached and cancellation returns to an idle state without replacing the previous result.

- [ ] **Step 6: Build, test, and commit**

Run:

```bash
./scripts/build_whisper_cli.sh
file platforms/macos/Atlas/Resources/bin/whisper-cli
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/TranscriptionTests -only-testing:AtlasTests/TranscriptionToolRuntimeTests CODE_SIGNING_ALLOWED=NO
```

Expected: `file` reports both arm64 and x86_64; transcription suites pass.

```bash
git add .gitmodules vendor/whisper.cpp scripts/build_whisper_cli.sh platforms/macos
git commit -m "feat(transcription): bundle whisper and use verified models"
```

---

### Task 13: Add the Tool Settings Registry and Three-Tab Detail UI

**Files:**
- Modify: `platforms/macos/Atlas/Tools/ToolRuntimeRegistry.swift`
- Create: `platforms/macos/Atlas/Tools/ToolSettingsRegistry.swift`
- Modify: `platforms/macos/Atlas/Tools/ToolDetailView.swift`
- Modify: `platforms/macos/Atlas/Tools/ToolStoreView.swift`
- Create: `platforms/macos/AtlasTests/ToolSettingsRegistryTests.swift`
- Create: `platforms/macos/AtlasTests/ToolDetailModelTests.swift`

**Interfaces:**
- Produces: `ToolSettingsDescriptor`, `ToolSettingsSearchEntry`, `ToolDetailTab`, `ToolDetailModel`.

- [ ] **Step 1: Write registry and disabled-edit tests**

```swift
@MainActor
func testReleaseToolsHaveSettingsAndRuntimeBindings() {
    let pilotIDs = ["monitoring", "screenshot", "transcription"]
    for toolID in pilotIDs {
        XCTAssertNotNil(runtimeRegistry.registration(for: toolID))
        XCTAssertNotNil(settingsRegistry.descriptor(for: toolID))
    }
}

func testDisabledInstalledToolKeepsSettingsEditable() {
    let model = ToolDetailModel(installed: true, phase: .installedDisabled)
    XCTAssertTrue(model.showsSettings)
    XCTAssertTrue(model.settingsAreEditable)
}
```

- [ ] **Step 2: Run and verify failure**

Run: `xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolSettingsRegistryTests -only-testing:AtlasTests/ToolDetailModelTests CODE_SIGNING_ALLOWED=NO`

Expected: missing types.

- [ ] **Step 3: Define descriptor and tabs**

```swift
struct ToolSettingsSearchEntry: Identifiable, Equatable {
    let id: String
    let toolID: String
    let title: String
    let keywords: [String]
}

@MainActor
struct ToolSettingsDescriptor {
    let toolID: String
    let searchEntries: [ToolSettingsSearchEntry]
    let makeView: () -> AnyView
    let reset: () throws -> Void
    let validate: () async -> [ToolDiagnosticIssue]
}

enum ToolDetailTab: String, CaseIterable {
    case overview
    case settings
    case permissionsAndDiagnostics
}
```

Register Monitoring, Screenshot, and Transcription descriptors. Validation calls the same closures used by lifecycle preflight.

- [ ] **Step 4: Rebuild the detail page**

Replace the single scroll stack with a header plus `Picker`/tab content. Never disable the settings page because the tool phase is disabled. Hide settings only when the tool is uninstalled or has no descriptor. Permission/diagnostics renders resource state, permission state, stable errors, known limitations, and recovery buttons.

- [ ] **Step 5: Run and commit**

Run the Step 2 command and expect pass.

```bash
git add platforms/macos/Atlas/Tools platforms/macos/AtlasTests
git commit -m "feat(settings): add tool settings registry and detail tabs"
```

---

### Task 14: Build the Dedicated Global Settings Window and Search

**Files:**
- Create: `platforms/macos/Atlas/Settings/AtlasSettingsRootView.swift`
- Create: `platforms/macos/Atlas/Settings/SettingsNavigation.swift`
- Create: `platforms/macos/Atlas/Settings/SettingsSearchIndex.swift`
- Create: `platforms/macos/Atlas/Settings/GeneralSettingsView.swift`
- Create: `platforms/macos/Atlas/Settings/AppearanceSettingsView.swift`
- Create: `platforms/macos/Atlas/Settings/LauncherSettingsView.swift`
- Create: `platforms/macos/Atlas/Settings/PermissionsSettingsView.swift`
- Create: `platforms/macos/Atlas/Settings/StorageSettingsView.swift`
- Create: `platforms/macos/Atlas/Settings/DiagnosticsSettingsView.swift`
- Create: `platforms/macos/Atlas/Settings/AboutSettingsView.swift`
- Modify: `platforms/macos/Atlas/MainShell/GeneralSettingsTab.swift`
- Create: `platforms/macos/AtlasTests/SettingsSearchIndexTests.swift`
- Create: `platforms/macos/AtlasTests/SettingsNavigationTests.swift`

**Interfaces:**
- Produces: seven global destinations plus `.tool(String)`, deterministic bilingual search.

- [ ] **Step 1: Write navigation and search tests**

```swift
func testSearchFindsGlobalAndToolSettingsInBothLanguages() {
    let index = SettingsSearchIndex.make(catalog: catalog, settingsRegistry: registry)
    XCTAssertEqual(index.search("权限").first?.destination, .permissions)
    XCTAssertEqual(index.search("permissions").first?.destination, .permissions)
    XCTAssertEqual(index.search("refresh interval").first?.destination, .tool("monitoring"))
    XCTAssertEqual(index.search("模型").first?.destination, .tool("transcription"))
}

func testSettingsDestinationsHaveStableOrder() {
    XCTAssertEqual(SettingsDestination.global,
                   [.general, .appearance, .launcher, .permissions,
                    .storage, .diagnostics, .about])
}
```

- [ ] **Step 2: Run and verify failure**

Run: `xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/SettingsSearchIndexTests -only-testing:AtlasTests/SettingsNavigationTests CODE_SIGNING_ALLOWED=NO`

Expected: missing-type failures.

- [ ] **Step 3: Implement navigation and pure search**

```swift
enum SettingsDestination: Hashable {
    case general
    case appearance
    case launcher
    case permissions
    case storage
    case diagnostics
    case about
    case tool(String)

    static let global: [SettingsDestination] = [
        .general, .appearance, .launcher, .permissions,
        .storage, .diagnostics, .about,
    ]
}
```

Normalize query/title/keywords with case/diacritic folding. Exact prefix ranks before token containment. Tool setting results navigate to `.tool(toolID)` and select the Settings tab.

- [ ] **Step 4: Split and compose global views**

Move startup/language to General, theme/menu bar/Dock to Appearance, reuse `LauncherSettingsPanel`, aggregate manifest permissions by permission type, list resource packs and byte counts in Storage, show all snapshots in Diagnostics, and wrap existing About content. `AtlasSettingsRootView` uses `NavigationSplitView`, a sidebar, searchable content, keyboard focus, and VoiceOver labels.

- [ ] **Step 5: Run and commit**

Run:

```bash
ruby platforms/macos/tools/add_launcher_files.rb
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/SettingsSearchIndexTests -only-testing:AtlasTests/SettingsNavigationTests CODE_SIGNING_ALLOWED=NO
```

Expected: both suites pass.

```bash
git add platforms/macos/Atlas/Settings platforms/macos/Atlas/MainShell platforms/macos/AtlasTests platforms/macos/Atlas.xcodeproj
git commit -m "feat(settings): add the dedicated searchable settings window"
```

---

### Task 15: Compose `ToolPlatform` and Remove Pilot State from `ContentView`

**Files:**
- Create: `platforms/macos/Atlas/Tools/ToolPlatform.swift`
- Modify: `platforms/macos/Atlas/AtlasApp.swift`
- Modify: `platforms/macos/Atlas/ContentView.swift`
- Modify: `platforms/macos/Atlas/Tools/ToolStoreView.swift`
- Modify: `platforms/macos/Atlas/AtlasSettingsView.swift`
- Create: `platforms/macos/AtlasTests/ToolPlatformTests.swift`
- Modify: `platforms/macos/AtlasTests/ShellTabTests.swift`

**Interfaces:**
- Produces: one process-wide `AtlasServices.shared.toolPlatform`; both main and Settings scenes use it.

- [ ] **Step 1: Write composition tests**

```swift
@MainActor
func testPlatformRegistersEveryReleaseTool() {
    let platform = ToolPlatform.testing(root: root)
    for toolID in ["monitoring", "screenshot", "transcription"] {
        XCTAssertNotNil(platform.runtimeRegistry.registration(for: toolID))
        XCTAssertNotNil(platform.settingsRegistry.descriptor(for: toolID))
        XCTAssertNotNil(platform.lifecycle.snapshot(for: toolID))
    }
}

@MainActor
func testInstalledDisabledPilotHasNoBackgroundActivity() async throws {
    let platform = ToolPlatform.testing(root: root)
    try await platform.lifecycle.install("monitoring")
    XCTAssertEqual(platform.lifecycle.snapshot(for: "monitoring").phase, .installedDisabled)
    XCTAssertEqual(platform.monitoringProbe.activeSubscriptions, 0)
}
```

- [ ] **Step 2: Run and verify failure**

Run: `xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolPlatformTests CODE_SIGNING_ALLOWED=NO`

Expected: `ToolPlatform` is missing.

- [ ] **Step 3: Build the composition root**

```swift
@MainActor
final class ToolPlatform: ObservableObject {
    let installStore: ToolInstallStore
    let settingsStore: ToolSettingsStore
    let secretStore: ToolSecretStoring
    let permissionCenter: ToolPermissionCenter
    let resourceManager: ResourcePackManager
    let diagnostics: ToolDiagnosticsCenter
    let runtimeRegistry: ToolRuntimeRegistry
    let settingsRegistry: ToolSettingsRegistry
    let lifecycle: ToolLifecycleCoordinator
    let monitoringModel: MonitoringToolModel
    let transcriptionService: TranscriptionService
}
```

The live initializer uses Application Support/Atlas roots and live adapters. `testing(root:)` uses isolated defaults, in-memory secrets, fake permissions/downloads, and probe runtimes.

- [ ] **Step 4: Wire both scenes**

`AtlasServices` creates `toolPlatform` once. Replace `SettingsRedirectView` with:

```swift
Settings {
    AtlasSettingsRootView(
        platform: AtlasServices.shared.toolPlatform,
        paletteState: AtlasServices.shared.paletteState
    )
    .frame(minWidth: 860, minHeight: 620)
}
```

Remove the menu interception that redirects `⌘,` to the main window.

- [ ] **Step 5: Remove duplicate pilot ownership**

`ContentView` receives the shared platform, removes its private ToolInstallStore, screenshot settings store, transcription service, and direct Monitoring state. Store toggles call async lifecycle methods. Existing non-pilot `refreshFeature` cases remain for later category plans; remove only Monitoring, Screenshot, and Transcription direct lifecycle branches. Retain the legacy Automation, Skills, Translation, Tokenbar, and Launcher panel types in `AtlasSettingsView.swift`; remove only the obsolete root/redirect composition after confirming the new global and tool routes expose every retained panel.

- [ ] **Step 6: Run and commit**

Run:

```bash
ruby platforms/macos/tools/add_launcher_files.rb
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolPlatformTests -only-testing:AtlasTests/ShellTabTests CODE_SIGNING_ALLOWED=NO
```

Expected: settings scene and platform tests pass.

```bash
git add -A
git commit -m "refactor(macos): share tool platform across app and settings"
```

---

### Task 16: Promote the Three Pilots and Add Direct Release Gates

**Files:**
- Modify: `config/tools.toml`
- Create: `scripts/verify_tool_release.sh`
- Create: `scripts/smoke_test_fresh_profile.sh`
- Modify: `.github/workflows/ci.yml`
- Modify: `scripts/build_release.sh`
- Modify: `platforms/macos/Atlas/AtlasApp.swift`
- Create: `platforms/macos/AtlasTests/ToolReleaseContractTests.swift`
- Create: `platforms/macos/AtlasTests/LocalizationCoverageTests.swift`
- Modify: `docs/BUILDING.md`
- Modify: `docs/RELEASING.md`
- Regenerate: `docs/release/tool-readiness-matrix.md`

**Interfaces:**
- Produces: executable Direct gate; Monitoring, Screenshot, and Transcription become `releaseReady`.

- [ ] **Step 1: Add release contract tests**

```swift
@MainActor
func testReleaseToolsPassSharedLifecycleContract() async throws {
    let releaseTools = OfficialToolCatalog.releaseTools
    XCTAssertEqual(Set(releaseTools.map(\.id)), ["monitoring", "screenshot", "transcription"])
    for tool in releaseTools {
        let platform = ToolPlatform.testing(root: root.appendingPathComponent(tool.id))
        try await platform.lifecycle.install(tool.id)
        XCTAssertEqual(platform.lifecycle.snapshot(for: tool.id).phase, .installedDisabled)
        await platform.lifecycle.enable(tool.id)
        XCTAssertEqual(platform.lifecycle.snapshot(for: tool.id).phase, .running)
        await platform.lifecycle.disable(tool.id)
        XCTAssertEqual(platform.lifecycle.snapshot(for: tool.id).phase, .installedDisabled)
        XCTAssertEqual(platform.backgroundProbe.activeCount(for: tool.id), 0)
    }
}

func testEveryManifestLocalizationExistsInChineseAndEnglish() {
    for tool in OfficialToolCatalog.all {
        XCTAssertFalse(tool.localizedTitle(locale: Locale(identifier: "zh-Hans")).isEmpty)
        XCTAssertFalse(tool.localizedTitle(locale: Locale(identifier: "en")).isEmpty)
        XCTAssertFalse(tool.localizedSummary(locale: Locale(identifier: "zh-Hans")).isEmpty)
        XCTAssertFalse(tool.localizedSummary(locale: Locale(identifier: "en")).isEmpty)
    }
}
```

- [ ] **Step 2: Run and verify pre-promotion behavior**

Run: `xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" -only-testing:AtlasTests/ToolReleaseContractTests -only-testing:AtlasTests/LocalizationCoverageTests CODE_SIGNING_ALLOWED=NO`

Expected: tests compile; release contract has no tools or fails until the pilots are promoted and their test adapters are complete.

- [ ] **Step 3: Promote only proven pilots**

Set these manifest entries to:

```toml
readiness = "releaseReady"
```

for `monitoring`, `screenshot`, and `transcription`. Keep every other tool at its audited lower status. Regenerate all artifacts and the matrix.

- [ ] **Step 4: Add a fresh-profile startup hook and script**

When `ATLAS_STARTUP_SMOKE_OUTPUT` is present, the app completes service composition without installing, enabling, requesting, or downloading anything, atomically writes `ready` to that path, and terminates. `smoke_test_fresh_profile.sh` builds Direct Release, launches the binary with an empty temporary `HOME`, waits up to 20 seconds for the marker, and fails if stderr contains `fatal`, `crash`, or `permission prompt`.

- [ ] **Step 5: Add the release verifier**

`verify_tool_release.sh` runs exactly:

```bash
set -euo pipefail
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo run -p tool-catalog-gen -- check --manifest config/tools.toml --repo-root .
./scripts/generate_uniffi_swift.sh
git diff --exit-code -- crates/atlas-core/src/generated_features.rs \
  platforms/macos/Atlas/Tools/GeneratedToolCatalog.swift \
  platforms/macos/Atlas/Resources/Localizable.xcstrings \
  platforms/macos/Generated
xcodebuild test -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" \
  -configuration "Direct Debug" -destination 'platform=macOS' CODE_SIGNING_ALLOWED=NO
xcodebuild build -project platforms/macos/Atlas.xcodeproj -scheme "Atlas Direct" \
  -configuration "Direct Release" -destination 'generic/platform=macOS' CODE_SIGNING_ALLOWED=NO
./scripts/smoke_test_fresh_profile.sh
```

Call the verifier from Direct release CI and `scripts/build_release.sh`. Keep existing Store CI as a compatibility job with `continue-on-error: true`, so it remains visible but cannot block the Direct-only release gate.

- [ ] **Step 6: Run the complete gate**

Run: `./scripts/verify_tool_release.sh`

Expected: all Rust, generator, Swift, Direct Release, localization, lifecycle, and fresh-profile checks pass.

- [ ] **Step 7: Update documentation and commit**

Document macOS 14+, Direct-only release scope, submodule initialization, `build_whisper_cli.sh`, resource storage, the dedicated settings window, and the release verifier.

```bash
git add -A
git commit -m "feat(release): gate release-ready tools and Direct builds"
```

---

## Completion Audit

- [ ] Confirm `config/tools.toml` contains 61 tools and no `plugins`.
- [ ] Confirm generated Rust and Swift IDs exactly match.
- [ ] Confirm the readiness matrix contains one reviewed row per retained tool.
- [ ] Confirm only Monitoring, Screenshot, and Transcription are `releaseReady`.
- [ ] Confirm install performs no permission request, download, or runtime start.
- [ ] Confirm disabled installed pilots retain editable settings.
- [ ] Confirm failed enable rolls back Rust state, persisted state, runtime, and snapshot.
- [ ] Confirm disable leaves no polling, event tap, timer, network connection, floating window, or hotkey for the three pilots.
- [ ] Confirm ordinary settings use versioned JSON and secrets use scoped Keychain storage.
- [ ] Confirm corrupt JSON is backed up and restored to defaults without blocking startup.
- [ ] Confirm resource downloads are HTTPS, cancellable, hash-verified, atomically installed, and safely deletable.
- [ ] Confirm Whisper uses the bundled universal CLI and a verified installed model.
- [ ] Confirm the Settings scene has General, Appearance, Launcher, Permissions, Storage, Diagnostics, and About destinations.
- [ ] Confirm settings search resolves Chinese, English, global, tool, and individual setting queries.
- [ ] Confirm tool detail has Overview, Settings, and Permissions & Diagnostics tabs.
- [ ] Confirm all generated tool metadata is localized in Simplified Chinese and English.
- [ ] Confirm the Direct Debug test suite, Direct Release build, generated-file check, and fresh-profile smoke test all pass.
- [ ] Confirm no implementation claim is made for non-release-ready tools; later category specs remain required for the full multi-phase program.
