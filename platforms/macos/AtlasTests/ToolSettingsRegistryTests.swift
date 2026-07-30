import XCTest
@testable import Atlas

@MainActor
final class ToolSettingsRegistryTests: XCTestCase {
    func testReleaseCandidatesHaveSettingsAndRuntimeBindings() {
        let runtimeRegistry = ToolRuntimeRegistry(registrations: [
            registration("monitoring"),
            registration("screenshot"),
            registration("transcription"),
        ])
        let settingsRegistry = ToolSettingsRegistry.pilots(
            runtimeRegistry: runtimeRegistry
        )

        for toolID in ["monitoring", "screenshot", "transcription"] {
            XCTAssertNotNil(runtimeRegistry.registration(for: toolID))
            XCTAssertNotNil(settingsRegistry.descriptor(for: toolID))
        }
    }

    func testSearchEntriesIncludeChineseAndEnglishTerms() {
        let runtimeRegistry = ToolRuntimeRegistry(registrations: [
            registration("monitoring"),
            registration("screenshot"),
            registration("transcription"),
        ])
        let entries = ToolSettingsRegistry.pilots(runtimeRegistry: runtimeRegistry)
            .allSearchEntries

        XCTAssertTrue(entries.contains { $0.keywords.contains("refresh interval") })
        XCTAssertTrue(entries.contains { $0.keywords.contains("模型") })
    }

    private func registration(_ toolID: String) -> ToolRuntimeRegistration {
        ToolRuntimeRegistration(
            toolID: toolID,
            health: { ToolDiagnosticSnapshot(toolID: toolID, issues: []) }
        )
    }
}
