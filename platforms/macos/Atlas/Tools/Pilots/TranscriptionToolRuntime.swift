import Foundation

enum TranscriptionProvider: String, Codable, CaseIterable, Identifiable {
    case whisper
    case appleSpeech

    var id: String { rawValue }
}

struct TranscriptionToolSettings: Codable, Equatable {
    var provider: TranscriptionProvider = .whisper
    var model: WhisperModel = .base
    var outputSRT = true
}

struct TranscriptionToolSettingsStore {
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

    func load() throws -> TranscriptionToolSettings {
        try settingsStore.load(
            TranscriptionToolSettings.self,
            toolID: "transcription",
            schemaVersion: Self.schemaVersion,
            defaultValue: TranscriptionToolSettings()
        )
    }

    func save(_ settings: TranscriptionToolSettings) throws {
        try settingsStore.save(
            settings,
            toolID: "transcription",
            schemaVersion: Self.schemaVersion
        )
    }

    func reset() throws {
        try settingsStore.reset(toolID: "transcription")
    }
}

@MainActor
final class TranscriptionToolRuntime {
    private let settingsStore: TranscriptionToolSettingsStore
    private let resources: ResourcePackManager
    private let service: TranscriptionService?
    private let executableCandidates: () -> [URL]

    init(
        settingsStore: TranscriptionToolSettingsStore = TranscriptionToolSettingsStore(),
        resources: ResourcePackManager,
        service: TranscriptionService? = nil,
        executableCandidates: @escaping () -> [URL] =
            WhisperCLITranscriber.defaultExecutableCandidates
    ) {
        self.settingsStore = settingsStore
        self.resources = resources
        self.service = service
        self.executableCandidates = executableCandidates
    }

    func prepareDefaults() throws {
        _ = try settingsStore.load()
    }

    func validateConfiguration() async -> [ToolDiagnosticIssue] {
        do {
            let settings = try settingsStore.load()
            if settings.provider == .whisper, executableURL() == nil {
                return [executableIssue()]
            }
            return []
        } catch {
            return [ToolDiagnosticIssue(
                severity: .error,
                code: "transcription.configuration.invalid",
                message: error.localizedDescription,
                recovery: .toolSettings("transcription")
            )]
        }
    }

    func requiredResourceIDs() -> [String] {
        guard let settings = try? settingsStore.load(),
              settings.provider == .whisper
        else {
            return []
        }
        return [settings.model.resourceID]
    }

    func requiredPermissions() -> [ToolPermission]? {
        guard let settings = try? settingsStore.load() else { return [] }
        return settings.provider == .appleSpeech ? [.speechRecognition] : []
    }

    func start() async throws {}

    func stop() async throws {
        service?.cancel()
    }

    func health() async -> ToolDiagnosticSnapshot {
        var issues: [ToolDiagnosticIssue] = []
        guard let settings = try? settingsStore.load() else {
            return ToolDiagnosticSnapshot(toolID: "transcription", issues: [
                ToolDiagnosticIssue(
                    severity: .error,
                    code: "transcription.configuration.invalid",
                    message: "Transcription settings could not be loaded.",
                    recovery: .toolSettings("transcription")
                ),
            ])
        }
        if settings.provider == .whisper {
            if executableURL() == nil {
                issues.append(executableIssue())
            }
            if !resources.isInstalled(settings.model.resourceID) {
                issues.append(ToolDiagnosticIssue(
                    severity: .error,
                    code: "resource.missing",
                    message: "The selected Whisper model is not installed.",
                    recovery: .resource(settings.model.resourceID)
                ))
            }
        }
        return ToolDiagnosticSnapshot(toolID: "transcription", issues: issues)
    }

    var registration: ToolRuntimeRegistration {
        ToolRuntimeRegistration(
            toolID: "transcription",
            prepareDefaults: prepareDefaults,
            validateConfiguration: validateConfiguration,
            requiredResourceIDs: requiredResourceIDs,
            requiredPermissions: requiredPermissions,
            start: start,
            stop: stop,
            health: health,
            resetSettings: settingsStore.reset
        )
    }

    private func executableURL() -> URL? {
        executableCandidates().first {
            FileManager.default.isExecutableFile(atPath: $0.path)
        }
    }

    private func executableIssue() -> ToolDiagnosticIssue {
        ToolDiagnosticIssue(
            severity: .error,
            code: "transcription.executable_missing",
            message: "The bundled whisper-cli executable is missing.",
            recovery: .none
        )
    }
}
