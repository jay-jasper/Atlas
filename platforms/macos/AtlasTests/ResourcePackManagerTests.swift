import CryptoKit
import XCTest
@testable import Atlas

@MainActor
final class ResourcePackManagerTests: XCTestCase {
    private var root: URL!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
    }

    func testSuccessfulDownloadInstallsVerifiedFile() async {
        let data = Data("expected".utf8)
        let descriptor = makeDescriptor(id: "fixture", data: data)
        let manager = ResourcePackManager(
            root: root,
            descriptors: [descriptor],
            downloader: StubResourceDownloader(data: data)
        )

        await manager.download(descriptor)

        guard case .installed(let url) = manager.state(for: descriptor.id) else {
            return XCTFail("resource was not installed")
        }
        XCTAssertEqual(try? Data(contentsOf: url), data)
    }

    func testHashMismatchNeverInstallsTheStagedFile() async {
        let descriptor = makeDescriptor(id: "fixture", data: Data("expected".utf8))
        let manager = ResourcePackManager(
            root: root,
            descriptors: [descriptor],
            downloader: StubResourceDownloader(data: Data("wrong000".utf8))
        )

        await manager.download(descriptor)

        XCTAssertEqual(manager.state(for: descriptor.id), .failed(code: "resource.sha256_mismatch"))
        XCTAssertFalse(
            FileManager.default.fileExists(atPath: manager.installedURL(for: descriptor).path)
        )
    }

    func testCancellationDoesNotInstallPartialFile() async {
        let data = Data("expected".utf8)
        let descriptor = makeDescriptor(id: "fixture", data: data)
        let downloader = StubResourceDownloader(data: data, delayNanoseconds: 5_000_000_000)
        let manager = ResourcePackManager(
            root: root,
            descriptors: [descriptor],
            downloader: downloader
        )
        let operation = Task { await manager.download(descriptor) }
        await Task.yield()

        manager.cancel(descriptor.id)
        await operation.value

        XCTAssertEqual(manager.state(for: descriptor.id), .notInstalled)
        XCTAssertFalse(
            FileManager.default.fileExists(atPath: manager.installedURL(for: descriptor).path)
        )
    }

    func testDeleteRemovesOnlySelectedResource() async throws {
        let firstData = Data("first".utf8)
        let secondData = Data("second".utf8)
        let first = makeDescriptor(id: "first", data: firstData)
        let second = makeDescriptor(id: "second", data: secondData)
        let downloader = RoutingResourceDownloader(values: [
            first.url: firstData,
            second.url: secondData,
        ])
        let manager = ResourcePackManager(
            root: root,
            descriptors: [first, second],
            downloader: downloader
        )
        await manager.download(first)
        await manager.download(second)

        try await manager.delete(first.id)

        XCTAssertFalse(manager.isInstalled(first.id))
        XCTAssertTrue(manager.isInstalled(second.id))
    }

    private func makeDescriptor(id: String, data: Data) -> ResourcePackDescriptor {
        ResourcePackDescriptor(
            id: id,
            version: "1",
            url: URL(string: "https://example.com/\(id)")!,
            fileName: "\(id).bin",
            sizeBytes: UInt64(data.count),
            sha256: SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        )
    }
}

private struct StubResourceDownloader: ResourceDownloading {
    let data: Data
    var delayNanoseconds: UInt64 = 0

    func download(from url: URL) async throws -> URL {
        if delayNanoseconds > 0 {
            try await Task.sleep(nanoseconds: delayNanoseconds)
        }
        let output = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
        try data.write(to: output)
        return output
    }
}

private struct RoutingResourceDownloader: ResourceDownloading {
    let values: [URL: Data]

    func download(from url: URL) async throws -> URL {
        guard let data = values[url] else { throw ResourcePackError.downloadFailed }
        let output = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
        try data.write(to: output)
        return output
    }
}
