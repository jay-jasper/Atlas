import AppKit
import Foundation
import UniformTypeIdentifiers

@MainActor
protocol PluginSavePanelPresenting: AnyObject {
    func chooseDestination(suggestedName: String) async -> URL?
}

@MainActor
final class LivePluginSavePanel: PluginSavePanelPresenting {
    func chooseDestination(suggestedName: String) async -> URL? {
        let panel = NSSavePanel()
        panel.title = "保存报告"
        panel.nameFieldStringValue = suggestedName
        panel.allowedContentTypes = [UTType(filenameExtension: "md") ?? .plainText]
        panel.canCreateDirectories = true
        return panel.runModal() == .OK ? panel.url : nil
    }
}

enum PluginFileSaveError: LocalizedError {
    case invalidPayload
    case unsupportedOperation
    case transactionNotFound
    case ownerMismatch
    case invalidIndex
    case chunkTooLarge
    case totalExceeded
    case totalMismatch
    case ioFailure

    var errorDescription: String? {
        switch self {
        case .invalidPayload: "invalid-argument"
        case .unsupportedOperation: "unsupported-operation"
        case .transactionNotFound: "save-transaction-not-found"
        case .ownerMismatch: "save-owner-mismatch"
        case .invalidIndex: "save-invalid-index"
        case .chunkTooLarge: "save-chunk-too-large"
        case .totalExceeded: "save-total-exceeded"
        case .totalMismatch: "save-total-mismatch"
        case .ioFailure: "save-io-error"
        }
    }
}

@MainActor
final class PluginFileSaveAdapter: PlatformCapabilityAdapter {
    private struct Payload: Decodable {
        let action: String
        let suggestedName: String?
        let contentType: String?
        let totalBytes: Int?
        let id: String?
        let index: Int?
        let chunk: String?
    }

    private struct Transaction {
        let owner: PluginCapabilityContext
        let destination: URL
        let temporary: URL
        let expectedBytes: Int
        let handle: FileHandle
        var observedBytes = 0
        var nextIndex = 0
        var lastActivity: TimeInterval
    }

    let capabilities: Set<String> = ["files.save"]

    private let panel: any PluginSavePanelPresenting
    private let timeout: TimeInterval
    private let clock: any PluginClock
    private let fileManager: FileManager
    private let makeUUID: () -> UUID
    private var transactions: [String: Transaction] = [:]
    private var temporaryPaths: [String: String] = [:]

    init(
        panel: (any PluginSavePanelPresenting)? = nil,
        timeout: TimeInterval = 60,
        clock: any PluginClock = SystemPluginClock(),
        fileManager: FileManager = .default,
        makeUUID: @escaping () -> UUID = UUID.init
    ) {
        self.panel = panel ?? LivePluginSavePanel()
        self.timeout = timeout
        self.clock = clock
        self.fileManager = fileManager
        self.makeUUID = makeUUID
    }

    func perform(
        context: PluginCapabilityContext,
        request: PluginHostRequestPayload
    ) async throws -> Any {
        guard request.capability == "files.save", request.operation == "save" else {
            throw PluginFileSaveError.unsupportedOperation
        }
        reapExpired()
        let payload: Payload
        do {
            payload = try JSONDecoder().decode(Payload.self, from: Data(request.payload))
        } catch {
            throw PluginFileSaveError.invalidPayload
        }
        switch payload.action {
        case "begin":
            return try await begin(context: context, payload: payload)
        case "append":
            return try append(context: context, payload: payload)
        case "finish":
            return try finish(context: context, payload: payload)
        case "cancel":
            return try cancel(context: context, payload: payload)
        default:
            throw PluginFileSaveError.unsupportedOperation
        }
    }

    func cancelSession(pluginID: String, sessionID: String) {
        let owner = PluginCapabilityContext(pluginID: pluginID, sessionID: sessionID)
        for id in transactions.compactMap({ $0.value.owner == owner ? $0.key : nil }) {
            cleanup(id: id)
        }
    }

    func temporaryPathForTest(_ id: String) -> String {
        temporaryPaths[id] ?? ""
    }

