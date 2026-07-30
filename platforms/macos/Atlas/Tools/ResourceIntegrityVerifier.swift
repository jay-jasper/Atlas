import CryptoKit
import Foundation

enum ResourceIntegrityVerifier {
    static let chunkSize = 1_048_576

    static func verify(
        fileURL: URL,
        expectedSize: UInt64,
        expectedSHA256: String
    ) throws {
        let values = try fileURL.resourceValues(forKeys: [.fileSizeKey])
        guard UInt64(values.fileSize ?? -1) == expectedSize else {
            throw ResourcePackError.sizeMismatch
        }
        guard try sha256(fileURL: fileURL) == expectedSHA256 else {
            throw ResourcePackError.sha256Mismatch
        }
    }

    static func sha256(fileURL: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: fileURL)
        defer { try? handle.close() }
        var hasher = SHA256()
        while true {
            try Task.checkCancellation()
            guard let data = try handle.read(upToCount: chunkSize), !data.isEmpty else { break }
            hasher.update(data: data)
        }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }
}

enum ResourcePackError: LocalizedError, Equatable {
    case unknownResource(String)
    case unsafePath
    case sizeMismatch
    case sha256Mismatch
    case downloadFailed

    var stableCode: String {
        switch self {
        case .unknownResource: "resource.unknown"
        case .unsafePath: "resource.unsafe_path"
        case .sizeMismatch: "resource.size_mismatch"
        case .sha256Mismatch: "resource.sha256_mismatch"
        case .downloadFailed: "resource.download_failed"
        }
    }

    var errorDescription: String? {
        switch self {
        case .unknownResource(let id): "Unknown resource: \(id)"
        case .unsafePath: "Resource path is outside the resource root"
        case .sizeMismatch: "Downloaded resource size does not match its manifest"
        case .sha256Mismatch: "Downloaded resource checksum does not match its manifest"
        case .downloadFailed: "Resource download failed"
        }
    }
}
