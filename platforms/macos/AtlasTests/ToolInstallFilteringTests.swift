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

    func testSettingsSectionsAreNarrowedByInstallState() {
        let store = ToolInstallStore(defaults: defaults)
        store.install("screenshot")
        store.install("clipboard")

        let visible = ToolSection.allCases
            .filter { store.isInstalled($0.module.featureName) }
            .map(\.module.featureName)
            .sorted()

        XCTAssertEqual(visible, ["clipboard", "screenshot"])
    }

    func testEveryWidgetMapsToARegisteredFeature() {
        for kind in WidgetKind.allCases {
            let feature = WidgetStore.featureName(for: kind)
            XCTAssertNotNil(
                AtlasModule(rawValue: feature),
                "\(kind.rawValue) maps to unknown feature \(feature)"
            )
            XCTAssertNotNil(
                OfficialToolCatalog.tool(for: feature),
                "\(kind.rawValue) maps to a feature missing from the catalog"
            )
        }
    }

    func testUninstallingAToolDropsItsWidgets() {
        let widgets = WidgetStore(defaults: defaults)
        widgets.add(.gauges)
        widgets.add(.calendar)
        XCTAssertTrue(widgets.isEnabled(.gauges))

        widgets.removeWidgets(forFeature: AtlasModule.monitoring.featureName)

        XCTAssertFalse(widgets.isEnabled(.gauges), "gauges render monitoring data")
        XCTAssertTrue(widgets.isEnabled(.calendar), "unrelated widgets stay")
    }

    func testWidgetFeatureNamesReflectEnabledWidgets() {
        let widgets = WidgetStore(defaults: defaults)
        widgets.removeWidgets(forFeature: AtlasModule.monitoring.featureName)
        widgets.removeWidgets(forFeature: AtlasModule.networkMonitor.featureName)
        widgets.removeWidgets(forFeature: AtlasModule.calendar.featureName)
        widgets.removeWidgets(forFeature: AtlasModule.bluetoothBattery.featureName)
        XCTAssertTrue(widgets.enabledFeatureNames().isEmpty)

        widgets.add(.calendar)
        XCTAssertEqual(widgets.enabledFeatureNames(), [AtlasModule.calendar.featureName])
    }
}