    private func begin(
        context: PluginCapabilityContext,
        payload: Payload
    ) async throws -> Any {
        guard let suggestedName = payload.suggestedName,
              validMarkdownName(suggestedName),
              payload.contentType == "text/markdown",
              let totalBytes = payload.totalBytes,
              (0...16 * 1_024 * 1_024).contains(totalBytes)
        else {
            throw PluginFileSaveError.invalidPayload
        }
        guard let selected = await panel.chooseDestination(suggestedName: suggestedName) else {
            return NSNull()
        }
        let destination = selected.standardizedFileURL
        guard destination.isFileURL,
              destination.pathExtension.lowercased() == "md"
        else {
            throw PluginFileSaveError.invalidPayload
        }
        let id = makeUUID().uuidString.lowercased()
        let temporary = destination.deletingLastPathComponent().appendingPathComponent(
            ".\(destination.lastPathComponent).atlas-\(id).tmp"
        )
        guard fileManager.createFile(
            atPath: temporary.path,
            contents: nil,
            attributes: [.posixPermissions: 0o600]
        ) else {
            throw PluginFileSaveError.ioFailure
        }
        let handle: FileHandle
        do {
            handle = try FileHandle(forWritingTo: temporary)
        } catch {
            try? fileManager.removeItem(at: temporary)
            throw PluginFileSaveError.ioFailure
        }
        temporaryPaths[id] = temporary.path
        transactions[id] = Transaction(
            owner: context,
            destination: destination,
            temporary: temporary,
            expectedBytes: totalBytes,
            handle: handle,
            lastActivity: clock.now
        )
        return ["id": id]
    }

    private func append(
        context: PluginCapabilityContext,
        payload: Payload
    ) throws -> Any {
        guard let id = payload.id, !id.isEmpty,
              let index = payload.index, index >= 0,
              let chunk = payload.chunk
        else {
            throw PluginFileSaveError.invalidPayload
        }
        var transaction = try ownedTransaction(id: id, context: context)
        guard index == transaction.nextIndex else {
            throw PluginFileSaveError.invalidIndex
        }
        let data = Data(chunk.utf8)
        guard data.count <= 64 * 1_024 else {
            throw PluginFileSaveError.chunkTooLarge
        }
        guard transaction.observedBytes + data.count <= transaction.expectedBytes else {
            throw PluginFileSaveError.totalExceeded
        }
        do {
            try transaction.handle.write(contentsOf: data)
        } catch {
            cleanup(id: id)
            throw PluginFileSaveError.ioFailure
        }
        transaction.observedBytes += data.count
        transaction.nextIndex += 1
        transaction.lastActivity = clock.now
        transactions[id] = transaction
        return NSNull()
    }

    private func finish(
        context: PluginCapabilityContext,
        payload: Payload
    ) throws -> Any {
        guard let id = payload.id, !id.isEmpty else {
            throw PluginFileSaveError.invalidPayload
        }
        let transaction = try ownedTransaction(id: id, context: context)
        guard transaction.observedBytes == transaction.expectedBytes else {
            throw PluginFileSaveError.totalMismatch
        }
        do {
            try transaction.handle.synchronize()
            try transaction.handle.close()
            if fileManager.fileExists(atPath: transaction.destination.path) {
                _ = try fileManager.replaceItemAt(
                    transaction.destination,
                    withItemAt: transaction.temporary
                )
            } else {
                try fileManager.moveItem(
                    at: transaction.temporary,
                    to: transaction.destination
                )
            }
        } catch {
            cleanup(id: id)
            throw PluginFileSaveError.ioFailure
        }
        transactions.removeValue(forKey: id)
        return ["fileName": transaction.destination.lastPathComponent]
    }

    private func cancel(
        context: PluginCapabilityContext,
        payload: Payload
    ) throws -> Any {
        guard let id = payload.id, !id.isEmpty else {
            throw PluginFileSaveError.invalidPayload
        }
        _ = try ownedTransaction(id: id, context: context)
        cleanup(id: id)
        return NSNull()
    }

    private func ownedTransaction(
        id: String,
        context: PluginCapabilityContext
    ) throws -> Transaction {
        guard let transaction = transactions[id] else {
            throw PluginFileSaveError.transactionNotFound
        }
        guard transaction.owner == context else {
            throw PluginFileSaveError.ownerMismatch
        }
        return transaction
    }

    private func reapExpired() {
        for id in transactions.compactMap({
            clock.now - $0.value.lastActivity >= timeout ? $0.key : nil
        }) {
            cleanup(id: id)
        }
    }

    private func cleanup(id: String) {
        guard let transaction = transactions.removeValue(forKey: id) else { return }
        try? transaction.handle.close()
        try? fileManager.removeItem(at: transaction.temporary)
    }

    private func validMarkdownName(_ name: String) -> Bool {
        let bytes = name.lengthOfBytes(using: .utf8)
        return !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && bytes <= 255
            && name == URL(fileURLWithPath: name).lastPathComponent
            && !name.contains("\\")
            && name.hasSuffix(".md")
    }
}
