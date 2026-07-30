import Combine
import Foundation

enum ResourcePackState: Equatable {
    case notInstalled
    case downloading
    case installed(URL)
    case failed(code: String)
}

protocol ResourceDownloading: Sendable {
    func download(from url: URL) async throws -> URL
}

struct URLSessionResourceDownloader: ResourceDownloading {
    func download(from url: URL) async throws -> URL {
        let (temporaryURL, response) = try await URLSession.shared.download(from: url)
        guard let http = response as? HTTPURLResponse, 200 ..< 300 ~= http.statusCode else {
            throw ResourcePackError.downloadFailed
        }
        return temporaryURL
    }
}

@MainActor
final class ResourcePackManager: ObservableObject {
    @Published private(set) var states: [String: ResourcePackState] = [:]

    let root: URL
    private let downloader: ResourceDownloading
    private let descriptors: [String: ResourcePackDescriptor]
    private var tasks: [String: Task<URL, Error>] = [:]

    init(
        root: URL,
        descriptors: [ResourcePackDescriptor] = GeneratedResourceCatalog.all,
        downloader: ResourceDownloading = URLSessionResourceDownloader()
    ) {
        self.root = root.standardizedFileURL
        self.downloader = downloader
        self.descriptors = Dictionary(uniqueKeysWithValues: descriptors.map { ($0.id, $0) })
    }

    func descriptor(for id: String) -> ResourcePackDescriptor? {
        descriptors[id]
    }

    func state(for id: String) -> ResourcePackState {
        states[id] ?? .notInstalled
    }

    func isInstalled(_ id: String) -> Bool {
        if case .installed = state(for: id) { return true }
        guard let descriptor = descriptors[id] else { return false }
        return FileManager.default.fileExists(atPath: installedURL(for: descriptor).path)
    }

    func installedURL(for descriptor: ResourcePackDescriptor) -> URL {
        root
            .appendingPathComponent(descriptor.id, isDirectory: true)
            .appendingPathComponent(descriptor.version, isDirectory: true)
            .appendingPathComponent(descriptor.fileName, isDirectory: false)
    }

    func installedURL(for resourceID: String) throws -> URL {
        guard let descriptor = descriptors[resourceID] else {
            throw ResourcePackError.unknownResource(resourceID)
        }
        let url = installedURL(for: descriptor)
        guard FileManager.default.fileExists(atPath: url.path) else {
            throw ResourcePackError.unknownResource(resourceID)
        }
        return url
    }

    func download(_ descriptor: ResourcePackDescriptor) async {
        guard tasks[descriptor.id] == nil else { return }
        states[descriptor.id] = .downloading
        let root = root
        let downloader = downloader
        let task = Task.detached(priority: .utility) {
            try await Self.install(
                descriptor: descriptor,
                root: root,
                downloader: downloader
            )
        }
        tasks[descriptor.id] = task
        defer { tasks[descriptor.id] = nil }

        do {
            states[descriptor.id] = .installed(try await task.value)
        } catch is CancellationError {
            states[descriptor.id] = .notInstalled
        } catch let error as ResourcePackError {
            states[descriptor.id] = .failed(code: error.stableCode)
        } catch {
            states[descriptor.id] = .failed(code: ResourcePackError.downloadFailed.stableCode)
        }
    }

    func download(resourceID: String) async {
        guard let descriptor = descriptors[resourceID] else {
            states[resourceID] = .failed(code: ResourcePackError.unknownResource(resourceID).stableCode)
            return
        }
        await download(descriptor)
    }

    func cancel(_ resourceID: String) {
        tasks[resourceID]?.cancel()
    }

    func delete(_ resourceID: String) async throws {
        cancel(resourceID)
        guard let descriptor = descriptors[resourceID] else {
            throw ResourcePackError.unknownResource(resourceID)
        }
        let target = root.appendingPathComponent(descriptor.id, isDirectory: true)
        let root = root
        try await Task.detached(priority: .utility) {
            try Self.validateContained(target, in: root)
            if FileManager.default.fileExists(atPath: target.path) {
                try FileManager.default.removeItem(at: target)
            }
        }.value
        states[resourceID] = .notInstalled
    }

    private nonisolated static func install(
        descriptor: ResourcePackDescriptor,
        root: URL,
        downloader: ResourceDownloading
    ) async throws -> URL {
        try Task.checkCancellation()
        let downloaded = try await downloader.download(from: descriptor.url)
        try Task.checkCancellation()

        let stagingRoot = root.appendingPathComponent(".staging", isDirectory: true)
        try FileManager.default.createDirectory(
            at: stagingRoot,
            withIntermediateDirectories: true
        )
        let staged = stagingRoot.appendingPathComponent(UUID().uuidString)
        do {
            try FileManager.default.moveItem(at: downloaded, to: staged)
        } catch {
            try FileManager.default.copyItem(at: downloaded, to: staged)
        }
        defer { try? FileManager.default.removeItem(at: staged) }

        try ResourceIntegrityVerifier.verify(
            fileURL: staged,
            expectedSize: descriptor.sizeBytes,
            expectedSHA256: descriptor.sha256
        )
        try Task.checkCancellation()

        let destination = root
            .appendingPathComponent(descriptor.id, isDirectory: true)
            .appendingPathComponent(descriptor.version, isDirectory: true)
            .appendingPathComponent(descriptor.fileName, isDirectory: false)
        try validateContained(destination, in: root)
        try FileManager.default.createDirectory(
            at: destination.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        if FileManager.default.fileExists(atPath: destination.path) {
            _ = try FileManager.default.replaceItemAt(destination, withItemAt: staged)
        } else {
            try FileManager.default.moveItem(at: staged, to: destination)
        }
        return destination
    }

    private nonisolated static func validateContained(_ target: URL, in root: URL) throws {
        let canonicalRoot = root.standardizedFileURL.resolvingSymlinksInPath().path
        let canonicalTarget = target.standardizedFileURL.resolvingSymlinksInPath().path
        guard canonicalTarget.hasPrefix(canonicalRoot + "/") else {
            throw ResourcePackError.unsafePath
        }
    }
}
