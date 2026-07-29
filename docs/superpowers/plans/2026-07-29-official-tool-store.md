# Official Tool Store Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the static "Tool Settings" sidebar with a store where the 62 built-in tools are installed, enabled, configured, and uninstalled.

**Architecture:** A Swift-side catalog keyed by feature name drives every surface. Install state lives in `ToolInstallStore` beside the existing enable state; uninstall runs a declarative cleanup through `ToolDataCleaner`. Five consumer surfaces read one predicate, `isInstalled(_:)`.

**Tech Stack:** Swift/SwiftUI, XCTest, UserDefaults, the existing `AtlasModule` enum (62 cases, feature names as raw values) and `FeatureService` FFI bridge.

## Global Constraints

- Runs after `docs/superpowers/plans/2026-07-29-remove-plugin-platform.md`.
- Both macOS schemes must pass: `Atlas Direct` / `Direct Debug` and `Atlas Store` / `Store Debug`.
- New Swift files are registered with `ruby platforms/macos/tools/add_launcher_files.rb`, which globs `Atlas/<dir>/*.swift` for a fixed directory list — `Tools` must be added to that list in Task 1.
- Tests use `UserDefaults(suiteName:)` and `FileManager` temporary directories. Never touch the real defaults domain or Application Support.
- Uninstall never rolls back. Failures are collected and reported; remaining steps still run.
- A tool that is not installed is never enabled. The store enforces this, not the UI.
- Work on branch `feat/official-tool-store`.

---

### Task 1: Lift ToolSection out of ContentView

**Files:**
- Create: `platforms/macos/Atlas/Tools/ToolSection.swift`
- Modify: `platforms/macos/Atlas/ContentView.swift` (delete the `private enum PrimaryPanelSection` at line 76 and the `fileprivate extension AtlasModule` at line 344)
- Modify: `platforms/macos/tools/add_launcher_files.rb` (add `Tools` to the directory list)

**Interfaces:**
- Produces: `enum ToolSection: Hashable, CaseIterable` with `var module: AtlasModule`, and `extension AtlasModule { var localizedTitle: String }` — both internal, both usable from `Atlas/Tools/`.

- [ ] **Step 1: Move the enum verbatim**

Cut `private enum PrimaryPanelSection: Hashable, CaseIterable { ... }` (30 cases plus its `module` property) from `ContentView.swift` into `platforms/macos/Atlas/Tools/ToolSection.swift`, renaming it `ToolSection` and dropping `private` / `fileprivate`:

```swift
import Foundation

/// A built-in tool that owns a settings page in the main window shell.
/// The 32 tools without a settings page have no case here.
enum ToolSection: Hashable, CaseIterable {
    // ... the 30 cases, unchanged ...

    var module: AtlasModule {
        // ... unchanged body ...
    }
}

extension AtlasModule {
    /// Chinese display title for the main window shell (the module's `title`
    /// stays English for existing panels/tests).
    var localizedTitle: String {
        // ... unchanged body, 62 cases ...
    }
}
```

- [ ] **Step 2: Rename every use**

```bash
cd platforms/macos
grep -rln "PrimaryPanelSection" Atlas AtlasTests | xargs sed -i '' 's/PrimaryPanelSection/ToolSection/g'
```

