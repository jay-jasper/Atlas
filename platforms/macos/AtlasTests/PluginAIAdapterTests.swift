import XCTest
@testable import Atlas

@MainActor
final class PluginAIAdapterTests: XCTestCase {
    private let context = PluginCapabilityContext(pluginID: "plugin-a", sessionID: "session-a")

    func testStartPollReasoningCompletionAndReplay() async throws {
        let engine = FakePluginAIEngine(
            status: .configured(kind: "byok", name: "OpenAI", reasoning: true)
        )
        let adapter = PluginAIAdapter(engine: engine, pollInterval: .milliseconds(1))
        let start = try await adapter.perform(
            context: context,
            request: try request(json: [
                "action": "start",
                "systemPrompt": "role",
                "messages": [["role": "user", "content": "question"]],
            ])
        ) as! [String: Any]
        let jobID = try XCTUnwrap(start["jobId"] as? String)

        engine.emitReasoning("check")
        engine.emitContent("answer")
        engine.finish()
        await drainCallbacks()

        let batch = try await next(adapter: adapter, jobID: jobID, context: context)
        let events = try XCTUnwrap(batch["events"] as? [[String: Any]])
        XCTAssertEqual(events.compactMap { $0["kind"] as? String }, ["reasoning", "content"])
        XCTAssertEqual(
            (batch["terminal"] as? [String: Any])?["state"] as? String,
            "completed"
        )

        let replay = try await next(adapter: adapter, jobID: jobID, context: context)
        XCTAssertEqual(
            (replay["events"] as? [[String: Any]])?.compactMap { $0["sequence"] as? Int },
            events.compactMap { $0["sequence"] as? Int }
        )
    }

    func testStatusReturnsOnlySafeEngineFields() async throws {
        let engine = FakePluginAIEngine(
            status: .configured(kind: "cli", name: "Codex CLI", reasoning: false)
        )
        let adapter = PluginAIAdapter(engine: engine)

        let status = try await adapter.perform(
            context: context,
            request: try request(json: ["action": "status"])
        ) as! [String: Any]
        let encoded = String(
            decoding: try JSONSerialization.data(withJSONObject: status, options: [.sortedKeys]),
            as: UTF8.self
        )

        XCTAssertEqual(status["configured"] as? Bool, true)
        XCTAssertEqual(status["engineKind"] as? String, "cli")
        XCTAssertEqual(status["engineName"] as? String, "Codex CLI")
        XCTAssertEqual(status["reasoningAvailable"] as? Bool, false)
        XCTAssertEqual(
            Set(status.keys),
            ["configured", "engineKind", "engineName", "reasoningAvailable"]
        )
        XCTAssertFalse(encoded.contains("providerId"))
        XCTAssertFalse(encoded.contains("baseUrl"))
        XCTAssertFalse(encoded.contains("apiKey"))
        XCTAssertFalse(encoded.contains("/usr/local/bin"))
    }

    func testStartRejectsAbsentGlobalConfiguration() async throws {
        let adapter = PluginAIAdapter(
            engine: FakePluginAIEngine(
                status: .unconfigured(recovery: "Configure Atlas AI first.")
            )
        )

        await assertThrows("ai-not-configured") {
            _ = try await adapter.perform(
                context: self.context,
                request: try self.startRequest()
            )
        }
    }

    func testSecondStartForOwnerIsBusy() async throws {
        let adapter = PluginAIAdapter(
            engine: FakePluginAIEngine(
                status: .configured(kind: "byok", name: "OpenAI", reasoning: true)
            )
        )
        _ = try await adapter.perform(context: context, request: try startRequest())

        await assertThrows("ai-busy") {
            _ = try await adapter.perform(
                context: self.context,
                request: try self.startRequest()
            )
        }
    }

    func testCancelUsesTrustedRequestID() async throws {
        let engine = FakePluginAIEngine(
            status: .configured(kind: "byok", name: "OpenAI", reasoning: true),
            requestID: 42
        )
        let adapter = PluginAIAdapter(engine: engine)
        let start = try await adapter.perform(
            context: context,
            request: try startRequest()
        ) as! [String: Any]
        let jobID = try XCTUnwrap(start["jobId"] as? String)

        _ = try await adapter.perform(
            context: context,
            request: try request(json: ["action": "cancel", "jobId": jobID])
        )

        XCTAssertEqual(engine.cancelledRequestIDs, [42])
        let batch = try await next(adapter: adapter, jobID: jobID, context: context)
        XCTAssertEqual(
            (batch["terminal"] as? [String: Any])?["state"] as? String,
            "cancelled"
        )
    }

