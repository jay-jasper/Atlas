import XCTest
@testable import Atlas

@MainActor
final class PluginPlatformServiceTests: XCTestCase {
    func testPatchUpdatesOnlyOwningSession() throws {
        let runtime = FakePluginPlatformRuntime()
        let service = PluginPlatformService(runtime: runtime)
        service.receive(event(
            kind: .uiOpen,
            pluginID: "dev.example.one",
            instanceID: "instance-a",
            sessionID: "session-a",
            payload: #"{"title":"Example","root":{"kind":"text","id":"root","value":"old"}}"#
        ))
        service.receive(event(
            kind: .uiPatch,
            pluginID: "dev.example.one",
            instanceID: "instance-a",
            sessionID: "session-a",
            payload: #"{"kind":"set-text","id":"root","value":"new"}"#
        ))
        service.receive(event(
            kind: .uiPatch,
            pluginID: "dev.example.other",
            instanceID: "instance-b",
            sessionID: "session-a",
            payload: #"{"kind":"set-text","id":"root","value":"wrong"}"#
        ))

        XCTAssertEqual(service.sessions["session-a"]?.root.value, .string("new"))
        XCTAssertEqual(service.sessions["session-a"]?.revision, 1)
        XCTAssertNil(service.sessions["session-b"])
    }

    func testConsentCanDenySubset() {
        let service = PluginPlatformService(runtime: FakePluginPlatformRuntime())
        service.receive(event(
            kind: .consentRequired,
            pluginID: "dev.example.one",
            requestID: "stage-1",
            payload: """
            {
              "stageId":"stage-1","pluginId":"dev.example.one","name":"One",
              "version":"1.0.0","publisher":"Example","packageRoot":"abc",
              "requestedCapabilities":["storage.kv","clipboard.read"]
            }
            """
        ))
        service.setCapability("clipboard.read", enabled: false)

        XCTAssertEqual(service.pendingConsent?.selected, Set(["storage.kv"]))
        XCTAssertEqual(service.pendingConsent?.grants.map(\.capability), ["storage.kv"])
    }

    func testUIEventIsRoutedWithOwningPluginAndInstance() {
        let runtime = FakePluginPlatformRuntime()
        let service = PluginPlatformService(runtime: runtime)
        service.receive(event(
            kind: .uiOpen,
            pluginID: "dev.example.one",
            instanceID: "instance-a",
            sessionID: "session-a",
            payload: #"{"title":"Example","root":{"kind":"button","id":"run","label":"Run","action":"run"}}"#
        ))

        service.send(.action(id: "run", action: "run"), sessionID: "session-a")

        XCTAssertEqual(runtime.lastEventPluginID, "dev.example.one")
        XCTAssertEqual(runtime.lastEventInstanceID, "instance-a")
        XCTAssertTrue(runtime.lastEventJSON?.contains("action-invoked") == true)
    }

