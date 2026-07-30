import XCTest
@testable import Atlas

@MainActor
final class SettingsSearchIndexTests: XCTestCase {
    func testSearchFindsGlobalAndToolSettingsInBothLanguages() {
        let runtimeRegistry = ToolRuntimeRegistry(registrations: [
            registration("monitoring"),
            registration("screenshot"),
            registration("transcription"),
        ])
        let registry = ToolSettingsRegistry.pilots(runtimeRegistry: runtimeRegistry)
        let index = SettingsSearchIndex.make(settingsRegistry: registry)

        XCTAssertEqual(index.search("权限").first?.destination, .permissions)
        XCTAssertEqual(index.search("permissions").first?.destination, .permissions)
        XCTAssertEqual(index.search("refresh interval").first?.destination, .tool("monitoring"))
        XCTAssertEqual(index.search("模型").first?.destination, .tool("transcription"))
    }

    func testPrefixRanksBeforeContainment() {
        let runtimeRegistry = ToolRuntimeRegistry(registrations: [
            registration("monitoring"),
            registration("screenshot"),
            registration("transcription"),
        ])
        let index = SettingsSearchIndex.make(
            settingsRegistry: ToolSettingsRegistry.pilots(
                runtimeRegistry: runtimeRegistry
            )
        )

        XCTAssertGreaterThan(
            index.search("diag").first?.score ?? 0,
            index.search("agnos").first?.score ?? 0
        )
    }

    private func registration(_ toolID: String) -> ToolRuntimeRegistration {
        ToolRuntimeRegistration(
            toolID: toolID,
            health: { ToolDiagnosticSnapshot(toolID: toolID, issues: []) }
        )
    }
}
