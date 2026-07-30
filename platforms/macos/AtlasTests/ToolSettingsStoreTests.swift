import XCTest
@testable import Atlas

final class ToolSettingsStoreTests: XCTestCase {
    private struct DemoSettings: Codable, Equatable {
        var enabled: Bool
        var interval: Double
    }

    private var root: URL!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
    }

    func testSettingsRoundTripUsesVersionedEnvelope() throws {
        let store = ToolSettingsStore(root: root)
        let value = DemoSettings(enabled: true, interval: 2)
        try store.save(value, toolID: "monitoring", schemaVersion: 1)

        XCTAssertEqual(
            try store.load(
                DemoSettings.self,
                toolID: "monitoring",
                schemaVersion: 1,
                defaultValue: DemoSettings(enabled: false, interval: 1)
            ),
            value
        )
    }

    func testCorruptSettingsAreBackedUpAndReset() throws {
        try Data("not-json".utf8).write(to: root.appendingPathComponent("monitoring.json"))
        let store = ToolSettingsStore(root: root)
        let fallback = DemoSettings(enabled: false, interval: 1)

        XCTAssertEqual(
            try store.load(
                DemoSettings.self,
                toolID: "monitoring",
                schemaVersion: 1,
                defaultValue: fallback
            ),
            fallback
        )
        XCTAssertEqual(
            try FileManager.default.contentsOfDirectory(atPath: root.path)
                .filter { $0.hasPrefix("monitoring.corrupt-") }.count,
            1
        )
    }

    func testSchemaMismatchIsBackedUpAndReset() throws {
        let store = ToolSettingsStore(root: root)
        try store.save(DemoSettings(enabled: true, interval: 5), toolID: "monitoring", schemaVersion: 1)
        let fallback = DemoSettings(enabled: false, interval: 1)

        XCTAssertEqual(
            try store.load(
                DemoSettings.self,
                toolID: "monitoring",
                schemaVersion: 2,
                defaultValue: fallback
            ),
            fallback
        )
    }

    func testRejectsUnsafeToolID() {
        let store = ToolSettingsStore(root: root)
        XCTAssertThrowsError(
            try store.save(
                DemoSettings(enabled: true, interval: 1),
                toolID: "../escape",
                schemaVersion: 1
            )
        )
    }
}
