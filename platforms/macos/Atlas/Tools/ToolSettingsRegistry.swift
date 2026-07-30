import SwiftUI

struct ToolSettingsSearchEntry: Identifiable, Equatable {
    let id: String
    let toolID: String
    let title: String
    let keywords: [String]
}

@MainActor
struct ToolSettingsDescriptor {
    let toolID: String
    let searchEntries: [ToolSettingsSearchEntry]
    let makeView: () -> AnyView
    let reset: () throws -> Void
    let validate: () async -> [ToolDiagnosticIssue]
}

@MainActor
final class ToolSettingsRegistry {
    private var descriptors: [String: ToolSettingsDescriptor] = [:]

    init(descriptors: [ToolSettingsDescriptor] = []) {
        descriptors.forEach(register)
    }

    func register(_ descriptor: ToolSettingsDescriptor) {
        precondition(
            descriptors[descriptor.toolID] == nil,
            "Duplicate settings registration for \(descriptor.toolID)"
        )
        descriptors[descriptor.toolID] = descriptor
    }

    func descriptor(for toolID: String) -> ToolSettingsDescriptor? {
        descriptors[toolID]
    }

    var allSearchEntries: [ToolSettingsSearchEntry] {
        descriptors.values
            .flatMap(\.searchEntries)
            .sorted { $0.id < $1.id }
    }

    var registeredToolIDs: [String] {
        descriptors.keys.sorted()
    }

    static func pilots(
        runtimeRegistry: ToolRuntimeRegistry,
        settingsStore: ToolSettingsStore? = nil
    ) -> ToolSettingsRegistry {
        let monitoringStore = settingsStore.map {
            MonitoringToolSettingsStore(settingsStore: $0)
        }
            ?? MonitoringToolSettingsStore()
        let screenshotStore = settingsStore.map {
            ScreenshotFeatureSettingsStore(settingsStore: $0)
        }
            ?? ScreenshotFeatureSettingsStore()
        let transcriptionStore = settingsStore.map {
            TranscriptionToolSettingsStore(settingsStore: $0)
        }
            ?? TranscriptionToolSettingsStore()
        return ToolSettingsRegistry(descriptors: [
            descriptor(
                toolID: "monitoring",
                title: "Refresh interval",
                keywords: ["monitoring", "refresh interval", "监控", "刷新间隔"],
                makeView: { AnyView(MonitoringToolSettingsView(store: monitoringStore)) },
                reset: monitoringStore.reset,
                runtimeRegistry: runtimeRegistry
            ),
            descriptor(
                toolID: "screenshot",
                title: "Capture modes",
                keywords: ["screenshot", "capture modes", "截图", "捕获模式"],
                makeView: { AnyView(ScreenshotToolSettingsView(store: screenshotStore)) },
                reset: screenshotStore.reset,
                runtimeRegistry: runtimeRegistry
            ),
            descriptor(
                toolID: "transcription",
                title: "Provider and model",
                keywords: ["transcription", "provider", "model", "转写", "模型"],
                makeView: { AnyView(TranscriptionToolSettingsView(store: transcriptionStore)) },
                reset: transcriptionStore.reset,
                runtimeRegistry: runtimeRegistry
            ),
        ])
    }

    private static func descriptor(
        toolID: String,
        title: String,
        keywords: [String],
        makeView: @escaping () -> AnyView,
        reset: @escaping () throws -> Void,
        runtimeRegistry: ToolRuntimeRegistry
    ) -> ToolSettingsDescriptor {
        ToolSettingsDescriptor(
            toolID: toolID,
            searchEntries: [
                ToolSettingsSearchEntry(
                    id: "\(toolID).primary",
                    toolID: toolID,
                    title: title,
                    keywords: keywords
                ),
            ],
            makeView: makeView,
            reset: reset,
            validate: {
                guard let registration = runtimeRegistry.registration(for: toolID) else {
                    return [ToolDiagnosticIssue(
                        severity: .error,
                        code: "tool.lifecycle.runtime_missing",
                        message: "The tool runtime is not registered.",
                        recovery: .none
                    )]
                }
                return await registration.validateConfiguration()
            }
        )
    }
}

enum ToolDetailTab: String, CaseIterable, Identifiable {
    case overview
    case settings
    case permissionsAndDiagnostics

    var id: String { rawValue }

    var title: String {
        switch self {
        case .overview: "Overview"
        case .settings: "Settings"
        case .permissionsAndDiagnostics: "Permissions & Diagnostics"
        }
    }
}

struct ToolDetailModel: Equatable {
    let installed: Bool
    let phase: ToolPhase

    var showsSettings: Bool {
        installed && phase != .notInstalled
    }

    var settingsAreEditable: Bool {
        showsSettings && phase != .enabling && phase != .disabling
    }
}
