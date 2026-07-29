# Official Tool Store

**Date:** 2026-07-29
**Status:** Approved for planning
**Target:** Atlas Store and Atlas Direct on macOS
**Supersedes:** the third-party plugin platform (see §1)

## 1. Summary

Atlas drops the third-party plugin platform and reshapes its 62 built-in tools
into official tools that users install, enable, and uninstall from an in-app
store, in the manner of MacTools.

Two changes land together:

1. Every third-party plugin subsystem is removed from `main` after being
   archived on a branch — roughly 22,400 lines across Rust crates, the Swift
   plugin layer, and the JavaScript packages.
2. The sidebar's static "Tool Settings" list is replaced by a store. A tool that
   is not installed appears nowhere except the store.

The built-in tools stay natively compiled. "Install" and "uninstall" are
registration and cleanup operations, not code download — Atlas ships the code
either way.

## 2. Goals

1. One place to discover, install, configure, and remove tools.
2. A fresh install starts empty; users pay permission and resource cost only for
   tools they choose.
3. Uninstall genuinely removes a tool from every surface and clears its
   settings, optionally its data.
4. Adding a feature to the Rust registry without adding it to the store catalog
   is a test failure, not a silent gap.

## 3. Non-goals

- Downloading tool code at runtime. Dynamic modules stay out; `atlas-module-loader`
  and `atlas-module-sdk` are deleted with the rest.
- Third-party extensibility in any form. The plugin API, its runtimes, signing,
  packaging, capability broker, and the Raycast compatibility layer all go.
- Per-tool versioning. A tool's version is the app's version.
- Rewriting the 30 existing SwiftUI settings pages. They are reachable from a
  new place; their internals do not change.

## 4. Decisions

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | Third-party plugin code is archived on `archive/third-party-plugins` and removed from `main`. | The platform has no consumers left. Keeping it costs review surface, build time, and a security boundary nobody uses. |
| D2 | Official tools stay statically compiled. Install/uninstall are registration plus cleanup. | Users asked for native tools, not plugin-API tools. Dynamic native modules would mean shipping SwiftUI views across a dylib boundary — a fragile Swift ABI surface for no user-visible gain. |
| D3 | `atlas-ui-schema` is deleted. | Its only purpose was declarative UI for third-party plugins. Native tools are hand-written SwiftUI. |
| D4 | Two independent states: installed and enabled. | Installing should not trigger permission prompts. Enabling is when a tool starts polling, listening, or asking for access. |
| D5 | Install state persists in Swift (`ToolInstallStore`), beside the existing `FeatureStateStore`. | Install and enable are twin states; splitting them across the FFI boundary would make every transition a two-phase commit. |
| D6 | The store catalog covers all 62 registered features. | A curated subset creates features that are registered but unreachable. |
| D7 | A fresh install has nothing installed. Upgrades migrate once. | Empty-by-default is the point of a store. Existing users must not lose working tools. |
| D8 | Uninstall offers an opt-in "also delete data" checkbox. | Matches the common expectation for removing an application, without destroying screenshot libraries by accident. |
| D9 | The plugins tab is renamed to Tools; the market page becomes the store. | With no third-party plugins, "plugins" describes nothing. |
| D10 | Both distributions show the store. | Nothing is downloaded, so the App Store build has no reason to hide it. The `#if !ATLAS_STORE` guard on the market row is removed. |

## 5. Removal scope

### 5.1 Archived, then deleted

| Layer | Content | Lines |
|---|---|---|
| Rust crates | `atlas-plugin-host` | 8,957 |
| | `atlas-plugin-runner` | 1,867 |
| | `atlas-plugin-builder` | 1,758 |
| | `atlas-ui-schema` | 1,364 |
| | `atlas-plugin-package` | 1,307 |
| | `atlas-plugin-js` | 624 |
| | `atlas-plugin-protocol` | 351 |
| | `atlas-module-loader`, `atlas-module-sdk` | 379 |
| Rust tooling | `tools/atlas-plugin` | 485 |
| FFI | `executable-plugins` and `dynamic-modules` features, 44 UDL declarations | — |
| Swift | `Atlas/Plugins/` (15 files) | 4,285 |
| JavaScript | `packages/atlas-api`, `atlas-raycast-compat`, `atlas-react-renderer`, the pnpm workspace, the root `package.json` | 985 |
| Scripts | `scripts/test_raycast_compat.sh` and the plugin soak and fuzz gates | — |

The archive branch is cut from `main` at `bea566b` before any deletion, pushed,
and never updated again. Its `archive/` prefix marks it read-only.

### 5.2 Kept

`atlas-core`'s `features.rs` registry — the 62 entries are the store's primary
keys — plus `FeatureService`, `FeatureStateStore`, and every tool implementation.

