import Combine
import Foundation

struct MonitoringToolSettings: Codable, Equatable {
    var intervalMilliseconds: UInt32 = 1_000
    var showCPU = true
    var showMemory = true
    var showNetwork = true
}

struct MonitoringToolSettingsStore {
    private static let schemaVersion = 1
    private let settingsStore: ToolSettingsStore

    init(
        settingsStore: ToolSettingsStore = ToolSettingsStore(
            root: ToolDataCleaner.applicationSupportRoot()
                .appendingPathComponent("Settings", isDirectory: true)
        )
    ) {
        self.settingsStore = settingsStore
    }

    func load() throws -> MonitoringToolSettings {
        try settingsStore.load(
            MonitoringToolSettings.self,
            toolID: "monitoring",
            schemaVersion: Self.schemaVersion,
            defaultValue: MonitoringToolSettings()
        )
    }

    func save(_ settings: MonitoringToolSettings) throws {
        try settingsStore.save(
            settings,
            toolID: "monitoring",
            schemaVersion: Self.schemaVersion
        )
    }

    func reset() throws {
        try settingsStore.reset(toolID: "monitoring")
    }
}

@MainActor
final class MonitoringToolModel: ObservableObject {
    @Published private(set) var snapshot: MonitoringSystemSnapshot?

    func accept(_ snapshot: MonitoringSystemSnapshot) {
        self.snapshot = snapshot
    }

    func clear() {
        snapshot = nil
    }
}

@MainActor
final class MonitoringToolRuntime {
    private let provider: MonitoringProviding
    private let model: MonitoringToolModel
    private let settingsStore: MonitoringToolSettingsStore
    private var isRunning = false

    init(
        provider: MonitoringProviding = MonitoringService.live,
        model: MonitoringToolModel,
        settingsStore: MonitoringToolSettingsStore = MonitoringToolSettingsStore()
    ) {
        self.provider = provider
        self.model = model
        self.settingsStore = settingsStore
    }

    func prepareDefaults() throws {
        _ = try settingsStore.load()
    }

    func validateConfiguration() async -> [ToolDiagnosticIssue] {
        do {
            let settings = try settingsStore.load()
            guard 250 ... 60_000 ~= settings.intervalMilliseconds else {
                return [configurationIssue("Monitoring interval must be between 250 and 60000 ms.")]
            }
            guard settings.showCPU || settings.showMemory || settings.showNetwork else {
                return [configurationIssue("At least one metric must be visible.")]
            }
            return []
        } catch {
            return [configurationIssue(error.localizedDescription)]
        }
    }

    func start() async throws {
        guard !isRunning else { return }
        let settings = try settingsStore.load()
        try provider.startMonitoring(
            intervalMilliseconds: settings.intervalMilliseconds
        ) { [weak model] snapshot in
            Task { @MainActor in
                model?.accept(snapshot)
            }
        }
        isRunning = true
    }

    func stop() async throws {
        guard isRunning else {
            model.clear()
            return
        }
        try provider.stopMonitoring()
        isRunning = false
        model.clear()
    }

    func health() async -> ToolDiagnosticSnapshot {
        ToolDiagnosticSnapshot(toolID: "monitoring", issues: [])
    }

    var registration: ToolRuntimeRegistration {
        ToolRuntimeRegistration(
            toolID: "monitoring",
            prepareDefaults: prepareDefaults,
            validateConfiguration: validateConfiguration,
            start: start,
            stop: stop,
            health: health,
            resetSettings: settingsStore.reset
        )
    }

    private func configurationIssue(_ message: String) -> ToolDiagnosticIssue {
        ToolDiagnosticIssue(
            severity: .error,
            code: "monitoring.configuration.invalid",
            message: message,
            recovery: .toolSettings("monitoring")
        )
    }
}
