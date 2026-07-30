import XCTest
@testable import Atlas

@MainActor
final class ToolPlatformTests: XCTestCase {
    private var root: URL!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory
            .appendingPathComponent("ToolPlatformTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(
            at: root,
            withIntermediateDirectories: true
        )
    }

    override func tearDownWithError() throws {
        if let root {
            try? FileManager.default.removeItem(at: root)
        }
        root = nil
    }

    func testRegistersAllPilotToolsInRuntimeAndSettingsRegistries() {
        let platform = ToolPlatform.testing(root: root)
        let expected = Set(["monitoring", "screenshot", "transcription"])

        XCTAssertEqual(platform.runtimeRegistry.registeredToolIDs, expected)
        XCTAssertEqual(Set(platform.settingsRegistry.registeredToolIDs), expected)
    }

    func testInstallDoesNotStartBackgroundWork() async throws {
        let platform = ToolPlatform.testing(root: root)

        try await platform.lifecycle.install("monitoring")

        XCTAssertTrue(platform.installStore.isInstalled("monitoring"))
        XCTAssertEqual(platform.lifecycle.snapshot(for: "monitoring").phase, .installedDisabled)
        XCTAssertEqual(platform.backgroundProbe.activeSubscriptions, 0)
    }

    func testEnableAndDisableOwnThePilotRuntimeSubscription() async throws {
        let platform = ToolPlatform.testing(root: root)
        try await platform.lifecycle.install("monitoring")

        await platform.lifecycle.enable("monitoring")
        XCTAssertEqual(platform.lifecycle.snapshot(for: "monitoring").phase, .running)
        XCTAssertEqual(platform.backgroundProbe.activeCount(for: "monitoring"), 1)

        await platform.lifecycle.disable("monitoring")
        XCTAssertEqual(platform.lifecycle.snapshot(for: "monitoring").phase, .installedDisabled)
        XCTAssertEqual(platform.backgroundProbe.activeSubscriptions, 0)
    }
}
