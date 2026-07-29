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
        first.migrateIfNeeded(
            enabledFeatures: ["screenshot"],
            dashboardTools: [],
            enabledWidgetFeatures: []
        )
        first.uninstall("screenshot")

        let second = ToolInstallStore(defaults: defaults)
        second.migrateIfNeeded(
            enabledFeatures: ["screenshot"],
            dashboardTools: [],
            enabledWidgetFeatures: []
        )
        XCTAssertTrue(second.installed.isEmpty, "migration must not resurrect an uninstalled tool")
    }

    func testMigrationIgnoresUnknownFeatureNames() {
        let store = ToolInstallStore(defaults: defaults)
        store.migrateIfNeeded(
            enabledFeatures: ["screenshot", "not-a-feature"],
            dashboardTools: [],
            enabledWidgetFeatures: []
        )
        XCTAssertEqual(store.installed, ["screenshot"])
    }
}
