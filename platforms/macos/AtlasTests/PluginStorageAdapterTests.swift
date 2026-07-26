import XCTest
@testable import Atlas

@MainActor
final class PluginStorageAdapterTests: XCTestCase {
    func testStorageAdapterRoutesReadWriteRemoveClearAndList() async throws {
        let service = FakePluginStorageService()
        service.readResult = #"{"enabled":true}"#
        service.listResult = PluginStorageListPage(
            items: [
                PluginStorageListItem(
                    key: "history:1",
                    valueJson: #"{"title":"One"}"#,
                    oversized: false
                ),
            ],
            nextCursor: "cursor"
        )
        let adapter = PluginStorageAdapter(service: service)
        let context = PluginCapabilityContext(pluginID: "plugin-a", sessionID: "session-a")

        let read = try await adapter.perform(
            context: context,
            request: request(
                capability: "storage.read",
                operation: "read",
                json: ["key": "prefs"]
            )
        )
        XCTAssertEqual((read as? [String: Bool])?["enabled"], true)

        _ = try await adapter.perform(
            context: context,
            request: request(
                capability: "storage.write",
                operation: "write",
                json: ["key": "prefs", "value": ["enabled": false]]
            )
        )
        _ = try await adapter.perform(
            context: context,
            request: request(
                capability: "storage.write",
                operation: "write",
                json: ["key": "prefs", "remove": true]
            )
        )
        _ = try await adapter.perform(
            context: context,
            request: request(
                capability: "storage.write",
                operation: "write",
                json: ["clear": true]
            )
        )
        let page = try await adapter.perform(
            context: context,
            request: request(
                capability: "storage.list",
                operation: "list",
                json: ["prefix": "history:", "limit": 25, "includeValues": true]
            )
        )

        XCTAssertEqual(((page as? [String: Any])?["items"] as? [[String: Any]])?.count, 1)
        XCTAssertEqual((page as? [String: Any])?["nextCursor"] as? String, "cursor")
        XCTAssertEqual(service.pluginIDs, Array(repeating: "plugin-a", count: 5))
        XCTAssertEqual(service.writtenJSON, #"{"enabled":false}"#)
        XCTAssertEqual(service.removedKeys, ["prefs"])
        XCTAssertEqual(service.clearCount, 1)
    }

    func testStorageAdapterRejectsInvalidStoredJSONUnsupportedOperationsAndLimits() async throws {
        let service = FakePluginStorageService()
        service.readResult = "not-json"
        let adapter = PluginStorageAdapter(service: service)
        let context = PluginCapabilityContext(pluginID: "plugin-a", sessionID: "session-a")

        await XCTAssertThrowsErrorAsync {
            _ = try await adapter.perform(
                context: context,
                request: self.request(
                    capability: "storage.read",
                    operation: "read",
                    json: ["key": "bad"]
                )
            )
        }
        await XCTAssertThrowsErrorAsync {
            _ = try await adapter.perform(
                context: context,
                request: self.request(
                    capability: "storage.list",
                    operation: "list",
                    json: ["prefix": "", "limit": 51]
                )
            )
        }
        await XCTAssertThrowsErrorAsync {
            _ = try await adapter.perform(
                context: context,
                request: self.request(
                    capability: "storage.read",
                    operation: "unknown",
                    json: ["key": "bad"]
                )
            )
        }
    }

    private func request(
        capability: String,
        operation: String,
        json: [String: Any]
    ) throws -> PluginHostRequestPayload {
        PluginHostRequestPayload(
            capability: capability,
            operation: operation,
            resource: nil,
            payload: Array(try JSONSerialization.data(withJSONObject: json, options: [.sortedKeys]))
        )
    }
}

private final class FakePluginStorageService: PluginStorageServing {
    var readResult: String?
    var listResult = PluginStorageListPage(items: [], nextCursor: nil)
    var pluginIDs: [String] = []
    var writtenJSON: String?
    var removedKeys: [String] = []
    var clearCount = 0

    func read(pluginID: String, key _: String) throws -> String? {
        pluginIDs.append(pluginID)
        return readResult
    }

    func write(pluginID: String, key _: String, valueJSON: String) throws {
        pluginIDs.append(pluginID)
        writtenJSON = valueJSON
    }

    func remove(pluginID: String, key: String) throws -> Bool {
        pluginIDs.append(pluginID)
        removedKeys.append(key)
        return true
    }

    func clear(pluginID: String) throws {
        pluginIDs.append(pluginID)
        clearCount += 1
    }

    func list(
        pluginID: String,
        prefix _: String,
        cursor _: String?,
        limit _: UInt32,
        includeValues _: Bool
    ) throws -> PluginStorageListPage {
        pluginIDs.append(pluginID)
        return listResult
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
