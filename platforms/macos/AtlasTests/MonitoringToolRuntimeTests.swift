import XCTest
@testable import Atlas

@MainActor
final class MonitoringToolRuntimeTests: XCTestCase {
    func testMonitoringRuntimeStartsOnceAndStopsCleanly() async throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let settingsStore = MonitoringToolSettingsStore(
            settingsStore: ToolSettingsStore(root: root)
        )
        try settingsStore.save(
            MonitoringToolSettings(intervalMilliseconds: 2_000)
        )
        let provider = RecordingMonitoringProvider()
        let model = MonitoringToolModel()
        let runtime = MonitoringToolRuntime(
            provider: provider,
            model: model,
            settingsStore: settingsStore
        )

        try await runtime.start()
        try await runtime.start()
        try await runtime.stop()

        XCTAssertEqual(provider.startedIntervals, [2_000])
        XCTAssertEqual(provider.stopCount, 1)
        XCTAssertNil(model.snapshot)
    }

    func testValidationRejectsHiddenMetrics() async throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let settingsStore = MonitoringToolSettingsStore(
            settingsStore: ToolSettingsStore(root: root)
        )
        try settingsStore.save(
            MonitoringToolSettings(
                intervalMilliseconds: 1_000,
                showCPU: false,
                showMemory: false,
                showNetwork: false
            )
        )
        let runtime = MonitoringToolRuntime(
            provider: RecordingMonitoringProvider(),
            model: MonitoringToolModel(),
            settingsStore: settingsStore
        )

        let issues = await runtime.validateConfiguration()

        XCTAssertEqual(issues.map(\.code), ["monitoring.configuration.invalid"])
    }
}

private final class RecordingMonitoringProvider: MonitoringProviding {
    var startedIntervals: [UInt32] = []
    var stopCount = 0

    func startMonitoring(
        intervalMilliseconds: UInt32,
        callback: @escaping (MonitoringSystemSnapshot) -> Void
    ) throws {
        startedIntervals.append(intervalMilliseconds)
    }

    func stopMonitoring() throws {
        stopCount += 1
    }

    func lookupPort(_ port: UInt16) throws -> MonitoringPortProcess? {
        nil
    }

    func killPortProcess(_ pid: UInt32) throws -> Bool {
        false
    }
}
