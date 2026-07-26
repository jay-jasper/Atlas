import XCTest
@testable import Atlas

@MainActor
final class PluginFileSaveAdapterTests: XCTestCase {
    private var temporaryDirectory: URL!
    private let context = PluginCapabilityContext(pluginID: "plugin-a", sessionID: "session-a")

    override func setUpWithError() throws {
        temporaryDirectory = FileManager.default.temporaryDirectory
            .appendingPathComponent("atlas-plugin-save-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(
            at: temporaryDirectory,
            withIntermediateDirectories: true
        )
    }

    override func tearDownWithError() throws {
        if let temporaryDirectory {
            try? FileManager.default.removeItem(at: temporaryDirectory)
        }
    }

    func testChunkedSaveFinishesAtomically() async throws {
        let destination = temporaryDirectory.appendingPathComponent("report.md")
        let adapter = PluginFileSaveAdapter(panel: FakePluginSavePanel(result: destination))
        let id = try await begin(adapter: adapter, totalBytes: 11)

        try await append(adapter: adapter, id: id, index: 0, chunk: "hello ")
        try await append(adapter: adapter, id: id, index: 1, chunk: "world")
        let result = try await adapter.perform(
            context: context,
            request: try request(json: ["action": "finish", "id": id])
        ) as! [String: String]

        XCTAssertEqual(try String(contentsOf: destination, encoding: .utf8), "hello world")
        XCTAssertEqual(result["fileName"], "report.md")
        XCTAssertFalse(
            FileManager.default.fileExists(atPath: adapter.temporaryPathForTest(id))
        )
    }

    func testPanelCancellationReturnsNullWithoutCreatingTransaction() async throws {
        let adapter = PluginFileSaveAdapter(panel: FakePluginSavePanel(result: nil))

        let result = try await adapter.perform(
            context: context,
            request: try request(json: [
                "action": "begin",
                "suggestedName": "report.md",
                "contentType": "text/markdown",
                "totalBytes": 0,
            ])
        )

        XCTAssertTrue(result is NSNull)
    }

    func testBeginRejectsInvalidExtensionContentTypeAndTotalLimit() async throws {
        let adapter = PluginFileSaveAdapter(
            panel: FakePluginSavePanel(
                result: temporaryDirectory.appendingPathComponent("report.md")
            )
        )
        for payload in [
            [
                "action": "begin", "suggestedName": "report.txt",
                "contentType": "text/markdown", "totalBytes": 1,
            ],
            [
                "action": "begin", "suggestedName": "report.md",
                "contentType": "text/plain", "totalBytes": 1,
            ],
            [
                "action": "begin", "suggestedName": "report.md",
                "contentType": "text/markdown", "totalBytes": 16 * 1_024 * 1_024 + 1,
            ],
        ] as [[String: Any]] {
            await assertThrows("invalid-argument") {
                _ = try await adapter.perform(
                    context: self.context,
                    request: try self.request(json: payload)
                )
            }
        }
    }

    func testBeginRejectsPanelDestinationWithoutMarkdownExtension() async throws {
        let adapter = PluginFileSaveAdapter(
            panel: FakePluginSavePanel(
                result: temporaryDirectory.appendingPathComponent("report.txt")
            )
        )

        await assertThrows("invalid-argument") {
            _ = try await adapter.perform(
                context: self.context,
                request: try self.request(json: [
                    "action": "begin",
                    "suggestedName": "report.md",
                    "contentType": "text/markdown",
                    "totalBytes": 0,
                ])
            )
        }
    }

    func testAppendRejectsDuplicateAndSkippedIndexes() async throws {
        let adapter = makeAdapter()
        let id = try await begin(adapter: adapter, totalBytes: 2)
        try await append(adapter: adapter, id: id, index: 0, chunk: "a")

        for index in [0, 2] {
            await assertThrows("save-invalid-index") {
                try await self.append(adapter: adapter, id: id, index: index, chunk: "b")
            }
        }
    }

    func testFinishRejectsTotalMismatch() async throws {
        let adapter = makeAdapter()
        let id = try await begin(adapter: adapter, totalBytes: 2)
        try await append(adapter: adapter, id: id, index: 0, chunk: "a")

        await assertThrows("save-total-mismatch") {
            _ = try await adapter.perform(
                context: self.context,
                request: try self.request(json: ["action": "finish", "id": id])
            )
        }
    }

