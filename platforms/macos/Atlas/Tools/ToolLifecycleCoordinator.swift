import Combine
import Foundation

enum ToolPhase: Equatable {
    case notInstalled
    case installedUnconfigured
    case installedDisabled
    case enabling
    case running
    case disabling
}

struct ToolStateSnapshot: Equatable {
    let toolID: String
    let phase: ToolPhase
    let diagnostics: ToolDiagnosticSnapshot
}

protocol ToolFeatureControlling: AnyObject {
    func setEnabled(_ enabled: Bool, toolID: String) throws
}

@MainActor
protocol ToolPermissionManaging: AnyObject {
    func ensure(
        _ permissions: [ToolPermission]
    ) async -> [ToolPermission: ToolPermissionStatus]
}

@MainActor
protocol ToolResourceManaging: AnyObject {
    func isInstalled(_ id: String) -> Bool
    func download(resourceID: String) async
    func state(for id: String) -> ResourcePackState
    func delete(_ id: String) async throws
}

extension ToolPermissionCenter: ToolPermissionManaging {}
extension ResourcePackManager: ToolResourceManaging {}

final class LiveToolFeatureController: ToolFeatureControlling {
    private let service: FeatureProviding

    init(service: FeatureProviding = FeatureService.live) {
        self.service = service
    }

    func setEnabled(_ enabled: Bool, toolID: String) throws {
        guard try service.toggleFeature(name: toolID, enabled: enabled) else {
            throw ToolLifecycleError.featureRejected(toolID)
        }
    }
}

enum ToolLifecycleError: LocalizedError {
    case unknownTool(String)
    case missingRuntime(String)
    case notInstalled(String)
    case configurationInvalid(String)
    case permissionDenied(ToolPermission)
    case resourceUnavailable(String)
    case featureRejected(String)

    var errorDescription: String? {
        switch self {
        case let .unknownTool(id): "Unknown tool: \(id)"
        case let .missingRuntime(id): "No runtime is registered for \(id)"
        case let .notInstalled(id): "Tool is not installed: \(id)"
        case let .configurationInvalid(id): "Configuration is invalid for \(id)"
        case let .permissionDenied(permission): "Permission was not granted: \(permission)"
        case let .resourceUnavailable(id): "Resource is unavailable: \(id)"
        case let .featureRejected(id): "The core rejected the state change for \(id)"
        }
    }
}

@MainActor
final class ToolLifecycleCoordinator: ObservableObject {
    @Published private(set) var snapshots: [String: ToolStateSnapshot] = [:]

    private let installStore: ToolInstallStore
    private let featureController: ToolFeatureControlling
    private let featureStateStore: FeatureStateStoring
    private let permissions: ToolPermissionManaging
    private let resources: ToolResourceManaging
    private let diagnostics: ToolDiagnosticsCenter
    private let runtimes: ToolRuntimeRegistry

    init(
        installStore: ToolInstallStore,
        featureController: ToolFeatureControlling,
        featureStateStore: FeatureStateStoring,
        permissions: ToolPermissionManaging,
        resources: ToolResourceManaging,
        diagnostics: ToolDiagnosticsCenter,
        runtimes: ToolRuntimeRegistry
    ) {
        self.installStore = installStore
        self.featureController = featureController
        self.featureStateStore = featureStateStore
        self.permissions = permissions
        self.resources = resources
        self.diagnostics = diagnostics
        self.runtimes = runtimes

        for tool in OfficialToolCatalog.all {
            let phase: ToolPhase = installStore.isInstalled(tool.id)
                ? .installedDisabled
                : .notInstalled
            snapshots[tool.id] = ToolStateSnapshot(
                toolID: tool.id,
                phase: phase,
                diagnostics: diagnostics.snapshot(for: tool.id)
            )
        }
    }

    func snapshot(for toolID: String) -> ToolStateSnapshot {
        snapshots[toolID] ?? ToolStateSnapshot(
            toolID: toolID,
            phase: .notInstalled,
            diagnostics: diagnostics.snapshot(for: toolID)
        )
    }

    func install(_ toolID: String) async throws {
        let (_, runtime) = try resolve(toolID)
        try runtime.prepareDefaults()
        installStore.install(toolID)

        let issues = await runtime.validateConfiguration()
        publish(
            toolID: toolID,
            phase: hasConfigurationError(issues) ? .installedUnconfigured : .installedDisabled,
            issues: issues
        )
    }

    func enable(_ toolID: String) async {
        do {
            let (tool, runtime) = try resolve(toolID)
            guard installStore.isInstalled(toolID) else {
                throw ToolLifecycleError.notInstalled(toolID)
            }
            publish(toolID: toolID, phase: .enabling, issues: [])

            let configurationIssues = await runtime.validateConfiguration()
            guard !hasConfigurationError(configurationIssues) else {
                publish(
                    toolID: toolID,
                    phase: .installedUnconfigured,
                    issues: configurationIssues
                )
                return
            }

            for resourceID in runtime.requiredResourceIDs() {
                guard tool.resourceIDs.contains(resourceID) else {
                    throw ToolLifecycleError.resourceUnavailable(resourceID)
                }
                if !resources.isInstalled(resourceID) {
                    await resources.download(resourceID: resourceID)
                }
                guard resources.isInstalled(resourceID) else {
                    throw ToolLifecycleError.resourceUnavailable(resourceID)
                }
            }

            let requiredPermissions = runtime.requiredPermissions() ?? tool.permissions
            let permissionStates = await permissions.ensure(requiredPermissions)
            if let denied = requiredPermissions.first(where: {
                permissionStates[$0] != .granted
            }) {
                throw ToolLifecycleError.permissionDenied(denied)
            }

            try featureController.setEnabled(true, toolID: toolID)
            try await runtime.start()
            let health = await runtime.health()
            diagnostics.publish(health)
            persistEnabled(true, toolID: toolID)
            snapshots[toolID] = ToolStateSnapshot(
                toolID: toolID,
                phase: .running,
                diagnostics: health
            )
        } catch {
            await rollbackEnable(toolID: toolID, error: error)
        }
    }