    func testForeignOwnerCannotPollOrCancel() async throws {
        let adapter = PluginAIAdapter(
            engine: FakePluginAIEngine(
                status: .configured(kind: "byok", name: "OpenAI", reasoning: true)
            )
        )
        let start = try await adapter.perform(
            context: context,
            request: try startRequest()
        ) as! [String: Any]
        let jobID = try XCTUnwrap(start["jobId"] as? String)
        let foreign = PluginCapabilityContext(pluginID: "plugin-a", sessionID: "session-b")

        await assertThrows("ai-job-owner-mismatch") {
            _ = try await adapter.perform(
                context: foreign,
                request: try self.request(json: [
                    "action": "next", "jobId": jobID, "cursor": 0,
                ])
            )
        }
        await assertThrows("ai-job-owner-mismatch") {
            _ = try await adapter.perform(
                context: foreign,
                request: try self.request(json: ["action": "cancel", "jobId": jobID])
            )
        }
    }

    func testEmptyLongPollReturnsAfterInjectedWait() async throws {
        let waits = WaitCounter()
        let adapter = PluginAIAdapter(
            engine: FakePluginAIEngine(
                status: .configured(kind: "byok", name: "OpenAI", reasoning: true)
            ),
            pollInterval: .milliseconds(1),
            maxPollAttempts: 1,
            sleep: { _ in waits.count += 1 }
        )
        let start = try await adapter.perform(
            context: context,
            request: try startRequest()
        ) as! [String: Any]
        let jobID = try XCTUnwrap(start["jobId"] as? String)

        let batch = try await next(adapter: adapter, jobID: jobID, context: context)

        XCTAssertEqual(waits.count, 1)
        XCTAssertEqual((batch["events"] as? [[String: Any]])?.count, 0)
        XCTAssertTrue(batch["terminal"] is NSNull)
    }

    func testSessionCloseCancelsAndRemovesJob() async throws {
        let engine = FakePluginAIEngine(
            status: .configured(kind: "cli", name: "Codex CLI", reasoning: false),
            requestID: 77
        )
        let adapter = PluginAIAdapter(engine: engine)
        let start = try await adapter.perform(
            context: context,
            request: try startRequest()
        ) as! [String: Any]
        let jobID = try XCTUnwrap(start["jobId"] as? String)

        adapter.cancelSession(pluginID: context.pluginID, sessionID: context.sessionID)

        XCTAssertEqual(engine.cancelledRequestIDs, [77])
        await assertThrows("ai-job-not-found") {
            _ = try await self.next(adapter: adapter, jobID: jobID, context: self.context)
        }
    }

    private func startRequest() throws -> PluginHostRequestPayload {
        try request(json: [
            "action": "start",
            "systemPrompt": "role",
            "messages": [["role": "user", "content": "question"]],
        ])
    }

    private func next(
        adapter: PluginAIAdapter,
        jobID: String,
        context: PluginCapabilityContext
    ) async throws -> [String: Any] {
        try await adapter.perform(
            context: context,
            request: try request(json: [
                "action": "next", "jobId": jobID, "cursor": 0,
            ])
        ) as! [String: Any]
    }

    private func request(json: [String: Any]) throws -> PluginHostRequestPayload {
        PluginHostRequestPayload(
            capability: "ai.generate",
            operation: "generate",
            resource: nil,
            payload: Array(try JSONSerialization.data(withJSONObject: json, options: [.sortedKeys]))
        )
    }

    private func drainCallbacks() async {
        for _ in 0..<4 {
            await Task.yield()
        }
    }

    private func assertThrows(
        _ expected: String,
        operation: () async throws -> Void,
        file: StaticString = #filePath,
        line: UInt = #line
    ) async {
        do {
            try await operation()
            XCTFail("Expected \(expected)", file: file, line: line)
        } catch {
            XCTAssertEqual(error.localizedDescription, expected, file: file, line: line)
        }
    }
}

@MainActor
private final class FakePluginAIEngine: PluginAIEngine {
    var engineStatus: PluginAIEngineStatus
    var requestID: UInt64
    private(set) var cancelledRequestIDs: [UInt64] = []
    private var sink: (any AiChatStreamDelegate)?

    init(status: PluginAIEngineStatus, requestID: UInt64 = 1) {
        engineStatus = status
        self.requestID = requestID
    }

    func status() -> PluginAIEngineStatus {
        engineStatus
    }

    func start(
        systemPrompt _: String,
        messages _: [PluginAIInputMessage],
        sink: any AiChatStreamDelegate
    ) throws -> UInt64 {
        self.sink = sink
        return requestID
    }

    func cancel(requestID: UInt64) {
        cancelledRequestIDs.append(requestID)
    }

    func emitReasoning(_ text: String) {
        sink?.onReasoningDelta(requestId: requestID, text: text)
    }

    func emitContent(_ text: String) {
        sink?.onDelta(requestId: requestID, text: text)
    }

    func finish() {
        sink?.onDone(requestId: requestID)
    }
}

@MainActor
private final class WaitCounter {
    var count = 0
}
