import Foundation

@MainActor
final class ScreenshotToolRuntime {
    private let settingsStore: ScreenshotFeatureSettingsStore
    private let closeSurfaces: () async throws -> Void

    init(
        settingsStore: ScreenshotFeatureSettingsStore = ScreenshotFeatureSettingsStore(),
        closeSurfaces: @escaping () async throws -> Void = {}
    ) {
        self.settingsStore = settingsStore
        self.closeSurfaces = closeSurfaces
    }

    func prepareDefaults() throws {
        _ = try settingsStore.load()
    }

    func validateConfiguration() async -> [ToolDiagnosticIssue] {
        do {
            let capabilities = try settingsStore.load().captureCapabilities
            guard capabilities.desktop
                    || capabilities.window
                    || capabilities.area
                    || capabilities.scrolling
                    || capabilities.gifRecording
                    || capabilities.screenRecording
            else {
                return [ToolDiagnosticIssue(
                    severity: .error,
                    code: "screenshot.configuration.no_capture_mode",
                    message: "Enable at least one screenshot or recording mode.",
                    recovery: .toolSettings("screenshot")
                )]
            }
            return []
        } catch {
            return [ToolDiagnosticIssue(
                severity: .error,
                code: "screenshot.configuration.invalid",
                message: error.localizedDescription,
                recovery: .toolSettings("screenshot")
            )]
        }
    }

    func start() async throws {}

    func stop() async throws {
        try await closeSurfaces()
    }

    func health() async -> ToolDiagnosticSnapshot {
        ToolDiagnosticSnapshot(toolID: "screenshot", issues: [])
    }

    var registration: ToolRuntimeRegistration {
        ToolRuntimeRegistration(
            toolID: "screenshot",
            prepareDefaults: prepareDefaults,
            validateConfiguration: validateConfiguration,
            start: start,
            stop: stop,
            health: health,
            resetSettings: settingsStore.reset,
            cleanupSurfaces: closeSurfaces
        )
    }
}
