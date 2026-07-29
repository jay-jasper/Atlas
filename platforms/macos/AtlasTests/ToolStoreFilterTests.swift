import XCTest
@testable import Atlas

final class ToolStoreFilterTests: XCTestCase {
    private let tools = OfficialToolCatalog.all

    private func apply(
        query: String = "",
        category: ShellToolGroup? = nil,
        sort: ToolStoreSort = .name,
        installed: Set<String> = []
    ) -> [OfficialTool] {
        ToolStoreFilter.apply(
            tools: tools,
            query: query,
            category: category,
            sort: sort,
            isInstalled: { installed.contains($0) }
        )
    }

    func testEmptyQueryReturnsEveryTool() {
        XCTAssertEqual(apply().count, tools.count)
    }

    func testSearchMatchesTitleAndExcludesOthers() {
        let result = apply(query: "截图")
        XCTAssertTrue(result.contains { $0.id == "screenshot" })
        XCTAssertFalse(result.contains { $0.id == "totp" })
    }

    func testSearchMatchesFeatureName() {
        XCTAssertTrue(apply(query: "color-picker").contains { $0.id == "color-picker" })
    }

    func testCategoryNarrowsResults() {
        let result = apply(category: .captureRecording)
        XCTAssertFalse(result.isEmpty)
        XCTAssertTrue(result.allSatisfy { $0.category == .captureRecording })
    }

    func testUninstalledFirstPutsInstalledLast() {
        let result = apply(sort: .uninstalledFirst, installed: ["screenshot"])
        XCTAssertEqual(result.last?.id, "screenshot")
    }

    func testInstalledFirstPutsInstalledFirst() {
        let result = apply(sort: .installedFirst, installed: ["screenshot"])
        XCTAssertEqual(result.first?.id, "screenshot")
    }

    func testNameSortIsStableAcrossInstallState() {
        let cold = apply(sort: .name).map(\.id)
        let warm = apply(sort: .name, installed: ["screenshot", "clipboard"]).map(\.id)
        XCTAssertEqual(cold, warm)
    }
}

final class ToolStoreLayoutTests: XCTestCase {
    func testEveryLayoutHasAnIconAndTitle() {
        for layout in ToolStoreLayout.allCases {
            XCTAssertFalse(layout.icon.isEmpty)
            XCTAssertFalse(layout.title.isEmpty)
        }
    }

    func testLayoutRoundTripsThroughItsRawValue() {
        for layout in ToolStoreLayout.allCases {
            XCTAssertEqual(ToolStoreLayout(rawValue: layout.rawValue), layout)
        }
        XCTAssertNil(ToolStoreLayout(rawValue: "carousel"))
    }
}

final class LauncherRowMetricsTests: XCTestCase {
    func testRowsAreTallEnoughForTwoLines() {
        var style = LauncherStyle.default
        style.rowDensity = .regular
        XCTAssertGreaterThanOrEqual(style.rowHeight, 56, "title over subtitle needs the room")
        style.rowDensity = .compact
        XCTAssertGreaterThanOrEqual(style.rowHeight, 44)
    }
}

final class RootSearchSourcesTests: XCTestCase {
    private let keys = [
        "launcher.rootSearch.includeFiles",
        "launcher.rootSearch.includeMenuBarItems",
        "launcher.rootSearch.includeQuicklinks",
    ]

    override func tearDown() {
        keys.forEach { UserDefaults.standard.removeObject(forKey: $0) }
        super.tearDown()
    }

    func testSourcesDefaultToOnWhenUnset() {
        keys.forEach { UserDefaults.standard.removeObject(forKey: $0) }
        XCTAssertTrue(RootSearchSources.includeFiles)
        XCTAssertTrue(RootSearchSources.includeMenuBarItems)
        XCTAssertTrue(RootSearchSources.includeQuicklinks)
    }

    func testTurningASourceOffIsHonoured() {
        UserDefaults.standard.set(false, forKey: "launcher.rootSearch.includeFiles")
        XCTAssertFalse(RootSearchSources.includeFiles)
        XCTAssertTrue(RootSearchSources.includeQuicklinks, "unrelated sources stay on")
    }
}

final class SystemSettingsIconTests: XCTestCase {
    func testKnownPanesResolveToRealBundles() {
        let bluetooth = SystemSettingsIcons.bundleURL(forTarget: "com.apple.BluetoothSettings")
        XCTAssertNotNil(bluetooth)
        XCTAssertNotEqual(
            bluetooth?.lastPathComponent,
            "System Settings.app",
            "Bluetooth ships its own settings extension"
        )
    }

    func testUnknownPaneFallsBackToSystemSettings() {
        let url = SystemSettingsIcons.bundleURL(forTarget: "com.apple.does-not-exist")
        XCTAssertEqual(url?.pathExtension, "app")
    }

    func testEveryDeclaredPaneResolvesToSomething() {
        for pane in SystemSettingsProvider.panes {
            XCTAssertNotNil(
                SystemSettingsIcons.bundleURL(forTarget: pane.target),
                "\(pane.en) resolved to nothing at all"
            )
        }
    }
}

final class SystemSettingsPaneCoverageTests: XCTestCase {
    /// Panes that exist on disk but never appear in System Settings' sidebar:
    /// enablement shims and privacy sub-panels owned by other apps.
    private let internalOnly: Set<String> = [
        "com.apple.ExtensionsSettings.DefaultExtensionEnablement",
        "com.apple.ExtensionsSettings.LegacyPluginEnablementExtension",
        "com.apple.fskit.ModuleEnablement",
        "com.apple.FollowUpSettings.FollowUpSettingsExtension",
        "com.apple.Coverage-Settings.extension",
        "com.apple.Home.PrivacySettingsExtension",
    ]

    func testEveryUserFacingPaneIsListed() throws {
        let root = "/System/Library/ExtensionKit/Extensions"
        let names = try FileManager.default.contentsOfDirectory(atPath: root)
        var systemPanes: Set<String> = []
        for name in names {
            let url = URL(fileURLWithPath: root).appendingPathComponent(name)
            guard let bundle = Bundle(url: url),
                  let identifier = bundle.bundleIdentifier,
                  let attributes = bundle.infoDictionary?["EXAppExtensionAttributes"] as? [String: Any],
                  let point = attributes["EXExtensionPointIdentifier"] as? String,
                  point.lowercased().contains("settings")
            else { continue }
            systemPanes.insert(identifier)
        }
        // Skip on machines where the extension directory is unreadable.
        try XCTSkipIf(systemPanes.isEmpty)

        let listed = Set(SystemSettingsProvider.panes.map(\.target))
        let missing = systemPanes.subtracting(listed).subtracting(internalOnly)
        XCTAssertTrue(missing.isEmpty, "unlisted settings panes: \(missing.sorted())")
    }

    func testPaneTargetsAreUnique() {
        let targets = SystemSettingsProvider.panes.map(\.target)
        XCTAssertEqual(Set(targets).count, targets.count)
    }

    func testPaneNamesAreBilingualAndNonEmpty() {
        for pane in SystemSettingsProvider.panes {
            XCTAssertFalse(pane.zh.isEmpty, "\(pane.target) has no Chinese name")
            XCTAssertFalse(pane.en.isEmpty, "\(pane.target) has no English name")
        }
    }
}
