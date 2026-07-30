import Foundation
import XCTest
@testable import Atlas

@MainActor
final class ToolLifecycleCoordinatorTests: XCTestCase {
    private var suiteName = ""
    private var defaults: UserDefaults!

    override func setUp() {
        super.setUp()
        suiteName = "ToolLifecycleCoordinatorTests.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)
        defaults.removePersistentDomain(forName: suiteName)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suiteName)
        defaults = nil
        super.tearDown()
    }

    func testInstallCreatesDefaultsWithoutPermissionResourceOrStart() async throws {
        let harness = makeHarness(toolID: "monitoring")

        try await harness.coordinator.install("monitoring")

        XCTAssertTrue(harness.installStore.isInstalled("monitoring"))
        XCTAssertEqual(harness.runtime.prepares, 1)
        XCTAssertTrue(harness.permission.requests.isEmpty)
        XCTAssertTrue(harness.resource.downloads.isEmpty)
        XCTAssertEqual(harness.runtime.starts, 0)
        XCTAssertEqual(
            harness.coordinator.snapshot(for: "monitoring").phase,
            .installedDisabled
        )
    }

    func testEnableFailureStopsPartialRuntimeAndRollsBackFeature() async throws {
        let harness = makeHarness(toolID: "monitoring")
        harness.runtime.startError = DemoError.failed
        try await harness.coordinator.install("monitoring")

        await harness.coordinator.enable("monitoring")

        XCTAssertEqual(harness.runtime.starts, 1)
        XCTAssertEqual(harness.runtime.stops, 1)
        XCTAssertFalse(harness.feature.enabled["monitoring", default: false])
        XCTAssertEqual(
            harness.coordinator.snapshot(for: "monitoring").phase,
            .installedDisabled
        )
    }

    func testDisableStopsRuntimeBeforePersistingDisabled() async throws {
        let events = EventLog()
        let harness = makeHarness(toolID: "monitoring", events: events)
        try await harness.coordinator.install("monitoring")
        await harness.coordinator.enable("monitoring")

        await harness.coordinator.disable("monitoring")

        XCTAssertEqual(Array(events.events.suffix(2)), ["stop", "feature:false"])
        XCTAssertEqual(
            harness.coordinator.snapshot(for: "monitoring").phase,
            .installedDisabled
        )
    }

    func testInvalidConfigurationDoesNotRequestPermissionOrStart() async throws {
        let harness = makeHarness(toolID: "monitoring")
        harness.runtime.configurationIssues = [
            ToolDiagnosticIssue(
                severity: .error,
                code: "monitoring.configuration.invalid",
                message: "Invalid interval",
                recovery: .toolSettings("monitoring")
            ),
        ]
        try await harness.coordinator.install("monitoring")

        await harness.coordinator.enable("monitoring")

        XCTAssertTrue(harness.permission.requests.isEmpty)
        XCTAssertEqual(harness.runtime.starts, 0)
        XCTAssertEqual(
            harness.coordinator.snapshot(for: "monitoring").phase,
            .installedUnconfigured
        )
    }

    func testEnableOrdersResourcePermissionFeatureAndRuntime() async throws {
        let events = EventLog()
        let harness = makeHarness(
            toolID: "transcription",
            requiredResources: ["whisper-tiny"],
            events: events
        )
        harness.permission.events = events
        harness.resource.events = events
        try await harness.coordinator.install("transcription")

        await harness.coordinator.enable("transcription")

        XCTAssertEqual(
            events.events,
            ["prepare", "resource:whisper-tiny", "permission", "feature:true", "start"]
        )
        XCTAssertEqual(
            harness.coordinator.snapshot(for: "transcription").phase,
            .running
        )
    }

    private func makeHarness(
        toolID: String,
        requiredResources: [String] = [],
        events: EventLog = EventLog()
    ) -> Harness {
        let installStore = ToolInstallStore(defaults: defaults)
        let feature = FeatureControllerSpy(events: events)
        let permission = PermissionManagerSpy()
        let resource = ResourceManagerSpy()
        let runtime = RuntimeSpy(
            toolID: toolID,
            requiredResources: requiredResources,
            events: events
        )
        let registry = ToolRuntimeRegistry(registrations: [runtime.registration])
        let coordinator = ToolLifecycleCoordinator(
            installStore: installStore,
            featureController: feature,
            featureStateStore: InMemoryFeatureStateStore(),
            permissions: permission,
            resources: resource,
            diagnostics: ToolDiagnosticsCenter(),
            runtimes: registry
        )
        return Harness(
            coordinator: coordinator,
            installStore: installStore,
            feature: feature,
            permission: permission,
            resource: resource,
            runtime: runtime
        )
    }
}