    func testAppendEnforcesChunkAndDeclaredTotalLimits() async throws {
        let adapter = makeAdapter()
        let largeID = try await begin(adapter: adapter, totalBytes: 64 * 1_024 + 1)
        await assertThrows("save-chunk-too-large") {
            try await self.append(
                adapter: adapter,
                id: largeID,
                index: 0,
                chunk: String(repeating: "x", count: 64 * 1_024 + 1)
            )
        }

        let totalID = try await begin(adapter: adapter, totalBytes: 1)
        await assertThrows("save-total-exceeded") {
            try await self.append(adapter: adapter, id: totalID, index: 0, chunk: "ab")
        }
    }

    func testForeignSessionCannotAppendFinishOrCancel() async throws {
        let adapter = makeAdapter()
        let id = try await begin(adapter: adapter, totalBytes: 1)
        let foreign = PluginCapabilityContext(pluginID: "plugin-a", sessionID: "session-b")

        for payload in [
            ["action": "append", "id": id, "index": 0, "chunk": "a"],
            ["action": "finish", "id": id],
            ["action": "cancel", "id": id],
        ] as [[String: Any]] {
            await assertThrows("save-owner-mismatch") {
                _ = try await adapter.perform(
                    context: foreign,
                    request: try self.request(json: payload)
                )
            }
        }
    }

    func testExplicitCancelRemovesTemporaryFile() async throws {
        let adapter = makeAdapter()
        let id = try await begin(adapter: adapter, totalBytes: 1)
        let temporaryPath = adapter.temporaryPathForTest(id)

        _ = try await adapter.perform(
            context: context,
            request: try request(json: ["action": "cancel", "id": id])
        )

        XCTAssertFalse(FileManager.default.fileExists(atPath: temporaryPath))
    }

    func testTimeoutClosesAndRemovesTransaction() async throws {
        let clock = SaveFakeClock(now: 100)
        let adapter = PluginFileSaveAdapter(panel: makePanel(), timeout: 60, clock: clock)
        let id = try await begin(adapter: adapter, totalBytes: 1)
        let temporaryPath = adapter.temporaryPathForTest(id)
        clock.now = 161

        await assertThrows("save-transaction-not-found") {
            try await self.append(adapter: adapter, id: id, index: 0, chunk: "a")
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: temporaryPath))
    }

    func testSessionCleanupCancelsOwnedTransactionsOnly() async throws {
        let adapter = makeAdapter()
        let owned = try await begin(adapter: adapter, totalBytes: 1)
        let otherContext = PluginCapabilityContext(pluginID: "plugin-a", sessionID: "session-b")
        let other = try await begin(adapter: adapter, context: otherContext, totalBytes: 1)

        adapter.cancelSession(pluginID: context.pluginID, sessionID: context.sessionID)

        XCTAssertFalse(
            FileManager.default.fileExists(atPath: adapter.temporaryPathForTest(owned))
        )
        XCTAssertTrue(
            FileManager.default.fileExists(atPath: adapter.temporaryPathForTest(other))
        )
    }

    private func makePanel() -> FakePluginSavePanel {
        FakePluginSavePanel(result: temporaryDirectory.appendingPathComponent("report.md"))
    }

    private func makeAdapter() -> PluginFileSaveAdapter {
        PluginFileSaveAdapter(panel: makePanel())
    }

    private func begin(
        adapter: PluginFileSaveAdapter,
        context: PluginCapabilityContext? = nil,
        totalBytes: Int
    ) async throws -> String {
        let begin = try await adapter.perform(
            context: context ?? self.context,
            request: try request(json: [
                "action": "begin",
                "suggestedName": "report.md",
                "contentType": "text/markdown",
                "totalBytes": totalBytes,
            ])
        ) as! [String: String]
        return try XCTUnwrap(begin["id"])
    }

    private func append(
        adapter: PluginFileSaveAdapter,
        id: String,
        index: Int,
        chunk: String
    ) async throws {
        _ = try await adapter.perform(
            context: context,
            request: try request(json: [
                "action": "append", "id": id, "index": index, "chunk": chunk,
            ])
        )
    }

    private func request(json: [String: Any]) throws -> PluginHostRequestPayload {
        PluginHostRequestPayload(
            capability: "files.save",
            operation: "save",
            resource: nil,
            payload: Array(try JSONSerialization.data(withJSONObject: json, options: [.sortedKeys]))
        )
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
private final class FakePluginSavePanel: PluginSavePanelPresenting {
    let result: URL?

    init(result: URL?) {
        self.result = result
    }

    func chooseDestination(suggestedName _: String) async -> URL? {
        result
    }
}

private final class SaveFakeClock: PluginClock {
    var now: TimeInterval

    init(now: TimeInterval) {
        self.now = now
    }
}
