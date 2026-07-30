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

    func testLegacyPreviewInstallStateIsIgnored() {
        defaults.set(["screenshot"], forKey: "tools.installed")
        XCTAssertTrue(ToolInstallStore(defaults: defaults).installed.isEmpty)
    }

    func testStoredStateFiltersUnknownAndRemovedTools() {
        defaults.set(
            ["screenshot", "not-a-feature", "plugins"],
            forKey: "tools.installed.v2"
        )
        XCTAssertEqual(ToolInstallStore(defaults: defaults).installed, ["screenshot"])
    }
}

final class InstalledToolSnapshotTests: XCTestCase {
    func testUnloadedSnapshotHidesNothing() {
        let snapshot = InstalledToolSnapshot()
        XCTAssertTrue(snapshot.isInstalled("screenshot"), "must not hide commands before the first update")
    }

    func testUpdateNarrowsToTheGivenSet() {
        let snapshot = InstalledToolSnapshot()
        snapshot.update(["screenshot"])
        XCTAssertTrue(snapshot.isInstalled("screenshot"))
        XCTAssertFalse(snapshot.isInstalled("clipboard"))
    }

    func testTestSuiteStoreDoesNotTouchTheSharedSnapshot() {
        let defaults = UserDefaults(suiteName: "InstalledToolSnapshotTests")!
        defaults.removePersistentDomain(forName: "InstalledToolSnapshotTests")
        defer { defaults.removePersistentDomain(forName: "InstalledToolSnapshotTests") }

        MainActor.assumeIsolated {
            let store = ToolInstallStore(defaults: defaults)
            store.install("screenshot")
        }

        XCTAssertTrue(
            InstalledToolSnapshot.shared.isInstalled("clipboard"),
            "a test-suite store must not narrow the shared snapshot"
        )
    }
}
