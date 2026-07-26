import XCTest
@testable import Atlas

@MainActor
final class PluginAIJobStoreTests: XCTestCase {
    func testBatchReplayAndAcknowledgement() throws {
        let store = PluginAIJobStore(clock: FakePluginClock(now: 100))
        let owner = PluginAIJobOwner(pluginID: "plugin-a", sessionID: "session-a")
        let id = try store.create(owner: owner, engineKind: "byok", engineName: "OpenAI")
        try store.attachRequestID(jobID: id, requestID: 7)
        try store.append(jobID: id, kind: .content, text: "one")
        try store.append(jobID: id, kind: .reasoning, text: "two")

        let first = try store.batch(jobID: id, owner: owner, after: 0)
        let replay = try store.batch(jobID: id, owner: owner, after: 0)
        XCTAssertEqual(first.events, replay.events)
        XCTAssertEqual(first.cursor, 2)
        XCTAssertTrue(try store.batch(jobID: id, owner: owner, after: 2).events.isEmpty)
    }

    func testForeignOwnerCannotReadOrCancelJob() throws {
        let store = PluginAIJobStore(clock: FakePluginClock(now: 100))
        let owner = PluginAIJobOwner(pluginID: "plugin-a", sessionID: "session-a")
        let foreign = PluginAIJobOwner(pluginID: "plugin-b", sessionID: "session-b")
        let id = try store.create(owner: owner, engineKind: "cli", engineName: "Codex")
        try store.attachRequestID(jobID: id, requestID: 7)
        XCTAssertThrowsError(try store.batch(jobID: id, owner: foreign, after: 0))
        XCTAssertThrowsError(try store.cancel(jobID: id, owner: foreign))
    }

    func testOneActiveJobPerOwnerAndTerminalAllowsReplacement() throws {
        let store = PluginAIJobStore(clock: FakePluginClock(now: 100))
        let owner = PluginAIJobOwner(pluginID: "plugin-a", sessionID: "session-a")
        let first = try store.create(owner: owner, engineKind: "byok", engineName: "OpenAI")
        XCTAssertThrowsError(
            try store.create(owner: owner, engineKind: "byok", engineName: "OpenAI")
        )
        try store.markTerminal(jobID: first, terminal: .completed)
        XCTAssertNoThrow(
            try store.create(owner: owner, engineKind: "byok", engineName: "OpenAI")
        )
    }

    func testBatchAndTotalUTF8LimitsAreEnforced() throws {
        let store = PluginAIJobStore(clock: FakePluginClock(now: 100))
        let owner = PluginAIJobOwner(pluginID: "plugin-a", sessionID: "session-a")
        let id = try store.create(owner: owner, engineKind: "byok", engineName: "OpenAI")
        try store.append(jobID: id, kind: .content, text: String(repeating: "你", count: 30_000))
        let first = try store.batch(jobID: id, owner: owner, after: 0)
        XCTAssertLessThanOrEqual(
            first.events.reduce(0) { $0 + $1.text.lengthOfBytes(using: .utf8) },
            64 * 1_024
        )
        XCTAssertGreaterThan(first.cursor, 0)

        let secondID = try store.create(
            owner: PluginAIJobOwner(pluginID: "plugin-b", sessionID: "session-b"),
            engineKind: "byok",
            engineName: "OpenAI"
        )
        XCTAssertThrowsError(
            try store.append(
                jobID: secondID,
                kind: .content,
                text: String(repeating: "x", count: 2 * 1_024 * 1_024 + 1)
            )
        )
    }

    func testDeadlineTerminalReplayAndReaping() throws {
        let clock = FakePluginClock(now: 100)
        let store = PluginAIJobStore(clock: clock)
        let owner = PluginAIJobOwner(pluginID: "plugin-a", sessionID: "session-a")
        let id = try store.create(owner: owner, engineKind: "cli", engineName: "Codex")
        try store.attachRequestID(jobID: id, requestID: 9)

        clock.now = 701
        XCTAssertEqual(store.reap(), [9])
        XCTAssertEqual(
            try store.batch(jobID: id, owner: owner, after: 0).terminal,
            .cancelled
        )
        clock.now = 760
        XCTAssertNoThrow(try store.batch(jobID: id, owner: owner, after: 0))
        clock.now = 762
        XCTAssertTrue(store.reap().isEmpty)
        XCTAssertThrowsError(try store.batch(jobID: id, owner: owner, after: 0))
    }

    func testTerminalIsReturnedOnlyAfterFinalEventAndIsReplaySafe() throws {
        let store = PluginAIJobStore(clock: FakePluginClock(now: 100))
        let owner = PluginAIJobOwner(pluginID: "plugin-a", sessionID: "session-a")
        let id = try store.create(owner: owner, engineKind: "byok", engineName: "OpenAI")
        try store.append(jobID: id, kind: .content, text: String(repeating: "x", count: 70_000))
        try store.markTerminal(jobID: id, terminal: .completed)

        let first = try store.batch(jobID: id, owner: owner, after: 0)
        XCTAssertNil(first.terminal)
        let final = try store.batch(jobID: id, owner: owner, after: first.cursor)
        XCTAssertEqual(final.terminal, .completed)
        XCTAssertEqual(
            try store.batch(jobID: id, owner: owner, after: first.cursor),
            final
        )
    }

    func testCancelOwnerReturnsTrustedRequestsAndRemovesJobs() throws {
        let store = PluginAIJobStore(clock: FakePluginClock(now: 100))
        let owner = PluginAIJobOwner(pluginID: "plugin-a", sessionID: "session-a")
        let id = try store.create(owner: owner, engineKind: "cli", engineName: "Codex")
        try store.attachRequestID(jobID: id, requestID: 11)

        XCTAssertEqual(store.cancel(owner: owner), [11])
        XCTAssertThrowsError(try store.batch(jobID: id, owner: owner, after: 0))
    }
}

private final class FakePluginClock: PluginClock {
    var now: TimeInterval

    init(now: TimeInterval) {
        self.now = now
    }
}