### 5.3 Consequences to handle

- The pnpm workspace disappears. `docs/BUILDING.md`'s JavaScript gate section is
  rewritten.
- `DistributionPolicy.allowsExecutablePlugins` loses its meaning. The Store and
  Direct schemes remain (they differ in signing and notarization) but no longer
  differ in plugin capability.
- Roughly 200 plugin-platform tests are deleted with their subjects. The total
  test count drops; this is expected, not a regression.

## 6. State model

Three states composed from two orthogonal booleans:

```
not installed        → visible only in the store
installed, disabled  → card, detail page, and settings visible; nothing runs
installed, enabled   → running
```

### 6.1 Storage

- **Install state:** `ToolInstallStore` (Swift), UserDefaults key
  `tools.installed`, holding only the installed feature names. Absence means not
  installed, so a fresh install is empty by construction.
- **Enable state:** unchanged — `FeatureStateStore` plus the Rust
  `FeatureManager`.

### 6.2 Invariants

Enforced in the store, not left to the UI:

1. Not installed implies not enabled. Uninstall disables first, then drops the
   install record. The reverse order can leave a background task running for a
   tool the user believes is gone.
2. Installing leaves the tool disabled. Permission prompts happen when the user
   enables it — the point of installing on demand.
3. An enable request for an uninstalled tool is refused and logged. The UI never
   offers that path, but the FFI and the command palette can both reach it.

Disabling is not uninstalling. A disabled tool keeps its dashboard card, its
store card, and its settings; the card reports that it is off. Only uninstall
removes it from surfaces and deletes anything.

### 6.3 Migration

One-time, guarded by `tools.installMigrated.v1`. A tool counts as installed if
any of the following holds:

- its feature is currently enabled;
- it appears in `ShellToolPrefs.loadDashboard()`;
- its widget is enabled in the menu bar widget board.

Everything else becomes uninstalled. Enable states carry over untouched.

## 7. Catalog

A new `Atlas/Tools/` directory holds this layer, lifting it out of the 2,400-line
`ContentView.swift`.

### 7.1 `OfficialToolCatalog`

62 entries. Each entry:

| Field | Purpose |
|---|---|
| `id: String` | The feature name — the same primary key the Rust registry uses |
| `title`, `summary` | Store card and detail page copy, bilingual through `loc()` |
| `category: ShellToolGroup` | One of 12 categories; drives store filtering |
| `icon: String` | SF Symbol |
| `permissions: [ToolPermission]` | Feeds the existing `PermissionStatusSection` |
| `settingsSection: ToolSection?` | Set for the 30 tools with settings pages; `nil` otherwise |
| `settingsLocations: [ToolDataLocation]` | Always cleared on uninstall |
| `dataLocations: [ToolDataLocation]` | Cleared only when the user opts in |

`ToolSection` is today's `private enum PrimaryPanelSection`, lifted to internal
and renamed. Settings pages are still rendered by
`ContentView.primaryPanelSection(_:)`, which stays where it is — that code is
bound to a large set of `@State` properties, and moving it is not part of this
work.

### 7.2 Catalog completeness test

```swift
func testCatalogCoversEveryRegisteredFeature() {
    let registry = Set(try AtlasBridge.listFeatures().map(\.name))
    let catalog = Set(OfficialToolCatalog.all.map(\.id))
    XCTAssertEqual(catalog, registry)
}
```

This is the load-bearing test. Without it, a feature added to `features.rs` but
missed in the catalog becomes registered, unreachable, and impossible to install.

### 7.3 Files

```
Atlas/Tools/
  ToolSection.swift          enum lifted from ContentView
  OfficialToolCatalog.swift  the 62 entries
  ToolInstallStore.swift     install state and invariants
  ToolDataCleaner.swift      uninstall cleanup
  ToolStoreView.swift        store page
  ToolDetailView.swift       detail page
```

## 8. Interface

### 8.1 Tools tab

```
工具
  工具台        dashboard
  快捷命令      shortcuts
  商店          store
```

The Tool Settings section is gone, and with it
`PluginsTab.Selection.tool(AnyHashable)` — the detail page is owned by the store
page rather than the sidebar.

### 8.2 Store page

- Search field, category filter (all plus the 12 groups), sort order
  (uninstalled first, installed first, or by name).
- A count line: `已安装 8 / 共 62`.
- Cards showing icon, name, one-line summary, category tag, an **Official**
  badge, a status badge (not installed / installed / running), and a primary
  button (Install / Open).

Uninstalled-first is the default sort. The store exists to surface what the user
does not have; what they do have lives on the dashboard.

### 8.3 Detail page

Presented over the store with a back button.

