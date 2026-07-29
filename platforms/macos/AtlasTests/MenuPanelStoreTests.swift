import XCTest
@testable import Atlas

@MainActor
final class MenuPanelStoreTests: XCTestCase {
    private var defaults: UserDefaults!
    private let suite = "MenuPanelStoreTests"

    override func setUp() {
        super.setUp()
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
        super.tearDown()
    }

    func testDefaultsToEmptyBoard() {
        XCTAssertTrue(WidgetStore(defaults: defaults).enabled.isEmpty)
    }

    func testAddRemovePersist() {
        let store = WidgetStore(defaults: defaults)
        store.add(.gauges)
        store.add(.network)
        store.add(.calendar)
        store.add(.calendar) // idempotent
        store.remove(.network)

        let reloaded = WidgetStore(defaults: defaults)
        XCTAssertEqual(reloaded.enabled, [.builtin(.gauges), .builtin(.calendar)])
    }

    func testMoveUpDown() {
        let store = WidgetStore(defaults: defaults)
        store.add(.gauges)
        store.add(.network)
        store.add(.calendar)
        store.moveUp(.builtin(.calendar))
        XCTAssertEqual(store.enabled, [.builtin(.gauges), .builtin(.calendar), .builtin(.network)])
        store.moveUp(.builtin(.gauges)) // no-op at top
        XCTAssertEqual(store.enabled.first, .builtin(.gauges))
        store.moveDown(.builtin(.calendar))
        XCTAssertEqual(store.enabled, [.builtin(.gauges), .builtin(.network), .builtin(.calendar)])
        store.moveDown(.builtin(.calendar)) // no-op at bottom
        XCTAssertEqual(store.enabled.last, .builtin(.calendar))
    }

    func testGarbageFallsBackToDefault() {
        defaults.set(Data("junk".utf8), forKey: "menuPanel.widgets")
        XCTAssertTrue(WidgetStore(defaults: defaults).enabled.isEmpty)
    }

    func testLegacyBoardsDecodeAsBuiltinWidgets() throws {
        let legacy = try JSONEncoder().encode([WidgetKind.gauges, .network])
        defaults.set(legacy, forKey: "menuPanel.widgets")

        XCTAssertEqual(
            WidgetStore(defaults: defaults).enabled,
            [.builtin(.gauges), .builtin(.network)]
        )
    }

    func testToolWidgetsRoundTrip() {
        let store = WidgetStore(defaults: defaults)
        store.add(.tool("screenshot"))

        XCTAssertEqual(WidgetStore(defaults: defaults).enabled, [.tool("screenshot")])
    }

    func testUninstallingAToolDropsBothWidgetShapes() {
        let store = WidgetStore(defaults: defaults)
        store.add(.gauges)                    // backed by monitoring
        store.add(.tool("screenshot"))

        store.removeWidgets(forFeature: "screenshot")
        XCTAssertEqual(store.enabled, [.builtin(.gauges)])

        store.removeWidgets(forFeature: AtlasModule.monitoring.featureName)
        XCTAssertTrue(store.enabled.isEmpty)
    }

    func testGalleryOffersTheDedicatedWidgetWhenThereIsOne() {
        XCTAssertEqual(
            MenuWidget.offered(forFeature: AtlasModule.calendar.featureName),
            .builtin(.calendar)
        )
        XCTAssertEqual(MenuWidget.offered(forFeature: "screenshot"), .tool("screenshot"))
    }
}

final class LunarCalendarTests: XCTestCase {
    private func date(_ y: Int, _ m: Int, _ d: Int) -> Date {
        var components = DateComponents()
        components.year = y
        components.month = m
        components.day = d
        components.hour = 12
        return Calendar(identifier: .gregorian).date(from: components)!
    }

    func testKnownLunarDays() {
        // 2026-06-13 is 廿八 (per MacTools reference screenshot).
        XCTAssertEqual(LunarCalendar.dayLabel(for: date(2026, 6, 13)), "廿八")
        // 2026-06-15 is 五月初一 → shows the month name.
        XCTAssertEqual(LunarCalendar.dayLabel(for: date(2026, 6, 15)), "五月")
        // 2026-06-19 is 端午 (五月初五).
        XCTAssertEqual(LunarCalendar.dayLabel(for: date(2026, 6, 19)), "初五")
    }
}