- [ ] **Step 3: Teach the registration script about Tools/**

In `platforms/macos/tools/add_launcher_files.rb`, change the directory list:

```ruby
%w[Launcher MainShell AIChat MenuPanel Plugins Tools].each do |dir|
```

If Task 2 of the removal plan already deleted `Plugins`, the list is `%w[Launcher MainShell AIChat MenuPanel Tools]`.

- [ ] **Step 4: Register, build, test**

```bash
ruby platforms/macos/tools/add_launcher_files.rb
cd platforms/macos && xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" test 2>&1 | grep -E "^/.*error:|TEST SUCCEEDED|TEST FAILED"
```

Expected: `** TEST SUCCEEDED **` with the same test count as before — this is a pure move.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "refactor(macos): lift ToolSection out of ContentView"
```

---

### Task 2: ToolInstallStore

**Files:**
- Create: `platforms/macos/Atlas/Tools/ToolInstallStore.swift`
- Create: `platforms/macos/AtlasTests/ToolInstallStoreTests.swift`

**Interfaces:**
- Produces:
  - `final class ToolInstallStore: ObservableObject`
  - `init(defaults: UserDefaults = .standard)`
  - `@Published private(set) var installed: Set<String>`
  - `func isInstalled(_ featureName: String) -> Bool`
  - `func install(_ featureName: String)`
  - `func uninstall(_ featureName: String)`
  - `func migrateIfNeeded(enabledFeatures: Set<String>, dashboardTools: [String], enabledWidgetFeatures: Set<String>)`

- [ ] **Step 1: Write the failing tests**

```swift
import XCTest
@testable import Atlas

@MainActor
final class ToolInstallStoreTests: XCTestCase {
    private var defaults: UserDefaults!
    private let suite = "ToolInstallStoreTests"

    override func setUp() {
        super.setUp()
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
        super.tearDown()
    }

    func testFreshInstallHasNothingInstalled() {
        let store = ToolInstallStore(defaults: defaults)
        XCTAssertTrue(store.installed.isEmpty)
        XCTAssertFalse(store.isInstalled("screenshot"))
    }

    func testInstallAndUninstallPersist() {
        let store = ToolInstallStore(defaults: defaults)
        store.install("screenshot")
        store.install("clipboard")
        XCTAssertTrue(ToolInstallStore(defaults: defaults).isInstalled("screenshot"))

        store.uninstall("screenshot")
        let reloaded = ToolInstallStore(defaults: defaults)
        XCTAssertFalse(reloaded.isInstalled("screenshot"))
        XCTAssertTrue(reloaded.isInstalled("clipboard"))
    }

    func testMigrationUnionsEnabledDashboardAndWidgets() {
        let store = ToolInstallStore(defaults: defaults)
        store.migrateIfNeeded(
            enabledFeatures: ["screenshot"],
            dashboardTools: ["clipboard"],
            enabledWidgetFeatures: ["monitoring"]
        )
        XCTAssertEqual(store.installed, ["screenshot", "clipboard", "monitoring"])
    }

    func testMigrationRunsOnlyOnce() {
        let first = ToolInstallStore(defaults: defaults)
        first.migrateIfNeeded(enabledFeatures: ["screenshot"], dashboardTools: [], enabledWidgetFeatures: [])
        first.uninstall("screenshot")

        let second = ToolInstallStore(defaults: defaults)
        second.migrateIfNeeded(enabledFeatures: ["screenshot"], dashboardTools: [], enabledWidgetFeatures: [])
        XCTAssertTrue(second.installed.isEmpty, "migration must not resurrect an uninstalled tool")
    }
}
```

- [ ] **Step 2: Run to verify failure**

Run: `cd platforms/macos && xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" test -only-testing:AtlasTests/ToolInstallStoreTests 2>&1 | grep -E "error:|TEST"`
Expected: build failure, `cannot find 'ToolInstallStore' in scope`.

- [ ] **Step 3: Implement**

```swift
import Foundation

/// Which built-in tools the user has installed. Only installed names are
/// persisted, so a fresh install starts empty.
@MainActor
final class ToolInstallStore: ObservableObject {
    private static let storageKey = "tools.installed"
    private static let migrationKey = "tools.installMigrated.v1"

    @Published private(set) var installed: Set<String> {
        didSet { save() }
    }

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        installed = Set(defaults.stringArray(forKey: Self.storageKey) ?? [])
    }

    func isInstalled(_ featureName: String) -> Bool {
        installed.contains(featureName)
    }

    func install(_ featureName: String) {
        guard !installed.contains(featureName) else { return }
        installed.insert(featureName)
    }

    func uninstall(_ featureName: String) {
        guard installed.contains(featureName) else { return }
        installed.remove(featureName)
    }

    /// One-time upgrade path: anything the user was already using counts as
    /// installed. Fresh installs never reach this because the flag is written
    /// on first run either way.
    func migrateIfNeeded(
        enabledFeatures: Set<String>,
        dashboardTools: [String],
        enabledWidgetFeatures: Set<String>
    ) {
        guard !defaults.bool(forKey: Self.migrationKey) else { return }
        defaults.set(true, forKey: Self.migrationKey)
        installed = enabledFeatures
            .union(dashboardTools)
            .union(enabledWidgetFeatures)
    }

    private func save() {
        defaults.set(installed.sorted(), forKey: Self.storageKey)
    }
}
```

- [ ] **Step 4: Run to verify pass**

Run the same command as Step 2.
Expected: `** TEST SUCCEEDED **`, 4 tests.

- [ ] **Step 5: Commit**

```bash
ruby platforms/macos/tools/add_launcher_files.rb
git add -A && git commit -m "feat(tools): add ToolInstallStore with one-time migration"
```

---

### Task 3: OfficialToolCatalog

**Files:**
- Create: `platforms/macos/Atlas/Tools/OfficialToolCatalog.swift`
- Create: `platforms/macos/AtlasTests/OfficialToolCatalogTests.swift`

**Interfaces:**
- Consumes: `ToolSection` and `AtlasModule.localizedTitle` from Task 1.
- Produces:
  - `struct OfficialTool: Identifiable` with `id: String`, `module: AtlasModule`, `title: String`, `summary: String`, `category: ShellToolGroup`, `icon: String`, `permissions: [ToolPermission]`, `settingsSection: ToolSection?`, `settingsLocations: [ToolDataLocation]`, `dataLocations: [ToolDataLocation]`
  - `enum OfficialToolCatalog { static let all: [OfficialTool]; static func tool(for featureName: String) -> OfficialTool? }`

`ToolDataLocation` is declared here and consumed by Task 4:

```swift
enum ToolDataLocation: Equatable {
    case defaults(keys: [String])
    case defaultsPrefix(String)
    case directory(relativePath: String)
    case file(relativePath: String)
    case keychain(service: String)
}
```

- [ ] **Step 1: Write the failing completeness test**

```swift
import XCTest
@testable import Atlas

final class OfficialToolCatalogTests: XCTestCase {
    func testCatalogCoversEveryModuleExactly() {
        let modules = Set(AtlasModule.allCases.map(\.featureName))
        let catalog = Set(OfficialToolCatalog.all.map(\.id))
        XCTAssertEqual(catalog, modules)
        XCTAssertEqual(OfficialToolCatalog.all.count, 62)
    }

    func testEverySettingsSectionIsReachableFromExactlyOneTool() {
        let sections = OfficialToolCatalog.all.compactMap(\.settingsSection)
        XCTAssertEqual(Set(sections).count, sections.count, "a settings page is claimed twice")
        XCTAssertEqual(Set(sections), Set(ToolSection.allCases))
    }

    func testLookupByFeatureName() {
        XCTAssertEqual(OfficialToolCatalog.tool(for: "screenshot")?.module, .screenshot)
        XCTAssertNil(OfficialToolCatalog.tool(for: "does-not-exist"))
    }

    func testDataLocationsAreRelativeAndScoped() {
        for tool in OfficialToolCatalog.all {
            for location in tool.settingsLocations + tool.dataLocations {
                switch location {
                case .directory(let path), .file(let path):
                    XCTAssertFalse(path.hasPrefix("/"), "\(tool.id): absolute path")
                    XCTAssertFalse(path.contains(".."), "\(tool.id): traversal")
                case .keychain(let service):
                    XCTAssertTrue(service.hasPrefix("ai.atlas."), "\(tool.id): foreign keychain service")
                case .defaults, .defaultsPrefix:
                    break
                }
            }
        }
    }
}
```

- [ ] **Step 2: Run to verify failure**

Run: `cd platforms/macos && xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" test -only-testing:AtlasTests/OfficialToolCatalogTests 2>&1 | grep -E "error:|TEST"`
Expected: `cannot find 'OfficialToolCatalog' in scope`.

- [ ] **Step 3: Implement the entry type and catalog**

```swift
import Foundation

enum ToolDataLocation: Equatable {
    case defaults(keys: [String])
    case defaultsPrefix(String)
    case directory(relativePath: String)
    case file(relativePath: String)
    case keychain(service: String)
}

struct OfficialTool: Identifiable {
    let module: AtlasModule
    let summary: String
    let category: ShellToolGroup
    let icon: String
    var permissions: [ToolPermission] = []
    var settingsSection: ToolSection?
    var settingsLocations: [ToolDataLocation] = []
    var dataLocations: [ToolDataLocation] = []

    var id: String { module.featureName }
    var title: String { module.localizedTitle }
}

/// The store's source of truth. Every registered feature appears exactly once;
/// `OfficialToolCatalogTests` fails the build if that stops being true.
enum OfficialToolCatalog {
    static let all: [OfficialTool] = [
        OfficialTool(
            module: .screenshot,
            summary: "区域、窗口、滚动截图与标注",
            category: .captureRecording,
            icon: "camera.viewfinder",
            permissions: [.screenRecording],
            settingsSection: .screenshot,
            settingsLocations: [.defaultsPrefix("Atlas.Screenshot")],
            dataLocations: [.directory(relativePath: "Screenshots")]
        ),
        // ... one entry per AtlasModule case ...
    ]

    private static let index: [String: OfficialTool] = Dictionary(
        uniqueKeysWithValues: all.map { ($0.id, $0) }
    )

    static func tool(for featureName: String) -> OfficialTool? {
        index[featureName]
    }
}
```

Fill in all 62 entries. For each: take `category` from the existing `ShellToolGroup.group(containing:)` mapping where the module has a `ToolSection`, otherwise assign the group that matches its purpose; take `permissions` from the existing `ContentView.permissions(for:)` switch; leave `settingsSection` nil for the 32 modules without a page; declare `settingsLocations` from the UserDefaults keys each tool already writes (grep for `UserDefaults.standard` in the tool's source file) and `dataLocations` only where the tool owns files or a keychain service.

- [ ] **Step 4: Run to verify pass**

Run the Step 2 command.
Expected: `** TEST SUCCEEDED **`, 4 tests. A mismatch in the first test names exactly which module is missing or extra.

- [ ] **Step 5: Commit**

```bash
ruby platforms/macos/tools/add_launcher_files.rb
git add -A && git commit -m "feat(tools): add the official tool catalog"
```

---

### Task 4: ToolDataCleaner

**Files:**
- Create: `platforms/macos/Atlas/Tools/ToolDataCleaner.swift`
- Create: `platforms/macos/AtlasTests/ToolDataCleanerTests.swift`

**Interfaces:**
- Consumes: `ToolDataLocation` from Task 3.
- Produces:
  - `struct ToolCleanupReport { let failures: [String]; var isClean: Bool }`
  - `struct ToolDataCleaner { init(root: URL, defaults: UserDefaults); func estimatedSize(of: [ToolDataLocation]) -> Int64; func clear(_ locations: [ToolDataLocation]) -> ToolCleanupReport }`

- [ ] **Step 1: Write the failing tests**

```swift
import XCTest
@testable import Atlas

final class ToolDataCleanerTests: XCTestCase {
    private var root: URL!
    private var defaults: UserDefaults!
    private let suite = "ToolDataCleanerTests"

    override func setUpWithError() throws {
        try super.setUpWithError()
        root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
        defaults.removePersistentDomain(forName: suite)
        try super.tearDownWithError()
    }

    func testClearsDefaultsByKeyAndPrefix() {
        defaults.set(1, forKey: "Atlas.Demo.a")
        defaults.set(2, forKey: "Atlas.Demo.b")
        defaults.set(3, forKey: "Keep.me")
        let cleaner = ToolDataCleaner(root: root, defaults: defaults)

        let report = cleaner.clear([.defaultsPrefix("Atlas.Demo")])

        XCTAssertTrue(report.isClean)
        XCTAssertNil(defaults.object(forKey: "Atlas.Demo.a"))
        XCTAssertNil(defaults.object(forKey: "Atlas.Demo.b"))
        XCTAssertNotNil(defaults.object(forKey: "Keep.me"))
    }

    func testClearsDirectoryAndReportsSize() throws {
        let dir = root.appendingPathComponent("Demo", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Data(repeating: 0, count: 2048).write(to: dir.appendingPathComponent("a.bin"))
        let cleaner = ToolDataCleaner(root: root, defaults: defaults)
        let location = ToolDataLocation.directory(relativePath: "Demo")

        XCTAssertGreaterThanOrEqual(cleaner.estimatedSize(of: [location]), 2048)
        XCTAssertTrue(cleaner.clear([location]).isClean)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.path))
    }

    func testRefusesPathEscape() throws {
        let outside = root.deletingLastPathComponent()
            .appendingPathComponent("must-survive.txt")
        try Data("x".utf8).write(to: outside)
        defer { try? FileManager.default.removeItem(at: outside) }
        let cleaner = ToolDataCleaner(root: root, defaults: defaults)

        let report = cleaner.clear([.file(relativePath: "../must-survive.txt")])

        XCTAssertFalse(report.isClean)
        XCTAssertTrue(FileManager.default.fileExists(atPath: outside.path))
    }

    func testRefusesForeignKeychainService() {
        let cleaner = ToolDataCleaner(root: root, defaults: defaults)
        let report = cleaner.clear([.keychain(service: "com.apple.something")])
        XCTAssertFalse(report.isClean)
    }

    func testOneFailureDoesNotStopTheRest() throws {
        defaults.set(1, forKey: "Atlas.Demo.a")
        let cleaner = ToolDataCleaner(root: root, defaults: defaults)

        let report = cleaner.clear([
            .file(relativePath: "../escape.txt"),
            .defaults(keys: ["Atlas.Demo.a"]),
        ])

        XCTAssertEqual(report.failures.count, 1)
        XCTAssertNil(defaults.object(forKey: "Atlas.Demo.a"))
    }
}
```

- [ ] **Step 2: Run to verify failure**

Run: `cd platforms/macos && xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" test -only-testing:AtlasTests/ToolDataCleanerTests 2>&1 | grep -E "error:|TEST"`
Expected: `cannot find 'ToolDataCleaner' in scope`.

- [ ] **Step 3: Implement**

```swift
import Foundation

struct ToolCleanupReport {
    let failures: [String]
    var isClean: Bool { failures.isEmpty }
}

/// Deletes a tool's settings and data. Every location is resolved against
/// `root` and refused if it escapes — one wrong catalog entry could otherwise
/// remove an unrelated directory in the user's home.
struct ToolDataCleaner {
    private let root: URL
    private let defaults: UserDefaults
    private let fileManager = FileManager.default

    init(root: URL, defaults: UserDefaults = .standard) {
        self.root = root.standardizedFileURL
        self.defaults = defaults
    }

    static func applicationSupportRoot() -> URL {
        (try? FileManager.default.url(
            for: .applicationSupportDirectory,
            in: .userDomainMask,
            appropriateFor: nil,
            create: true
        ).appendingPathComponent("Atlas", isDirectory: true))
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
    }

    func estimatedSize(of locations: [ToolDataLocation]) -> Int64 {
        locations.reduce(into: Int64(0)) { total, location in
            switch location {
            case .directory(let path), .file(let path):
                guard let url = try? resolve(path) else { return }
                total += size(of: url)
            case .defaults, .defaultsPrefix, .keychain:
                break
            }
        }
    }

    func clear(_ locations: [ToolDataLocation]) -> ToolCleanupReport {
        var failures: [String] = []
        for location in locations {
            do {
                try clear(location)
            } catch {
                failures.append(error.localizedDescription)
            }
        }
        return ToolCleanupReport(failures: failures)
    }

    private func clear(_ location: ToolDataLocation) throws {
        switch location {
        case .defaults(let keys):
            keys.forEach { defaults.removeObject(forKey: $0) }
        case .defaultsPrefix(let prefix):
            for key in defaults.dictionaryRepresentation().keys where key.hasPrefix(prefix) {
                defaults.removeObject(forKey: key)
            }
        case .directory(let path), .file(let path):
            let url = try resolve(path)
            guard fileManager.fileExists(atPath: url.path) else { return }
            try fileManager.removeItem(at: url)
        case .keychain(let service):
            guard service.hasPrefix("ai.atlas.") else {
                throw CleanupError.foreignKeychainService(service)
            }
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
            ]
            let status = SecItemDelete(query as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else {
                throw CleanupError.keychain(status)
            }
        }
    }

    private func resolve(_ relativePath: String) throws -> URL {
        guard !relativePath.hasPrefix("/") else {
            throw CleanupError.escapedRoot(relativePath)
        }
        let candidate = root.appendingPathComponent(relativePath).standardizedFileURL
        guard candidate.path.hasPrefix(root.path + "/") else {
            throw CleanupError.escapedRoot(relativePath)
        }
        return candidate
    }

    private func size(of url: URL) -> Int64 {
        guard let values = try? url.resourceValues(forKeys: [.isDirectoryKey]) else { return 0 }
        if values.isDirectory == true {
            guard let enumerator = fileManager.enumerator(
                at: url,
                includingPropertiesForKeys: [.totalFileAllocatedSizeKey]
            ) else { return 0 }
            return enumerator.reduce(into: Int64(0)) { total, item in
                guard let fileURL = item as? URL,
                      let size = try? fileURL.resourceValues(forKeys: [.totalFileAllocatedSizeKey])
                          .totalFileAllocatedSize else { return }
                total += Int64(size)
            }
        }
        let size = (try? url.resourceValues(forKeys: [.totalFileAllocatedSizeKey])
            .totalFileAllocatedSize) ?? 0
        return Int64(size)
    }

    private enum CleanupError: LocalizedError {
        case escapedRoot(String)
        case foreignKeychainService(String)
        case keychain(OSStatus)

        var errorDescription: String? {
            switch self {
            case .escapedRoot(let path): return "路径越界:\(path)"
            case .foreignKeychainService(let service): return "非 Atlas 钥匙串项:\(service)"
            case .keychain(let status): return "钥匙串清理失败(\(status))"
            }
        }
    }
}
```

- [ ] **Step 4: Run to verify pass**

Run the Step 2 command.
Expected: `** TEST SUCCEEDED **`, 5 tests.

- [ ] **Step 5: Commit**

```bash
ruby platforms/macos/tools/add_launcher_files.rb
git add -A && git commit -m "feat(tools): add ToolDataCleaner with path-escape refusal"
```

---

### Task 5: Store filtering as pure functions

**Files:**
- Create: `platforms/macos/Atlas/Tools/ToolStoreFilter.swift`
- Create: `platforms/macos/AtlasTests/ToolStoreFilterTests.swift`

**Interfaces:**
- Consumes: `OfficialTool` from Task 3.
- Produces:
  - `enum ToolStoreSort: String, CaseIterable { case uninstalledFirst, installedFirst, name }`
  - `enum ToolStoreFilter { static func apply(tools:query:category:sort:isInstalled:) -> [OfficialTool] }`

- [ ] **Step 1: Write the failing tests**

```swift
import XCTest
@testable import Atlas

final class ToolStoreFilterTests: XCTestCase {
    private let tools = OfficialToolCatalog.all

    func testSearchMatchesTitleAndSummary() {
        let result = ToolStoreFilter.apply(
            tools: tools, query: "截图", category: nil,
            sort: .name, isInstalled: { _ in false }
        )
        XCTAssertTrue(result.contains { $0.id == "screenshot" })
        XCTAssertFalse(result.contains { $0.id == "totp" })
    }

    func testCategoryNarrowsResults() {
        let result = ToolStoreFilter.apply(
            tools: tools, query: "", category: .captureRecording,
            sort: .name, isInstalled: { _ in false }
        )
        XCTAssertFalse(result.isEmpty)
        XCTAssertTrue(result.allSatisfy { $0.category == .captureRecording })
    }

    func testUninstalledFirstPutsInstalledLast() {
        let installed: Set<String> = ["screenshot"]
        let result = ToolStoreFilter.apply(
            tools: tools, query: "", category: nil,
            sort: .uninstalledFirst, isInstalled: { installed.contains($0) }
        )
        XCTAssertEqual(result.last?.id, "screenshot")
    }

    func testInstalledFirstPutsInstalledFirst() {
        let installed: Set<String> = ["screenshot"]
        let result = ToolStoreFilter.apply(
            tools: tools, query: "", category: nil,
            sort: .installedFirst, isInstalled: { installed.contains($0) }
        )
        XCTAssertEqual(result.first?.id, "screenshot")
    }
}
```

- [ ] **Step 2: Run to verify failure**

Run: `cd platforms/macos && xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" test -only-testing:AtlasTests/ToolStoreFilterTests 2>&1 | grep -E "error:|TEST"`
Expected: `cannot find 'ToolStoreFilter' in scope`.

- [ ] **Step 3: Implement**

```swift
import Foundation

enum ToolStoreSort: String, CaseIterable, Identifiable {
    case uninstalledFirst
    case installedFirst
    case name

    var id: String { rawValue }

    var title: String {
        switch self {
        case .uninstalledFirst: return "未安装优先"
        case .installedFirst: return "已安装优先"
        case .name: return "名称"
        }
    }
}

enum ToolStoreFilter {
    static func apply(
        tools: [OfficialTool],
        query: String,
        category: ShellToolGroup?,
        sort: ToolStoreSort,
        isInstalled: (String) -> Bool
    ) -> [OfficialTool] {
        let trimmed = query.trimmingCharacters(in: .whitespaces)
        let matched = tools.filter { tool in
            guard category == nil || tool.category == category else { return false }
            guard !trimmed.isEmpty else { return true }
            return tool.title.localizedCaseInsensitiveContains(trimmed)
                || tool.summary.localizedCaseInsensitiveContains(trimmed)
                || tool.module.title.localizedCaseInsensitiveContains(trimmed)
        }
        switch sort {
        case .name:
            return matched.sorted { $0.title < $1.title }
        case .uninstalledFirst:
            return matched.sorted { lhs, rhs in
                let l = isInstalled(lhs.id), r = isInstalled(rhs.id)
                return l == r ? lhs.title < rhs.title : (!l && r)
            }
        case .installedFirst:
            return matched.sorted { lhs, rhs in
                let l = isInstalled(lhs.id), r = isInstalled(rhs.id)
                return l == r ? lhs.title < rhs.title : (l && !r)
            }
        }
    }
}
```

- [ ] **Step 4: Run to verify pass, then commit**

```bash
cd platforms/macos && xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" test -only-testing:AtlasTests/ToolStoreFilterTests 2>&1 | grep -E "TEST SUCCEEDED|TEST FAILED"
cd ../.. && ruby platforms/macos/tools/add_launcher_files.rb
git add -A && git commit -m "feat(tools): add store filtering and sorting"
```

---

### Task 6: Store and detail pages

**Files:**
- Create: `platforms/macos/Atlas/Tools/ToolStoreView.swift`
- Create: `platforms/macos/Atlas/Tools/ToolDetailView.swift`
- Create: `platforms/macos/Atlas/Tools/ToolUninstallSheet.swift`

**Interfaces:**
- Consumes: Tasks 2-5.
- Produces:
  - `struct ToolStoreView: View` — `init(installStore:isEnabled:setEnabled:uninstall:settingsPage:)`
  - `struct ToolDetailView: View`
  - `struct ToolUninstallSheet: View`

Callbacks, so the views stay free of `ContentView`'s state:

```swift
typealias ToolEnabledLookup = (String) -> Bool
typealias ToolEnabledSetter = (String, Bool) -> Void
typealias ToolUninstaller = (OfficialTool, Bool) -> ToolCleanupReport   // (tool, alsoDeleteData)
typealias ToolSettingsPageBuilder = (ToolSection) -> AnyView
```

- [ ] **Step 1: Build the store page**

```swift
import SwiftUI

struct ToolStoreView: View {
    @ObservedObject var installStore: ToolInstallStore
    let isEnabled: ToolEnabledLookup
    let setEnabled: ToolEnabledSetter
    let uninstall: ToolUninstaller
    let settingsPage: ToolSettingsPageBuilder

    @State private var query = ""
    @State private var category: ShellToolGroup?
    @State private var sort: ToolStoreSort = .uninstalledFirst
    @State private var selected: OfficialTool?

    private var visible: [OfficialTool] {
        ToolStoreFilter.apply(
            tools: OfficialToolCatalog.all,
            query: query,
            category: category,
            sort: sort,
            isInstalled: { installStore.isInstalled($0) }
        )
    }

    var body: some View {
        Group {
            if let selected {
                ToolDetailView(
                    tool: selected,
                    installStore: installStore,
                    isEnabled: isEnabled,
                    setEnabled: setEnabled,
                    uninstall: uninstall,
                    settingsPage: settingsPage,
                    onBack: { self.selected = nil }
                )
            } else {
                storeList
            }
        }
    }

    private var storeList: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                header
                LazyVGrid(
                    columns: [GridItem(.adaptive(minimum: 230), spacing: 12)],
                    alignment: .leading,
                    spacing: 12
                ) {
                    ForEach(visible) { tool in
                        card(tool)
                    }
                }
            }
            .padding(14)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("商店").font(.title3.weight(.semibold))
                    Text("已安装 \(installStore.installed.count) / 共 \(OfficialToolCatalog.all.count)")
                        .font(.caption).foregroundColor(.secondary)
                }
                Spacer()
                Picker("", selection: $sort) {
                    ForEach(ToolStoreSort.allCases) { Text($0.title).tag($0) }
                }
                .labelsHidden()
                .frame(width: 130)
                .focusable(false)
            }

            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundColor(.secondary)
                TextField("搜索工具", text: $query).textFieldStyle(.plain)
            }
            .padding(.horizontal, 8)
            .frame(height: 26)
            .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 7))
            .frame(maxWidth: 280)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    chip(nil, label: "全部")
                    ForEach(ShellToolGroup.allCases) { group in
                        chip(group, label: group.title)
                    }
                }
            }
        }
    }

    private func chip(_ group: ShellToolGroup?, label: String) -> some View {
        Button { category = group } label: {
            Text(label)
                .font(.caption)
                .padding(.horizontal, 10).padding(.vertical, 4)
                .background(Capsule().fill(
                    category == group ? Color.accentColor.opacity(0.2) : Color.primary.opacity(0.06)
                ))
        }
        .buttonStyle(.plain)
        .focusable(false)
    }

    private func card(_ tool: OfficialTool) -> some View {
        let installed = installStore.isInstalled(tool.id)
        let running = installed && isEnabled(tool.id)
        return Button { selected = tool } label: {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    Image(systemName: tool.icon).font(.system(size: 14, weight: .medium))
                    Text(tool.title).font(.system(size: 13, weight: .semibold)).lineLimit(1)
                    Spacer()
                    Text("官方")
                        .font(.system(size: 9, weight: .semibold))
                        .padding(.horizontal, 5).padding(.vertical, 2)
                        .background(Capsule().fill(Color.accentColor.opacity(0.16)))
                }
                Text(tool.summary)
                    .font(.caption).foregroundColor(.secondary)
                    .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                HStack(spacing: 6) {
                    Text(tool.category.title).font(.caption2).foregroundColor(.secondary)
                    Spacer()
                    Text(running ? "运行中" : (installed ? "已安装" : "未安装"))
                        .font(.caption2)
                        .foregroundColor(running ? .green : (installed ? .secondary : .accentColor))
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .focusable(false)
        .glassCard(cornerRadius: 14, padding: 14)
    }
}
```

- [ ] **Step 2: Build the detail page**

```swift
import SwiftUI

struct ToolDetailView: View {
    let tool: OfficialTool
    @ObservedObject var installStore: ToolInstallStore
    let isEnabled: ToolEnabledLookup
    let setEnabled: ToolEnabledSetter
    let uninstall: ToolUninstaller
    let settingsPage: ToolSettingsPageBuilder
    let onBack: () -> Void

    @State private var showUninstall = false
    @State private var cleanupFailures: [String] = []

    private var installed: Bool { installStore.isInstalled(tool.id) }
    private var enabled: Bool { installed && isEnabled(tool.id) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Button { onBack() } label: {
                    Label("商店", systemImage: "chevron.left").font(.system(size: 12, weight: .medium))
                }
                .buttonStyle(.plain)
                .focusable(false)

                HStack(spacing: 10) {
                    Image(systemName: tool.icon).font(.system(size: 22))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(tool.title).font(.title3.weight(.semibold))
                        Text("官方 · \(tool.category.title)").font(.caption).foregroundColor(.secondary)
                    }
                    Spacer()
                    actions
                }

                Text(tool.summary).font(.callout).foregroundColor(.secondary)

                if !cleanupFailures.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(cleanupFailures, id: \.self) { failure in
                            Label(failure, systemImage: "exclamationmark.triangle.fill")
                                .font(.caption).foregroundColor(.orange)
                        }
                    }
                }

                if !tool.permissions.isEmpty {
                    PermissionStatusSection(permissions: tool.permissions)
                }

                if let section = tool.settingsSection {
                    settingsPage(section)
                        .disabled(!enabled)
                        .opacity(enabled ? 1 : 0.45)
                        .overlay(alignment: .topLeading) {
                            if !enabled {
                                Text("启用后可配置").font(.caption).foregroundColor(.secondary)
                            }
                        }
                }
            }
            .padding(16)
            .frame(maxWidth: 720, alignment: .leading)
        }
        .sheet(isPresented: $showUninstall) {
            ToolUninstallSheet(tool: tool) { alsoDeleteData in
                let report = uninstall(tool, alsoDeleteData)
                cleanupFailures = report.failures
                showUninstall = false
                if report.isClean { onBack() }
            } onCancel: {
                showUninstall = false
            }
        }
    }

    @ViewBuilder
    private var actions: some View {
        if installed {
            HStack(spacing: 10) {
                Toggle("", isOn: Binding(
                    get: { enabled },
                    set: { setEnabled(tool.id, $0) }
                ))
                .labelsHidden().toggleStyle(.switch).controlSize(.small)
                Button("卸载") { showUninstall = true }
                    .buttonStyle(.bordered)
                    .focusable(false)
            }
        } else {
            Button("安装") { installStore.install(tool.id) }
                .buttonStyle(.borderedProminent)
                .focusable(false)
        }
    }
}
```

- [ ] **Step 3: Build the uninstall sheet**

```swift
import SwiftUI

struct ToolUninstallSheet: View {
    let tool: OfficialTool
    let onConfirm: (Bool) -> Void
    let onCancel: () -> Void

    @State private var alsoDeleteData = false
    @State private var sizeText: String?

    private var hasData: Bool { !tool.dataLocations.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("卸载「\(tool.title)」？").font(.headline)
            Text("将关闭该功能,并从工具台、快捷命令、菜单栏面板移除。设置项会被清除。")
                .font(.callout).foregroundColor(.secondary)
                .fixedSize(horizontal: false, vertical: true)

            if hasData {
                Toggle(isOn: $alsoDeleteData) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("同时删除数据")
                        Text(sizeText ?? "计算中…").font(.caption).foregroundColor(.secondary)
                    }
                }
                .toggleStyle(.checkbox)
            }

            HStack {
                Spacer()
                Button("取消", action: onCancel).keyboardShortcut(.cancelAction)
                Button("卸载") { onConfirm(alsoDeleteData) }
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(18)
        .frame(width: 420)
        .task { await computeSize() }
    }

    private func computeSize() async {
        guard hasData else { return }
        let locations = tool.dataLocations
        let bytes = await Task.detached(priority: .userInitiated) {
            ToolDataCleaner(root: ToolDataCleaner.applicationSupportRoot())
                .estimatedSize(of: locations)
        }.value
        sizeText = bytes > 0
            ? ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file)
            : "无本地数据"
    }
}
```

- [ ] **Step 4: Register, build, commit**

```bash
ruby platforms/macos/tools/add_launcher_files.rb
cd platforms/macos && xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" build 2>&1 | grep -E "^/.*error:|BUILD SUCCEEDED"
cd ../.. && git add -A && git commit -m "feat(tools): add the store, detail, and uninstall views"
```

---

### Task 7: Wire the store into the shell and rename the tab

**Files:**
- Modify: `platforms/macos/Atlas/MainShell/ShellTab.swift`
- Modify: `platforms/macos/Atlas/MainShell/PluginsTab.swift` → rename to `ToolsTab.swift`
- Modify: `platforms/macos/Atlas/ContentView.swift`
- Modify: `platforms/macos/AtlasTests/ShellTabTests.swift`

**Interfaces:**
- Consumes: Tasks 2-6.
- Produces: a Tools tab whose sidebar is `工具台 / 快捷命令 / 商店`, with the uninstall transaction wired in `ContentView`.

- [ ] **Step 1: Rename the tab**

In `ShellTab.swift`, rename `case plugins` to `case tools`, its title to `loc("工具", "Tools")`, and its icon to `"wrench.and.screwdriver"`. Update `ShellTabTests` accordingly:

```swift
        XCTAssertEqual(ShellTab.allCases, [.general, .tools, .ai, .about])
        XCTAssertEqual(ShellTab.allCases.map(\.title), ["通用", "工具", "AI", "关于"])
```

- [ ] **Step 2: Rename PluginsTab to ToolsTab and give it the store row**

```bash
git mv platforms/macos/Atlas/MainShell/PluginsTab.swift platforms/macos/Atlas/MainShell/ToolsTab.swift
cd platforms/macos && grep -rl "PluginsTab" Atlas AtlasTests | xargs sed -i '' 's/PluginsTab/ToolsTab/g'
```

Then in `ToolsTab.swift` replace the `Selection` enum and sidebar body:

```swift
    enum Selection: Hashable {
        case dashboard
        case commands
        case store
    }
```

```swift
                sidebarHeader(loc("工具", "Tools"))
                sidebarRow(.dashboard, title: loc("工具台", "Dashboard"), icon: "square.grid.2x2")
                sidebarRow(.commands, title: loc("快捷命令", "Shortcuts"), icon: "command")
                sidebarRow(.store, title: loc("商店", "Store"), icon: "shippingbox")
```

Delete the `toolEntries` property, the "工具设置" header block, and the `case .tool(let tag)` arm; add `storeView: () -> AnyView` and a `case .store: storeView()` arm.

- [ ] **Step 3: Wire it in ContentView**

Add the store to `ContentView`:

```swift
    @StateObject private var toolInstallStore = ToolInstallStore()
```

Pass the store view into `ToolsTab`:

```swift
                storeView: {
                    AnyView(ToolStoreView(
                        installStore: self.toolInstallStore,
                        isEnabled: { self.isFeatureEnabled(AtlasModule(rawValue: $0) ?? .plugins) },
                        setEnabled: { name, enabled in
                            guard let module = AtlasModule(rawValue: name) else { return }
                            self.setFeature(module, enabled: enabled)
                        },
                        uninstall: { tool, alsoDeleteData in self.performUninstall(tool, alsoDeleteData) },
                        settingsPage: { section in AnyView(self.toolSettingsPage(section)) }
                    ))
                }
```

`toolSettingsPage(_:)` is the former `pluginsToolPage(_:)` body, taking a `ToolSection` directly:

```swift
    private func toolSettingsPage(_ section: ToolSection) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            primaryPanelSection(section).glassCard(padding: 12)
        }
    }
```

The uninstall transaction, in the order the spec fixes:

```swift
    private func performUninstall(_ tool: OfficialTool, _ alsoDeleteData: Bool) -> ToolCleanupReport {
        setFeature(tool.module, enabled: false)

        let cleaner = ToolDataCleaner(root: ToolDataCleaner.applicationSupportRoot())
        var failures = cleaner.clear(tool.settingsLocations).failures
        if alsoDeleteData {
            failures += cleaner.clear(tool.dataLocations).failures
        }

        dashboardTools.removeAll { $0 == tool.id }
        ShellToolPrefs.saveDashboard(dashboardTools)
        favoriteShellTools.remove(tool.id)
        ShellToolPrefs.saveFavorites(favoriteShellTools)
        menuWidgetStore.removeWidgets(forFeature: tool.id)

        toolInstallStore.uninstall(tool.id)
        return ToolCleanupReport(failures: failures)
    }
```

- [ ] **Step 4: Run the migration at launch**

In `ContentView`'s `.task` or `onAppear` that already loads features, add:

```swift
        toolInstallStore.migrateIfNeeded(
            enabledFeatures: Set(features.filter(\.isEnabled).map(\.name)),
            dashboardTools: dashboardTools,
            enabledWidgetFeatures: menuWidgetStore.enabledFeatureNames()
        )
```

- [ ] **Step 5: Add `removeWidgets(forFeature:)` and `enabledFeatureNames()` to WidgetStore**

```swift
    /// Feature name backing each widget kind, for install-state filtering.
    static func featureName(for kind: WidgetKind) -> String {
        switch kind {
        case .gauges: return "monitoring"
        case .network: return "network-monitor"
        case .processTop: return "monitoring"
        case .calendar: return "calendar"
        case .deviceBattery: return "bluetooth-battery"
        }
    }

    func enabledFeatureNames() -> Set<String> {
        Set(enabled.map { Self.featureName(for: $0) })
    }

    func removeWidgets(forFeature featureName: String) {
        for kind in WidgetKind.allCases where Self.featureName(for: kind) == featureName {
            remove(kind)
        }
    }
```

- [ ] **Step 6: Build and test**

```bash
ruby platforms/macos/tools/add_launcher_files.rb
cd platforms/macos
xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" test 2>&1 | grep -E "^/.*error:|TEST SUCCEEDED|TEST FAILED"
```

Expected: `** TEST SUCCEEDED **`.

- [ ] **Step 7: Commit**

```bash
git add -A && git commit -m "feat(tools): replace the plugins tab with the tool store"
```

---

### Task 8: Filter the five consumer surfaces

**Files:**
- Modify: `platforms/macos/Atlas/ContentView.swift` (`orderedPrimarySections`, the dashboard library picker)
- Modify: `platforms/macos/Atlas/MenuPanel/WidgetGalleryView.swift`
- Modify: `platforms/macos/Atlas/AtlasApp.swift` (provider adapters)
- Modify: `platforms/macos/Atlas/Launcher/LauncherPanelController.swift`
- Create: `platforms/macos/AtlasTests/ToolInstallFilteringTests.swift`

**Interfaces:**
- Consumes: `ToolInstallStore` from Task 2.
- Produces: `CommandProviderAdapter` gains `let featureName: String?`; the launcher controller gains `var isToolInstalled: ((String) -> Bool)?`.

- [ ] **Step 1: Write the failing tests**

```swift
import XCTest
@testable import Atlas

@MainActor
final class ToolInstallFilteringTests: XCTestCase {
    private var defaults: UserDefaults!
    private let suite = "ToolInstallFilteringTests"

    override func setUp() {
        super.setUp()
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
        super.tearDown()
    }

    func testSectionsAreFilteredByInstallState() {
        let store = ToolInstallStore(defaults: defaults)
        store.install("screenshot")

        let visible = ToolSection.allCases.filter { store.isInstalled($0.module.featureName) }

        XCTAssertEqual(visible, [.screenshot])
    }

    func testWidgetFeatureMappingCoversEveryKind() {
        for kind in WidgetKind.allCases {
            let feature = WidgetStore.featureName(for: kind)
            XCTAssertNotNil(AtlasModule(rawValue: feature), "\(kind) maps to an unknown feature")
        }
    }
}
```

- [ ] **Step 2: Run to verify failure**

Run: `cd platforms/macos && xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" test -only-testing:AtlasTests/ToolInstallFilteringTests 2>&1 | grep -E "error:|TEST"`
Expected: failure on `WidgetStore.featureName` if Task 7 Step 5 was skipped, otherwise a passing first test and the suite runs.

- [ ] **Step 3: Filter the dashboard picker and menu bar rows**

In `ContentView.orderedPrimarySections()`:

```swift
    private func orderedPrimarySections() -> [ToolSection] {
        orderedPrimarySectionsUnfiltered().filter {
            toolInstallStore.isInstalled($0.module.featureName)
                && popoverHiddenTools.contains($0.module.featureName) == false
        }
    }
```

- [ ] **Step 4: Filter the widget gallery**

In `WidgetGalleryView`, wrap the `ForEach(WidgetKind.allCases)` body:

```swift
            ForEach(WidgetKind.allCases.filter { isFeatureInstalled(WidgetStore.featureName(for: $0)) }) { kind in
```

adding `let isFeatureInstalled: (String) -> Bool` to the view and passing `{ toolInstallStore.isInstalled($0) }` from `WidgetBoardPanel`.

- [ ] **Step 5: Filter launcher commands and hotkeys**

Add to `CommandProviderAdapter`:

```swift
    /// The feature backing this provider, when it has one. Providers without a
    /// feature (calculator, emoji, encoding) are launcher-native and always on.
    let featureName: String?
```

In `LauncherPanelController`:

```swift
    var isToolInstalled: ((String) -> Bool)?
```

and extend the coordinator predicate set in `AtlasApp` so an adapter whose `featureName` is not installed contributes no items, and `registerCommandHotkeys()` skips commands from uninstalled tools.

- [ ] **Step 6: Run the suites and commit**

```bash
ruby platforms/macos/tools/add_launcher_files.rb
cd platforms/macos
xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" test 2>&1 | grep -E "TEST SUCCEEDED|TEST FAILED"
xcodebuild -project Atlas.xcodeproj -scheme "Atlas Store" -configuration "Store Debug" test 2>&1 | grep -E "TEST SUCCEEDED|TEST FAILED"
cd ../.. && git add -A && git commit -m "feat(tools): filter every surface by install state"
```

---

### Task 9: Final verification and merge

**Files:**
- Modify: `CLAUDE.md` (the `MainShell/` and `MenuPanel/` bullets describing the tabs)

- [ ] **Step 1: Update CLAUDE.md**

Replace the `插件 = sidebar layout (PluginsTab: ...)` description with:

```markdown
工具 = sidebar layout (`ToolsTab`: 工具台 dashboard / `CommandsTableView` shortcuts / `ToolStoreView` store). The 62 built-in tools are installed, enabled, and uninstalled from the store; `Atlas/Tools/` holds the catalog, install state, and cleanup.
```

- [ ] **Step 2: Full gate**

```bash
cargo fmt --all --check && echo FMT_OK
cargo clippy --workspace --all-targets 2>&1 | grep -E "^warning: unused|^error" | head
cargo test --workspace 2>&1 | grep -E "^error|test result: FAILED" | head
cd platforms/macos
xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" test 2>&1 | grep -E "Executed [0-9]+ tests, with|TEST SUCCEEDED|TEST FAILED"
xcodebuild -project Atlas.xcodeproj -scheme "Atlas Store" -configuration "Store Debug" test 2>&1 | grep -E "Executed [0-9]+ tests, with|TEST SUCCEEDED|TEST FAILED"
```

Expected: `FMT_OK`, no clippy or cargo output, `** TEST SUCCEEDED **` twice.

- [ ] **Step 3: Manual smoke**

```bash
cd platforms/macos && xcodebuild -project Atlas.xcodeproj -scheme "Atlas Direct" -configuration "Direct Debug" build
pkill -x Atlas; open ~/Library/Developer/Xcode/DerivedData/Atlas-*/Build/Products/Direct\ Debug/Atlas.app
```

Verify: the tab reads 工具; the store lists 62 tools with 官方 badges; installing one makes it appear on the dashboard picker and in shortcuts; enabling it prompts for permissions only then; uninstalling with the data checkbox removes its files.

- [ ] **Step 4: Commit and merge**

```bash
git add -A && git commit -m "docs: describe the tool store in CLAUDE.md"
git checkout main
git merge --ff-only feat/official-tool-store
git branch -d feat/official-tool-store
```
