import XCTest
@testable import Atlas

@MainActor
final class PluginSandboxTests: XCTestCase {
    func testStoreBuildDisablesExecutablePluginPlatform() {
        XCTAssertFalse(DistributionPolicy.allowsExecutablePluginsForStore)
    }

    func testExternalFileRequiresIssuedBookmarkHandle() throws {
        let store = InMemoryPluginBookmarkStore()
        let adapter = PluginFileAdapter(bookmarkStore: store)

        XCTAssertThrowsError(try adapter.read(pluginID: "dev.example.a", handle: UUID().uuidString))

        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data("allowed".utf8).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let handle = try adapter.issue(pluginID: "dev.example.a", url: file)
        XCTAssertEqual(try adapter.read(pluginID: "dev.example.a", handle: handle), Data("allowed".utf8))
        XCTAssertThrowsError(try adapter.read(pluginID: "dev.example.b", handle: handle))
    }

    func testUserSelectedFilePickReturnsOnlyOpaqueMetadata() async throws {
        let store = InMemoryPluginBookmarkStore()
        let file = FileManager.default.temporaryDirectory
            .appendingPathComponent("brief-\(UUID().uuidString).pdf")
        try Data("allowed".utf8).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let adapter = PluginFileAdapter(bookmarkStore: store, pickFile: { _ in file })

        let result = try await adapter.perform(
            context: PluginCapabilityContext(pluginID: "dev.example.a", sessionID: "session"),
            request: try pickRequest(types: ["application/pdf"], maxBytes: 1_024)
        )
        let metadata = try XCTUnwrap(result as? [String: Any])
        let handle = try XCTUnwrap(metadata["handle"] as? String)

        XCTAssertNotNil(UUID(uuidString: handle))
        XCTAssertEqual(metadata["name"] as? String, file.lastPathComponent)
        XCTAssertEqual(metadata["contentType"] as? String, "application/pdf")
        XCTAssertEqual(metadata["size"] as? Int, 7)
        XCTAssertNil(metadata["path"])
        XCTAssertNil(metadata["bytes"])
        XCTAssertEqual(
            try adapter.read(pluginID: "dev.example.a", handle: handle, maxBytes: 1_024),
            Data("allowed".utf8)
        )
        XCTAssertThrowsError(
            try adapter.read(pluginID: "dev.example.b", handle: handle, maxBytes: 1_024)
        )
    }

    func testUserSelectedFilePickCancellationIsNotAnError() async throws {
        let adapter = PluginFileAdapter(
            bookmarkStore: InMemoryPluginBookmarkStore(),
            pickFile: { _ in nil }
        )
        let result = try await adapter.perform(
            context: PluginCapabilityContext(pluginID: "dev.example.a", sessionID: "session"),
            request: try pickRequest(types: ["image/*"], maxBytes: 1_024)
        )
        XCTAssertTrue(result is NSNull)
    }

    func testUserSelectedFilePickRejectsOversizedAndUnsupportedFiles() async throws {
        let oversized = FileManager.default.temporaryDirectory
            .appendingPathComponent("oversized-\(UUID().uuidString).txt")
        try Data("too large".utf8).write(to: oversized)
        defer { try? FileManager.default.removeItem(at: oversized) }
        let oversizedAdapter = PluginFileAdapter(
            bookmarkStore: InMemoryPluginBookmarkStore(),
            pickFile: { _ in oversized }
        )
        await XCTAssertThrowsErrorAsync {
            _ = try await oversizedAdapter.perform(
                context: PluginCapabilityContext(pluginID: "dev.example.a", sessionID: "session"),
                request: try self.pickRequest(types: ["text/plain"], maxBytes: 2)
            )
        }

        let unsupported = FileManager.default.temporaryDirectory
            .appendingPathComponent("page-\(UUID().uuidString).html")
        try Data("<html></html>".utf8).write(to: unsupported)
        defer { try? FileManager.default.removeItem(at: unsupported) }
        let unsupportedAdapter = PluginFileAdapter(
            bookmarkStore: InMemoryPluginBookmarkStore(),
            pickFile: { _ in unsupported }
        )
        await XCTAssertThrowsErrorAsync {
            _ = try await unsupportedAdapter.perform(
                context: PluginCapabilityContext(pluginID: "dev.example.a", sessionID: "session"),
                request: try self.pickRequest(types: ["text/plain"], maxBytes: 1_024)
            )
        }
    }

    private func pickRequest(types: [String], maxBytes: Int) throws -> PluginHostRequestPayload {
        let payload = try JSONSerialization.data(withJSONObject: [
            "action": "pick",
            "allowedContentTypes": types,
            "maxBytes": maxBytes,
        ])
        return PluginHostRequestPayload(
            capability: "files.user-selected",
            operation: "pick",
            resource: nil,
            payload: Array(payload)
        )
    }
}

private func XCTAssertThrowsErrorAsync(
    _ expression: () async throws -> Void,
    file: StaticString = #filePath,
    line: UInt = #line
) async {
    do {
        try await expression()
        XCTFail("Expected error", file: file, line: line)
    } catch {}
}

private final class InMemoryPluginBookmarkStore: PluginBookmarkStoring {
    private var records: [String: URL] = [:]

    func issue(pluginID: String, url: URL) throws -> String {
        let handle = UUID().uuidString
        records["\(pluginID):\(handle)"] = url
        return handle
    }

    func resolve(pluginID: String, handle: String) throws -> URL {
        guard let url = records["\(pluginID):\(handle)"] else {
            throw PluginPlatformAdapterError.invalidBookmark
        }
        return url
    }
}
