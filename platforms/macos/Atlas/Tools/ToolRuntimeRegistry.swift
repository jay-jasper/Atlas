import Foundation

@MainActor
struct ToolRuntimeRegistration {
    let toolID: String
    let prepareDefaults: () throws -> Void
    let validateConfiguration: () async -> [ToolDiagnosticIssue]
    let requiredResourceIDs: () -> [String]
    let requiredPermissions: () -> [ToolPermission]?
    let start: () async throws -> Void
    let stop: () async throws -> Void
    let health: () async -> ToolDiagnosticSnapshot
    let resetSettings: () throws -> Void
    let cleanupSurfaces: () async throws -> Void

    init(
        toolID: String,
        prepareDefaults: @escaping () throws -> Void = {},
        validateConfiguration: @escaping () async -> [ToolDiagnosticIssue] = { [] },
        requiredResourceIDs: @escaping () -> [String] = { [] },
        requiredPermissions: @escaping () -> [ToolPermission]? = { nil },
        start: @escaping () async throws -> Void = {},
        stop: @escaping () async throws -> Void = {},
        health: @escaping () async -> ToolDiagnosticSnapshot,
        resetSettings: @escaping () throws -> Void = {},
        cleanupSurfaces: @escaping () async throws -> Void = {}
    ) {
        self.toolID = toolID
        self.prepareDefaults = prepareDefaults
        self.validateConfiguration = validateConfiguration
        self.requiredResourceIDs = requiredResourceIDs
        self.requiredPermissions = requiredPermissions
        self.start = start
        self.stop = stop
        self.health = health
        self.resetSettings = resetSettings
        self.cleanupSurfaces = cleanupSurfaces
    }
}

@MainActor
final class ToolRuntimeRegistry {
    private var registrations: [String: ToolRuntimeRegistration] = [:]

    init(registrations: [ToolRuntimeRegistration] = []) {
        registrations.forEach(register)
    }

    func register(_ registration: ToolRuntimeRegistration) {
        precondition(
            registrations[registration.toolID] == nil,
            "Duplicate runtime registration for \(registration.toolID)"
        )
        registrations[registration.toolID] = registration
    }

    func registration(for toolID: String) -> ToolRuntimeRegistration? {
        registrations[toolID]
    }

    var registeredToolIDs: Set<String> {
        Set(registrations.keys)
    }
}
