import XCTest
@testable import Atlas

@MainActor
final class TranscriptionToolRuntimeTests: XCTestCase {
    func testRuntimeIsUnavailableWithoutBinaryOrModel() async {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let runtime = TranscriptionToolRuntime(
            settingsStore: TranscriptionToolSettingsStore(
                settingsStore: ToolSettingsStore(root: root.appendingPathComponent("settings"))
            ),
            resources: ResourcePackManager(root: root.appendingPathComponent("resources")),
            executableCandidates: { [] }
        )

        let snapshot = await runtime.health()

        XCTAssertEqual(
            snapshot.issues.map(\.code).sorted(),
            ["resource.missing", "transcription.executable_missing"]
        )
    }

    func testWhisperRequiresOnlySelectedModelAndNoPermission() throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let settingsStore = TranscriptionToolSettingsStore(
            settingsStore: ToolSettingsStore(root: root.appendingPathComponent("settings"))
        )
        try settingsStore.save(
            TranscriptionToolSettings(provider: .whisper, model: .small)
        )
        let runtime = TranscriptionToolRuntime(
            settingsStore: settingsStore,
            resources: ResourcePackManager(root: root.appendingPathComponent("resources")),
            executableCandidates: { [] }
        )

        XCTAssertEqual(runtime.requiredResourceIDs(), ["whisper-small"])
        XCTAssertEqual(runtime.requiredPermissions(), [])
    }

    func testAppleSpeechRequiresPermissionAndNoModel() throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let settingsStore = TranscriptionToolSettingsStore(
            settingsStore: ToolSettingsStore(root: root.appendingPathComponent("settings"))
        )
        try settingsStore.save(
            TranscriptionToolSettings(provider: .appleSpeech)
        )
        let runtime = TranscriptionToolRuntime(
            settingsStore: settingsStore,
            resources: ResourcePackManager(root: root.appendingPathComponent("resources"))
        )

        XCTAssertTrue(runtime.requiredResourceIDs().isEmpty)
        XCTAssertEqual(runtime.requiredPermissions(), [.speechRecognition])
    }
}
