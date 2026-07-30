import Foundation

@MainActor
final class ToolSurfaceCoordinator {
    private var cleanupHandlers: [String: () async throws -> Void] = [:]

    func register(
        toolID: String,
        cleanup: @escaping () async throws -> Void
    ) {
        cleanupHandlers[toolID] = cleanup
    }

    func cleanup(toolID: String) async throws {
        try await cleanupHandlers[toolID]?()
    }
}

@MainActor
final class ToolBackgroundProbe {
    private var counts: [String: Int] = [:]

    func start(_ toolID: String) {
        counts[toolID, default: 0] += 1
    }

    func stop(_ toolID: String) {
        counts[toolID] = max(0, counts[toolID, default: 0] - 1)
    }

    func activeCount(for toolID: String) -> Int {
        counts[toolID, default: 0]
    }

    var activeSubscriptions: Int {
        counts.values.reduce(0, +)
    }
}

@MainActor
final class ToolPlatform: ObservableObject {
    let installStore: ToolInstallStore
    let settingsStore: ToolSettingsStore
    let secretStore: ToolSecretStoring
    let permissionCenter: ToolPermissionCenter
    let resourceManager: ResourcePackManager
    let diagnostics: ToolDiagnosticsCenter
    let runtimeRegistry: ToolRuntimeRegistry
    let settingsRegistry: ToolSettingsRegistry
    let lifecycle: ToolLifecycleCoordinator
    let monitoringModel: MonitoringToolModel
    let transcriptionService: TranscriptionService
    let surfaceCoordinator: ToolSurfaceCoordinator
    let backgroundProbe: ToolBackgroundProbe

    var monitoringProbe: ToolBackgroundProbe { backgroundProbe }

    init(
        root: URL = ToolDataCleaner.applicationSupportRoot(),
        defaults: UserDefaults = .standard
    ) {
        let settingsStore = ToolSettingsStore(
            root: root.appendingPathComponent("Settings", isDirectory: true)
        )
        let installStore = ToolInstallStore(defaults: defaults)
        let permissionCenter = ToolPermissionCenter()
        let resourceManager = ResourcePackManager(
            root: root.appendingPathComponent("Resources", isDirectory: true)
        )
        let diagnostics = ToolDiagnosticsCenter()
        let runtimeRegistry = ToolRuntimeRegistry()
        let monitoringModel = MonitoringToolModel()
        let surfaceCoordinator = ToolSurfaceCoordinator()
        let backgroundProbe = ToolBackgroundProbe()
        let transcriptionService = TranscriptionService(
            resourceManager: resourceManager
        )

        let monitoringRuntime = MonitoringToolRuntime(
            model: monitoringModel,
            settingsStore: MonitoringToolSettingsStore(settingsStore: settingsStore)
        )
        let screenshotRuntime = ScreenshotToolRuntime(
            settingsStore: ScreenshotFeatureSettingsStore(settingsStore: settingsStore),
            closeSurfaces: {
                try await surfaceCoordinator.cleanup(toolID: "screenshot")
            }
        )
        let transcriptionRuntime = TranscriptionToolRuntime(
            settingsStore: TranscriptionToolSettingsStore(settingsStore: settingsStore),
            resources: resourceManager,
            service: transcriptionService
        )
        runtimeRegistry.register(monitoringRuntime.registration)
        runtimeRegistry.register(screenshotRuntime.registration)
        runtimeRegistry.register(transcriptionRuntime.registration)
        let settingsRegistry = ToolSettingsRegistry.pilots(
            runtimeRegistry: runtimeRegistry,
            settingsStore: settingsStore
        )

        self.installStore = installStore
        self.settingsStore = settingsStore
        secretStore = ToolSecretStore()
        self.permissionCenter = permissionCenter
        self.resourceManager = resourceManager
        self.diagnostics = diagnostics
        self.runtimeRegistry = runtimeRegistry
        self.settingsRegistry = settingsRegistry
        self.monitoringModel = monitoringModel
        self.transcriptionService = transcriptionService
        self.surfaceCoordinator = surfaceCoordinator
        self.backgroundProbe = backgroundProbe
        lifecycle = ToolLifecycleCoordinator(
            installStore: installStore,
            featureController: LiveToolFeatureController(),
            featureStateStore: FeatureStateStore(defaults: defaults),
            permissions: permissionCenter,
            resources: resourceManager,
            diagnostics: diagnostics,
            runtimes: runtimeRegistry
        )
    }