    func disable(_ toolID: String) async {
        guard let runtime = runtimes.registration(for: toolID) else {
            publishFailure(
                toolID: toolID,
                phase: snapshot(for: toolID).phase,
                error: ToolLifecycleError.missingRuntime(toolID)
            )
            return
        }
        publish(toolID: toolID, phase: .disabling, issues: [])
        do {
            try await runtime.stop()
            try featureController.setEnabled(false, toolID: toolID)
            persistEnabled(false, toolID: toolID)
            let health = await runtime.health()
            diagnostics.publish(health)
            snapshots[toolID] = ToolStateSnapshot(
                toolID: toolID,
                phase: .installedDisabled,
                diagnostics: health
            )
        } catch {
            publishFailure(toolID: toolID, phase: .running, error: error)
        }
    }

    func uninstall(_ toolID: String, deleteData: Bool = false) async {
        guard let tool = OfficialToolCatalog.tool(for: toolID),
              let runtime = runtimes.registration(for: toolID)
        else {
            publishFailure(
                toolID: toolID,
                phase: snapshot(for: toolID).phase,
                error: ToolLifecycleError.unknownTool(toolID)
            )
            return
        }

        var issues: [ToolDiagnosticIssue] = []
        if snapshot(for: toolID).phase == .running {
            await disable(toolID)
            if snapshot(for: toolID).phase == .running {
                issues.append(issue(for: ToolLifecycleError.featureRejected(toolID)))
            }
        }
        do {
            try runtime.resetSettings()
        } catch {
            issues.append(issue(for: error))
        }
        do {
            try await runtime.cleanupSurfaces()
        } catch {
            issues.append(issue(for: error))
        }
        if deleteData {
            for resourceID in tool.resourceIDs {
                do {
                    try await resources.delete(resourceID)
                } catch {
                    issues.append(issue(for: error))
                }
            }
        }

        installStore.uninstall(toolID)
        persistEnabled(false, toolID: toolID)
        publish(toolID: toolID, phase: .notInstalled, issues: issues)
    }

    private func resolve(
        _ toolID: String
    ) throws -> (OfficialTool, ToolRuntimeRegistration) {
        guard let tool = OfficialToolCatalog.tool(for: toolID) else {
            throw ToolLifecycleError.unknownTool(toolID)
        }
        guard let runtime = runtimes.registration(for: toolID) else {
            throw ToolLifecycleError.missingRuntime(toolID)
        }
        return (tool, runtime)
    }

    private func rollbackEnable(toolID: String, error: Error) async {
        if let runtime = runtimes.registration(for: toolID) {
            try? await runtime.stop()
        }
        try? featureController.setEnabled(false, toolID: toolID)
        persistEnabled(false, toolID: toolID)
        publishFailure(toolID: toolID, phase: .installedDisabled, error: error)
    }

    private func persistEnabled(_ enabled: Bool, toolID: String) {
        var states = featureStateStore.loadFeatureStates()
        states[toolID] = enabled
        featureStateStore.saveFeatureStates(states)
    }

    private func hasConfigurationError(_ issues: [ToolDiagnosticIssue]) -> Bool {
        issues.contains(where: { $0.severity == .error })
    }

    private func publish(toolID: String, phase: ToolPhase, issues: [ToolDiagnosticIssue]) {
        let diagnostic = ToolDiagnosticSnapshot(toolID: toolID, issues: issues)
        diagnostics.publish(diagnostic)
        snapshots[toolID] = ToolStateSnapshot(
            toolID: toolID,
            phase: phase,
            diagnostics: diagnostic
        )
    }

    private func publishFailure(toolID: String, phase: ToolPhase, error: Error) {
        publish(toolID: toolID, phase: phase, issues: [issue(for: error)])
    }

    private func issue(for error: Error) -> ToolDiagnosticIssue {
        let code: String
        let recovery: ToolRecoveryDestination
        switch error as? ToolLifecycleError {
        case .unknownTool(_):
            code = "tool.lifecycle.unknown"
            recovery = .none
        case .missingRuntime(_):
            code = "tool.lifecycle.runtime_missing"
            recovery = .none
        case .notInstalled(_):
            code = "tool.lifecycle.not_installed"
            recovery = .none
        case .configurationInvalid(_):
            code = "tool.lifecycle.configuration"
            recovery = .none
        case let .permissionDenied(permission):
            code = "tool.lifecycle.permission.\(permission.rawValue)"
            recovery = .systemSettings(permission.settingsURL)
        case let .resourceUnavailable(resourceID):
            code = "tool.lifecycle.resource.\(resourceID)"
            recovery = .resource(resourceID)
        case .featureRejected(_):
            code = "tool.lifecycle.feature_rejected"
            recovery = .retry
        case nil:
            code = "tool.lifecycle.internal"
            recovery = .retry
        }
        return ToolDiagnosticIssue(
            severity: .error,
            code: code,
            message: SensitiveValueRedactor.redact(error.localizedDescription),
            recovery: recovery
        )
    }
}