```
[icon] 截图                     Official · 截图录制 · v1.0
──────────────────────────────────────────────────────
not installed  → primary button: Install
installed      → enable toggle + Uninstall
──────────────────────────────────────────────────────
Permissions    PermissionStatusSection (existing component)
──────────────────────────────────────────────────────
Settings       rendered when settingsSection is non-nil;
               dimmed while disabled, with "enable to configure"
```

The 32 tools without a settings page show description, permissions, and the
toggle.

### 8.4 Uninstall dialog

```
卸载「截图」？

将关闭该功能，并从工具台、快捷命令、菜单栏面板移除。
设置项会被清除。

☐ 同时删除数据
   · 截图库(约 240 MB)
   · 标注历史

                          [取消]  [卸载]
```

The checkbox defaults to off and appears only when the tool declares
`dataLocations`. The list under it is generated from those declarations with size
estimates. Uninstall is styled as destructive.

## 9. Uninstall cleanup

### 9.1 Declarative locations

```swift
enum ToolDataLocation {
    case defaults(keys: [String])
    case defaultsPrefix(String)
    case directory(relativePath: String)   // relative to Application Support/Atlas
    case file(relativePath: String)
    case keychain(service: String)
}
```

Closures are deliberately absent: they can neither be enumerated for size nor
tested in isolation.

### 9.2 Path safety

`ToolDataCleaner` resolves each relative path against
`~/Library/Application Support/Atlas/` and refuses any result whose standardized
path escapes that root. Keychain services must start with `ai.atlas.`. Both
checks carry tests — one wrong catalog entry could otherwise delete an unrelated
directory in the user's home.

### 9.3 Size estimation

Directories and files are summed recursively before the dialog appears, off the
main thread. If the sum takes longer than 300 ms the dialog shows "计算中…"
rather than blocking.

### 9.4 The uninstall transaction

```
1. disable the feature and wait for Rust to confirm
2. tear down anything the disable path does not already stop
3. delete settingsLocations
4. delete dataLocations if the user opted in
5. remove from dashboard, menu bar widgets, favorites
6. remove from ToolInstallStore
7. refresh the UI
```

Step 2 is a no-op for tools whose services already observe the enable flag —
which is most of them. It exists for services that hold resources independently
of that flag (file handles, event taps, timers). Each such service exposes a
teardown entry point; a tool with no such service skips the step.

**Failures do not roll back.** Deleted data cannot be restored, so a rollback
would only ever be partial and could leave a tool uninstalled yet still running.
A failed step is recorded, the remaining steps still run, and the result is
summarized:

> 已卸载「截图」，但以下清理失败：截图库目录被占用

Leaving the interface is the part that must always happen; complete cleanup is
best-effort.

## 10. Consumers

Five surfaces read `ToolInstallStore.isInstalled(_:)` and nothing else:

| Surface | Filter |
|---|---|
| Dashboard "Add Tool" picker | Installed tools not already on the dashboard |
| Shortcuts table | `CommandProviderAdapter` gains an optional `featureName`; providers carrying one drop out of search while uninstalled. Launcher-native utilities (calculator, emoji, encoding) are not registry features and are unaffected |
| Menu bar feature rows | `orderedPrimarySections()` gains an installed filter |
| Menu bar widget board | Each widget maps to a feature (gauges→monitoring, network→network-monitor, calendar→calendar, device battery→bluetooth-battery); widgets whose feature is uninstalled leave the gallery |
| Per-command global hotkeys | Uninstalled tools' commands register no hotkey, chained with the existing `CommandEnabledStore` |

The scattered `isAutomationFeatureEnabled` and `isTokenBarFeatureEnabled` checks
collapse into this mapping.

## 11. Error handling

- **Install** writes local state only. The single failure mode is a UserDefaults
  write failure: report it and leave the state unchanged.
- **Enable** goes through the existing `FeatureService`. A denied permission
  leaves the tool disabled and surfaces the reason, reusing the existing
  `rolledBackValue` rollback path.
- **Uninstall** follows §9.4: no rollback, summarized failures.

## 12. Testing

| Layer | Coverage |
|---|---|
| Catalog | Exact equality with the Rust registry (§7.2) |
| `ToolInstallStore` | State transitions, the "uninstalled implies disabled" invariant, migration rules |
| `ToolDataCleaner` | Temporary directory and isolated defaults suite; path-escape refusal; failure summary without aborting |
| Consumers | One case per surface for installed and uninstalled |
| Store page | Filtering, sorting, and search extracted as pure functions and tested directly; SwiftUI views themselves are not tested, matching existing practice |

Both macOS scheme suites and the Rust workspace must pass. The plugin-platform
tests are deleted with their subjects.
