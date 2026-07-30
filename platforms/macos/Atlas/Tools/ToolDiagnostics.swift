import Combine
import Foundation

enum ToolDiagnosticSeverity: String, Codable, Equatable {
    case info
    case warning
    case error
}

enum ToolHealth: String, Codable, Equatable {
    case healthy
    case degraded
    case unavailable
}

struct ToolDiagnosticIssue: Equatable {
    let severity: ToolDiagnosticSeverity
    let code: String
    let message: String
    let recovery: ToolRecoveryDestination
}

struct ToolDiagnosticSnapshot: Equatable {
    let toolID: String
    let health: ToolHealth
    let issues: [ToolDiagnosticIssue]
    let updatedAt: Date

    init(
        toolID: String,
        issues: [ToolDiagnosticIssue],
        updatedAt: Date = Date()
    ) {
        self.toolID = toolID
        self.issues = issues
        self.updatedAt = updatedAt
        if issues.contains(where: { $0.severity == .error }) {
            health = .unavailable
        } else if issues.contains(where: { $0.severity == .warning }) {
            health = .degraded
        } else {
            health = .healthy
        }
    }
}

@MainActor
final class ToolDiagnosticsCenter: ObservableObject {
    @Published private(set) var snapshots: [String: ToolDiagnosticSnapshot] = [:]

    func snapshot(for toolID: String) -> ToolDiagnosticSnapshot {
        snapshots[toolID] ?? ToolDiagnosticSnapshot(toolID: toolID, issues: [])
    }

    func publish(_ snapshot: ToolDiagnosticSnapshot) {
        guard snapshots[snapshot.toolID] != snapshot else { return }
        snapshots[snapshot.toolID] = snapshot
    }

    func publish(
        toolID: String,
        underlyingError: Error,
        mapper: (String) -> ToolDiagnosticIssue,
        secrets: [String] = [],
        userPaths: [String] = []
    ) {
        let safeDescription = SensitiveValueRedactor.redact(
            underlyingError.localizedDescription,
            secrets: secrets,
            userPaths: userPaths
        )
        publish(ToolDiagnosticSnapshot(toolID: toolID, issues: [mapper(safeDescription)]))
    }

    func clear(toolID: String) {
        snapshots[toolID] = ToolDiagnosticSnapshot(toolID: toolID, issues: [])
    }
}
