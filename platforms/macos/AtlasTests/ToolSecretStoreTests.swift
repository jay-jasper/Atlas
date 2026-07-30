import XCTest
@testable import Atlas

final class ToolSecretStoreTests: XCTestCase {
    func testSecretRoundTripAndRemoval() throws {
        let store = ToolSecretStore(client: InMemoryToolKeychainClient())
        let data = Data("secret".utf8)

        try store.set(data, service: "ai.atlas.transcription", account: "token")
        XCTAssertEqual(
            try store.data(service: "ai.atlas.transcription", account: "token"),
            data
        )
        try store.remove(service: "ai.atlas.transcription", account: "token")
        XCTAssertNil(try store.data(service: "ai.atlas.transcription", account: "token"))
    }

    func testSecretStoreRejectsForeignServiceBeforeCallingClient() {
        let client = RecordingKeychainClient()
        let store = ToolSecretStore(client: client)

        XCTAssertThrowsError(
            try store.set(Data("x".utf8), service: "com.other", account: "token")
        )
        XCTAssertEqual(client.callCount, 0)
    }
}

private final class RecordingKeychainClient: ToolKeychainClient {
    var callCount = 0

    func data(service: String, account: String) throws -> Data? {
        callCount += 1
        return nil
    }

    func set(_ data: Data, service: String, account: String) throws {
        callCount += 1
    }

    func remove(service: String, account: String) throws {
        callCount += 1
    }
}