@MainActor
private struct Harness {
    let coordinator: ToolLifecycleCoordinator
    let installStore: ToolInstallStore
    let feature: FeatureControllerSpy
    let permission: PermissionManagerSpy
    let resource: ResourceManagerSpy
    let runtime: RuntimeSpy
}

private enum DemoError: Error {
    case failed
}

private final class EventLog {
    var events: [String] = []
}

private final class FeatureControllerSpy: ToolFeatureControlling {
    var enabled: [String: Bool] = [:]
    private let events: EventLog

    init(events: EventLog) {
        self.events = events
    }

    func setEnabled(_ enabled: Bool, toolID: String) throws {
        self.enabled[toolID] = enabled
        events.events.append("feature:\(enabled)")
    }
}

private final class InMemoryFeatureStateStore: FeatureStateStoring {
    private var states: [String: Bool] = [:]

    func loadFeatureStates() -> [String: Bool] {
        states
    }

    func saveFeatureStates(_ states: [String: Bool]) {
        self.states = states
    }
}

@MainActor
private final class PermissionManagerSpy: ToolPermissionManaging {
    var requests: [[ToolPermission]] = []
    var events: EventLog?

    func ensure(
        _ permissions: [ToolPermission]
    ) async -> [ToolPermission: ToolPermissionStatus] {
        requests.append(permissions)
        events?.events.append("permission")
        return Dictionary(uniqueKeysWithValues: permissions.map { ($0, .granted) })
    }
}

@MainActor
private final class ResourceManagerSpy: ToolResourceManaging {
    var installed: Set<String> = []
    var downloads: [String] = []
    var events: EventLog?

    func isInstalled(_ id: String) -> Bool {
        installed.contains(id)
    }

    func download(resourceID: String) async {
        downloads.append(resourceID)
        installed.insert(resourceID)
        events?.events.append("resource:\(resourceID)")
    }

    func state(for id: String) -> ResourcePackState {
        installed.contains(id)
            ? .installed(URL(fileURLWithPath: "/tmp/\(id)"))
            : .notInstalled
    }

    func delete(_ id: String) async throws {
        installed.remove(id)
    }
}

@MainActor
private final class RuntimeSpy {
    let toolID: String
    let requiredResources: [String]
    let events: EventLog
    var prepares = 0
    var starts = 0
    var stops = 0
    var configurationIssues: [ToolDiagnosticIssue] = []
    var startError: Error?

    init(toolID: String, requiredResources: [String], events: EventLog) {
        self.toolID = toolID
        self.requiredResources = requiredResources
        self.events = events
    }

    var registration: ToolRuntimeRegistration {
        ToolRuntimeRegistration(
            toolID: toolID,
            prepareDefaults: {
                self.prepares += 1
                self.events.events.append("prepare")
            },
            validateConfiguration: {
                self.configurationIssues
            },
            requiredResourceIDs: {
                self.requiredResources
            },
            start: {
                self.starts += 1
                self.events.events.append("start")
                if let startError = self.startError {
                    throw startError
                }
            },
            stop: {
                self.stops += 1
                self.events.events.append("stop")
            },
            health: {
                ToolDiagnosticSnapshot(toolID: self.toolID, issues: [])
            }
        )
    }
}