    private init(
        installStore: ToolInstallStore,
        settingsStore: ToolSettingsStore,
        secretStore: ToolSecretStoring,
        permissionCenter: ToolPermissionCenter,
        resourceManager: ResourcePackManager,
        diagnostics: ToolDiagnosticsCenter,
        runtimeRegistry: ToolRuntimeRegistry,
        settingsRegistry: ToolSettingsRegistry,
        lifecycle: ToolLifecycleCoordinator,
        monitoringModel: MonitoringToolModel,
        transcriptionService: TranscriptionService,
        surfaceCoordinator: ToolSurfaceCoordinator,
        backgroundProbe: ToolBackgroundProbe
    ) {
        self.installStore = installStore
        self.settingsStore = settingsStore
        self.secretStore = secretStore
        self.permissionCenter = permissionCenter
        self.resourceManager = resourceManager
        self.diagnostics = diagnostics
        self.runtimeRegistry = runtimeRegistry
        self.settingsRegistry = settingsRegistry
        self.lifecycle = lifecycle
        self.monitoringModel = monitoringModel
        self.transcriptionService = transcriptionService
        self.surfaceCoordinator = surfaceCoordinator
        self.backgroundProbe = backgroundProbe
    }

    static func testing(root: URL) -> ToolPlatform {
        let suite = "ToolPlatformTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        let settingsStore = ToolSettingsStore(
            root: root.appendingPathComponent("Settings", isDirectory: true)
        )
        let installStore = ToolInstallStore(defaults: defaults)
        let permissionCenter = ToolPermissionCenter(
            authorizer: GrantedToolPermissionAuthorizer()
        )
        let resourceManager = ResourcePackManager(
            root: root.appendingPathComponent("Resources", isDirectory: true)
        )
        let diagnostics = ToolDiagnosticsCenter()
        let runtimeRegistry = ToolRuntimeRegistry()
        let backgroundProbe = ToolBackgroundProbe()
        let surfaceCoordinator = ToolSurfaceCoordinator()
        for toolID in ["monitoring", "screenshot", "transcription"] {
            runtimeRegistry.register(ToolRuntimeRegistration(
                toolID: toolID,
                start: { backgroundProbe.start(toolID) },
                stop: { backgroundProbe.stop(toolID) },
                health: {
                    ToolDiagnosticSnapshot(toolID: toolID, issues: [])
                }
            ))
        }
        let settingsRegistry = ToolSettingsRegistry.pilots(
            runtimeRegistry: runtimeRegistry,
            settingsStore: settingsStore
        )
        let lifecycle = ToolLifecycleCoordinator(
            installStore: installStore,
            featureController: NoopToolFeatureController(),
            featureStateStore: FeatureStateStore(defaults: defaults),
            permissions: permissionCenter,
            resources: AlwaysInstalledResourceManager(),
            diagnostics: diagnostics,
            runtimes: runtimeRegistry
        )
        let monitoringModel = MonitoringToolModel()
        let transcriptionService = TranscriptionService(
            resourceManager: resourceManager
        )
        return ToolPlatform(
            installStore: installStore,
            settingsStore: settingsStore,
            secretStore: ToolSecretStore(client: InMemoryToolKeychainClient()),
            permissionCenter: permissionCenter,
            resourceManager: resourceManager,
            diagnostics: diagnostics,
            runtimeRegistry: runtimeRegistry,
            settingsRegistry: settingsRegistry,
            lifecycle: lifecycle,
            monitoringModel: monitoringModel,
            transcriptionService: transcriptionService,
            surfaceCoordinator: surfaceCoordinator,
            backgroundProbe: backgroundProbe
        )
    }
}

private final class NoopToolFeatureController: ToolFeatureControlling {
    func setEnabled(_ enabled: Bool, toolID: String) throws {}
}

private final class GrantedToolPermissionAuthorizer: ToolPermissionAuthorizing {
    func status(for permission: ToolPermission) -> ToolPermissionStatus {
        .granted
    }

    func request(_ permission: ToolPermission) async -> ToolPermissionStatus {
        .granted
    }

    func settingsURL(for permission: ToolPermission) -> URL {
        permission.settingsURL
    }
}

@MainActor
private final class AlwaysInstalledResourceManager: ToolResourceManaging {
    func isInstalled(_ id: String) -> Bool { true }
    func download(resourceID: String) async {}
    func state(for id: String) -> ResourcePackState {
        .installed(URL(fileURLWithPath: "/tmp/\(id)"))
    }
    func delete(_ id: String) async throws {}
}