    func testHostRequestCarriesPluginAndSessionContext() async {
        let spy = SpyContextAdapter()
        let router = PluginCapabilityRouter(adapters: [spy])
        let runtime = FakePluginPlatformRuntime()
        let service = PluginPlatformService(
            runtime: runtime,
            capabilityRouter: router,
            startImmediately: false,
            presentsSessionWindows: false
        )
        service.receive(event(
            kind: .hostRequest,
            pluginID: "dev.example.panels",
            instanceID: "instance-1",
            requestID: "request-1",
            payload: #"""
            {"capability":"test.context","operation":"read","resource":null,"payload":[]}
            """#
        ))

        await Task.yield()

        XCTAssertEqual(
            spy.context,
            PluginCapabilityContext(pluginID: "dev.example.panels", sessionID: "instance-1")
        )
    }

    func testAdapterCleanupUsesOwningPluginAndInstanceOnUIClose() {
        let spy = SpyContextAdapter()
        let service = PluginPlatformService(
            runtime: FakePluginPlatformRuntime(),
            capabilityRouter: PluginCapabilityRouter(adapters: [spy]),
            startImmediately: false,
            presentsSessionWindows: false
        )
        service.receive(event(
            kind: .uiOpen,
            pluginID: "dev.example.panels",
            instanceID: "instance-cleanup",
            sessionID: "session-cleanup",
            payload: #"{"title":"Panels","root":{"kind":"text","id":"status","value":"ready"}}"#
        ))

        service.receive(event(
            kind: .uiClose,
            pluginID: "dev.example.panels",
            instanceID: "instance-cleanup",
            sessionID: "session-cleanup",
            payload: "{}"
        ))

        XCTAssertEqual(
            spy.cancelledContexts,
            [PluginCapabilityContext(
                pluginID: "dev.example.panels",
                sessionID: "instance-cleanup"
            )]
        )
    }

    func testExplicitCancelAndShutdownCleanAdapterSessions() {
        let spy = SpyContextAdapter()
        let service = PluginPlatformService(
            runtime: FakePluginPlatformRuntime(),
            capabilityRouter: PluginCapabilityRouter(adapters: [spy]),
            startImmediately: false,
            presentsSessionWindows: false
        )
        for suffix in ["cancel", "shutdown"] {
            service.receive(event(
                kind: .uiOpen,
                pluginID: "dev.example.panels",
                instanceID: "instance-\(suffix)",
                sessionID: "session-\(suffix)",
                payload: #"{"title":"Panels","root":{"kind":"text","id":"status","value":"ready"}}"#
            ))
        }

        service.cancel(sessionID: "session-cancel")
        service.shutdown()

        XCTAssertTrue(spy.cancelledContexts.contains(
            PluginCapabilityContext(
                pluginID: "dev.example.panels",
                sessionID: "instance-cancel"
            )
        ))
        XCTAssertTrue(spy.cancelledContexts.contains(
            PluginCapabilityContext(
                pluginID: "dev.example.panels",
                sessionID: "instance-shutdown"
            )
        ))
        XCTAssertTrue(service.sessions.isEmpty)
    }

    func testSuccessfulCommandClearsPreviousError() {
        let service = PluginPlatformService(runtime: FakePluginPlatformRuntime())
        service.receive(event(
            kind: .error,
            pluginID: "dev.example.one",
            payload: #"{"message":"old failure"}"#
        ))

        service.startCommand(pluginID: "dev.example.one", commandID: "main")

        XCTAssertNil(service.lastError)
    }

    func testDefaultCommandUsesFirstCatalogCommand() {
        let runtime = FakePluginPlatformRuntime()
        runtime.statusRecords = [
            PluginStatusRecord(
                pluginId: "dev.example.panels-desk",
                version: "0.4.0",
                updatedAtUnixSeconds: 1,
                publisher: "Atlas",
                packageRoot: "root",
                trustTier: "sideloaded",
                grantedCapabilities: [],
                deniedCapabilities: [],
                observingUpdate: false,
                catalogJson: """
                {
                  "title":"Panels Desk",
                  "commands":[
                    {
                      "id":"browse","title":"Browse","description":"",
                      "aliases":[],"localizations":{}
                    },
                    {
                      "id":"settings","title":"Settings","description":"",
                      "aliases":[],"localizations":{}
                    }
                  ]
                }
                """
            ),
        ]
        let service = PluginPlatformService(runtime: runtime)

        service.startDefaultCommand(pluginID: "dev.example.panels-desk")

        XCTAssertEqual(runtime.lastStartedCommandID, "browse")
    }

    func testEmptyInstallSkipsPlatformStartSoNoKeychainPrompt() {
        let runtime = FakePluginPlatformRuntime()
        runtime.hasInstalledContent = false
        let service = PluginPlatformService(runtime: runtime, presentsSessionWindows: false)

        XCTAssertEqual(runtime.startCount, 0, "空装机不应拉起平台(会触发钥匙串授权)")

        service.ensureStarted()
        XCTAssertEqual(runtime.startCount, 1)
    }

    func testToggleCommandStartsOnlyOncePerCommand() {
        let runtime = FakePluginPlatformRuntime()
        let service = PluginPlatformService(
            runtime: runtime,
            startImmediately: false,
            presentsSessionWindows: false
        )

        service.toggleCommand(pluginID: "dev.example.panels", commandID: "main")
        service.receive(event(
            kind: .uiOpen,
            pluginID: "dev.example.panels",
            commandID: "main",
            instanceID: "instance-main",
            sessionID: "session-main",
            payload: #"{"title":"Panels","root":{"kind":"text","id":"root","value":"ready"}}"#
        ))
        service.toggleCommand(pluginID: "dev.example.panels", commandID: "main")

        XCTAssertEqual(runtime.startCommandCount, 1)
        XCTAssertEqual(runtime.lastStartedPluginID, "dev.example.panels")
        XCTAssertEqual(runtime.lastStartedCommandID, "main")
    }

    func testPluginCommandsResolveLocaleAndMatchAliases() throws {
        let runtime = FakePluginPlatformRuntime()
        runtime.statusRecords = [
            PluginStatusRecord(
                pluginId: "dev.example.ai",
                version: "1.0.0",
                updatedAtUnixSeconds: 1_721_779_200,
                publisher: "Example",
                packageRoot: "abc",
                trustTier: "sideloaded",
                grantedCapabilities: [],
                deniedCapabilities: [],
                observingUpdate: false,
                catalogJson: """
                {
                  "title":"AI Web Hub",
                  "description":"Default description",
                  "aliases":["chatgpt"],
                  "localizations":{
                    "zh-Hans":{
                      "title":"AI 网页助手",
                      "description":"中文描述",
                      "aliases":["大模型助手"]
                    }
                  },
                  "commands":[{
                    "id":"main",
                    "title":"Open",
                    "description":"Launch",
                    "aliases":["grok"],
                    "localizations":{
                      "zh-Hans":{
                        "title":"打开 AI",
                        "description":"启动插件",
                        "aliases":["切换AI"]
                      }
                    }
                  }]
                }
                """
            ),
        ]
        let service = PluginPlatformService(runtime: runtime)
        let provider = PluginCommandProvider(service: service, preferredLanguages: { ["zh-Hans-CN"] })
        let status = try XCTUnwrap(runtime.statusRecords.first)

        let localized = try XCTUnwrap(provider.results(for: "大模型").first)
        XCTAssertEqual(localized.title, "打开 AI")
        XCTAssertEqual(localized.subtitle, "启动插件")
        XCTAssertEqual(
            status.resolvedCatalog(preferredLanguages: ["zh-Hans-CN"]).title,
            "AI 网页助手"
        )
        XCTAssertTrue(status.matchesCatalogQuery("中文描述", preferredLanguages: ["zh-Hans-CN"]))
        XCTAssertTrue(status.matchesCatalogQuery("大模型助手", preferredLanguages: ["en-US"]))
        XCTAssertFalse(provider.results(for: "切换AI").isEmpty)
        let crossLanguageProvider = PluginCommandProvider(
            service: service,
            preferredLanguages: { ["en-US"] }
        )
        XCTAssertFalse(crossLanguageProvider.results(for: "切换AI").isEmpty)

        guard case .execute(let action) = localized.action else {
            return XCTFail("expected executable plugin command")
        }
        action()
        XCTAssertEqual(runtime.lastStartedPluginID, "dev.example.ai")
        XCTAssertEqual(runtime.lastStartedCommandID, "main")
    }

    private func event(
        kind: PluginHostEventKind,
        pluginID: String,
        commandID: String = "main",
        instanceID: String? = nil,
        sessionID: String? = nil,
        requestID: String? = nil,
        payload: String
    ) -> PluginHostEvent {
        PluginHostEvent(
            kind: kind,
            pluginId: pluginID,
            commandId: commandID,
            instanceId: instanceID,
            sessionId: sessionID,
            requestId: requestID,
            payloadJson: payload
        )
    }
}

@MainActor
private final class SpyContextAdapter: PlatformCapabilityAdapter {
    let capabilities: Set<String> = ["test.context"]
    private(set) var context: PluginCapabilityContext?
    private(set) var cancelledContexts: [PluginCapabilityContext] = []

    func perform(
        context: PluginCapabilityContext,
        request _: PluginHostRequestPayload
    ) async throws -> Any {
        self.context = context
        return true
    }

    func cancelSession(pluginID: String, sessionID: String) {
        cancelledContexts.append(
            PluginCapabilityContext(pluginID: pluginID, sessionID: sessionID)
        )
    }
}

final class FakePluginPlatformRuntime: PluginPlatformRuntime, @unchecked Sendable {
    var callback: (any PluginPlatformCallback)?
    var lastEventPluginID: String?
    var lastEventInstanceID: String?
    var lastEventJSON: String?
    var statusRecords: [PluginStatusRecord] = []
    var lastStartedPluginID: String?
    var lastStartedCommandID: String?
    var startCommandCount = 0
    var startCount = 0
    var hasInstalledContent = true

    func start(callback: any PluginPlatformCallback) throws {
        startCount += 1
        self.callback = callback
    }
    func stage(package: Data) throws -> PluginStageResult { throw TestError.unsupported }
    func apply(stageID: String, grants: [PluginCapabilityGrant]) throws {}
    func statuses() throws -> [PluginStatusRecord] { statusRecords }
    func diagnostics(pluginID: String) throws -> PluginDiagnosticRecord { throw TestError.unsupported }
    func startCommand(pluginID: String, commandID: String, argumentsJSON: String) throws -> String {
        startCommandCount += 1
        lastStartedPluginID = pluginID
        lastStartedCommandID = commandID
        return "instance"
    }

    func sendEvent(pluginID: String, instanceID: String, eventJSON: String) throws {
        lastEventPluginID = pluginID
        lastEventInstanceID = instanceID
        lastEventJSON = eventJSON
    }

    func cancel(pluginID: String, instanceID: String) throws {}
    func respond(requestID: String, responseJSON: String) throws {}
    func stop(pluginID: String) throws {}
    func restart(pluginID: String) throws {}
    func resetCommandBreaker(pluginID: String, commandID: String) throws {}
    func replaceGrants(pluginID: String, grants: [PluginCapabilityGrant]) throws {}
    func rollback(pluginID: String, clearData: Bool) throws {}
    func clearData(pluginID: String) throws {}
    func uninstall(pluginID: String) throws {}
    func developerModeEnabled() throws -> Bool { false }
    func setDeveloperMode(enabled: Bool) throws {}
    func saveDeveloperGrant(
        pluginID: String,
        selectedPaths: [String],
        allowDirectNetwork: Bool,
        approvedCommandsJSON: String
    ) throws {}
    func revokeDeveloperGrant(pluginID: String) throws -> Bool { false }

    enum TestError: Error { case unsupported }
}
