import XCTest
@testable import Atlas

@MainActor
final class ToolReleaseContractTests: XCTestCase {
    func testReleaseToolsPassSharedLifecycleContract() async throws {
        let releaseTools = OfficialToolCatalog.releaseTools
        XCTAssertEqual(
            Set(releaseTools.map(\.id)),
            Set(["monitoring", "screenshot", "transcription"])
        )

        for tool in releaseTools {
            let root = FileManager.default.temporaryDirectory
                .appendingPathComponent(
                    "ToolReleaseContractTests-\(tool.id)-\(UUID().uuidString)",
                    isDirectory: true
                )
            defer { try? FileManager.default.removeItem(at: root) }

            let platform = ToolPlatform.testing(root: root)
            try await platform.lifecycle.install(tool.id)
            XCTAssertEqual(
                platform.lifecycle.snapshot(for: tool.id).phase,
                .installedDisabled
            )
            XCTAssertEqual(platform.backgroundProbe.activeSubscriptions, 0)

            await platform.lifecycle.enable(tool.id)
            XCTAssertEqual(platform.lifecycle.snapshot(for: tool.id).phase, .running)
            XCTAssertEqual(platform.backgroundProbe.activeCount(for: tool.id), 1)

            await platform.lifecycle.disable(tool.id)
            XCTAssertEqual(
                platform.lifecycle.snapshot(for: tool.id).phase,
                .installedDisabled
            )
            XCTAssertEqual(platform.backgroundProbe.activeCount(for: tool.id), 0)
        }
    }
}
