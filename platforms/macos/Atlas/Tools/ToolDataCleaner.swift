import Foundation

struct ToolCleanupReport {
    let failures: [String]
    var isClean: Bool { failures.isEmpty }

    static let clean = ToolCleanupReport(failures: [])
}

/// Deletes a tool's settings and data on uninstall.
///
/// Every path is resolved against `root` and refused if the result escapes it.
/// One wrong catalog entry could otherwise remove an unrelated directory in the
/// user's home, so the check lives here rather than in the catalog.
struct ToolDataCleaner {
    private let root: URL
    private let defaults: UserDefaults
    private let fileManager = FileManager.default

    init(root: URL, defaults: UserDefaults = .standard) {
        self.root = root.standardizedFileURL
        self.defaults = defaults
    }

    /// `~/Library/Application Support/Atlas`, the only tree tools may own.
    static func applicationSupportRoot() -> URL {
        let base = try? FileManager.default.url(
            for: .applicationSupportDirectory,
            in: .userDomainMask,
            appropriateFor: nil,
            create: true
        )
        return (base ?? URL(fileURLWithPath: NSTemporaryDirectory()))
            .appendingPathComponent("Atlas", isDirectory: true)
    }

    func estimatedSize(of locations: [ToolDataLocation]) -> Int64 {
        locations.reduce(into: Int64(0)) { total, location in
            switch location {
            case .directory(let path), .file(let path):
                guard let url = try? resolve(path) else { return }
                total += size(of: url)
            case .defaults, .defaultsPrefix, .keychain:
                break
            }
        }
    }

    /// Clears every location, collecting failures instead of stopping. Deleted
    /// data cannot be restored, so a rollback would only ever be partial — and
    /// a half-uninstalled tool is worse than an incomplete cleanup.
    func clear(_ locations: [ToolDataLocation]) -> ToolCleanupReport {
        var failures: [String] = []
        for location in locations {
            do {
                try clear(location)
            } catch {
                failures.append(error.localizedDescription)
            }
        }
        return ToolCleanupReport(failures: failures)
    }

    private func clear(_ location: ToolDataLocation) throws {
        switch location {
        case .defaults(let keys):
            keys.forEach { defaults.removeObject(forKey: $0) }
        case .defaultsPrefix(let prefix):
            guard !prefix.isEmpty else { throw CleanupError.emptyPrefix }
            for key in defaults.dictionaryRepresentation().keys where key.hasPrefix(prefix) {
                defaults.removeObject(forKey: key)
            }
        case .directory(let path), .file(let path):
            let url = try resolve(path)
            guard fileManager.fileExists(atPath: url.path) else { return }
            try fileManager.removeItem(at: url)
        case .keychain(let service):
            guard service.hasPrefix("ai.atlas.") else {
                throw CleanupError.foreignKeychainService(service)
            }
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
            ]
            let status = SecItemDelete(query as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else {
                throw CleanupError.keychain(status)
            }
        }
    }

    private func resolve(_ relativePath: String) throws -> URL {
        guard !relativePath.isEmpty, !relativePath.hasPrefix("/") else {
            throw CleanupError.escapedRoot(relativePath)
        }
        let candidate = root.appendingPathComponent(relativePath).standardizedFileURL
        guard candidate.path.hasPrefix(root.path + "/") else {
            throw CleanupError.escapedRoot(relativePath)
        }
        return candidate
    }

    private func size(of url: URL) -> Int64 {
        guard let values = try? url.resourceValues(forKeys: [.isDirectoryKey]) else { return 0 }
        if values.isDirectory == true {
            guard let enumerator = fileManager.enumerator(
                at: url,
                includingPropertiesForKeys: [.totalFileAllocatedSizeKey]
            ) else { return 0 }
            var total: Int64 = 0
            for case let fileURL as URL in enumerator {
                let size = (try? fileURL.resourceValues(forKeys: [.totalFileAllocatedSizeKey])
                    .totalFileAllocatedSize) ?? 0
                total += Int64(size)
            }
            return total
        }
        let size = (try? url.resourceValues(forKeys: [.totalFileAllocatedSizeKey])
            .totalFileAllocatedSize) ?? 0
        return Int64(size)
    }

    private enum CleanupError: LocalizedError {
        case escapedRoot(String)
        case foreignKeychainService(String)
        case keychain(OSStatus)
        case emptyPrefix

        var errorDescription: String? {
            switch self {
            case .escapedRoot(let path): return "路径越界:\(path)"
            case .foreignKeychainService(let service): return "非 Atlas 钥匙串项:\(service)"
            case .keychain(let status): return "钥匙串清理失败(\(status))"
            case .emptyPrefix: return "空的偏好设置前缀会清空全部设置"
            }
        }
    }
}
