import XCTest
@testable import Atlas

@MainActor
final class ScreenshotToolRuntimeTests: XCTestCase {
    func testRuntimeRejectsSettingsWithoutCaptureModes() async throws {
        let (runtime, store, root) = makeRuntime()
        defer { try? FileManager.default.removeItem(at: root) }
        var settings = ScreenshotFeatureSettings.defaultEnabled
        for feature in [
            ScreenshotSubfeature.desktopCapture,
            .windowCapture,
            .areaCapture,
            .scrollingCapture,
            .gifRecording,
            .screenRecording,
        ] {
            settings.setEnabled(false, for: feature)
        }
        try store.save(settings)

        let issues = await runtime.validateConfiguration()

        XCTAssertEqual(issues.map(\.code), ["screenshot.configuration.no_capture_mode"])
    }

    func testInstallDoesNotRequestScreenRecordingButEnableDoes() async throws {
        let (runtime, _, root) = makeRuntime()
        defer { try? FileManager.default.removeItem(at: root) }
        let suite = "ScreenshotToolRuntimeTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let permission = ScreenshotPermissionSpy()
        let resources = ScreenshotResourceSpy()
        let registry = ToolRuntimeRegistry(registrations: [runtime.registration])
        let coordinator = ToolLifecycleCoordinator(
            installStore: ToolInstallStore(defaults: defaults),
            featureController: ScreenshotFeatureSpy(),
            featureStateStore: ScreenshotFeatureStateSpy(),
            permissions: permission,
            resources: resources,
            diagnostics: ToolDiagnosticsCenter(),
            runtimes: registry
        )

        try await coordinator.install("screenshot")
        XCTAssertTrue(permission.requests.isEmpty)

        await coordinator.enable("screenshot")
        XCTAssertEqual(permission.requests, [[.screenRecording]])
    }

    func testStopClosesEveryOwnedSurface() async throws {
        var closeCount = 0
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
        let runtime = ScreenshotToolRuntime(
            settingsStore: ScreenshotFeatureSettingsStore(
                settingsStore: ToolSettingsStore(root: root)
            ),
            closeSurfaces: { closeCount += 1 }
        )

        try await runtime.stop()

        XCTAssertEqual(closeCount, 1)
    }

    private func makeRuntime() -> (
        ScreenshotToolRuntime,
        ScreenshotFeatureSettingsStore,
        URL
    ) {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
        let store = ScreenshotFeatureSettingsStore(
            settingsStore: ToolSettingsStore(root: root)
        )
        return (ScreenshotToolRuntime(settingsStore: store), store, root)
    }
}

private final class ScreenshotFeatureSpy: ToolFeatureControlling {
    func setEnabled(_ enabled: Bool, toolID: String) throws {}
}

private final class ScreenshotFeatureStateSpy: FeatureStateStoring {
    private var states: [String: Bool] = [:]
    func loadFeatureStates() -> [String: Bool] { states }
    func saveFeatureStates(_ states: [String: Bool]) { self.states = states }
}

@MainActor
private final class ScreenshotPermissionSpy: ToolPermissionManaging {
    var requests: [[ToolPermission]] = []

    func ensure(
        _ permissions: [ToolPermission]
    ) async -> [ToolPermission: ToolPermissionStatus] {
        requests.append(permissions)
        return Dictionary(uniqueKeysWithValues: permissions.map { ($0, .granted) })
    }
}

@MainActor
private final class ScreenshotResourceSpy: ToolResourceManaging {
    func isInstalled(_ id: String) -> Bool { false }
    func download(resourceID: String) async {}
    func state(for id: String) -> ResourcePackState { .notInstalled }
    func delete(_ id: String) async throws {}
}
