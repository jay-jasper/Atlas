import Foundation

struct ToolSettingsEnvelope<Value: Codable>: Codable {
    let schemaVersion: Int
    let value: Value
}

struct ToolSettingsStore {
    let root: URL

    func load<Value: Codable>(
        _ type: Value.Type,
        toolID: String,
        schemaVersion: Int,
        defaultValue: Value
    ) throws -> Value {
        let url = try settingsURL(toolID: toolID)
        guard FileManager.default.fileExists(atPath: url.path) else {
            try save(defaultValue, toolID: toolID, schemaVersion: schemaVersion)
            return defaultValue
        }

        do {
            let envelope = try JSONDecoder().decode(
                ToolSettingsEnvelope<Value>.self,
                from: Data(contentsOf: url)
            )
            guard envelope.schemaVersion == schemaVersion else {
                throw ToolSettingsStoreError.schemaMismatch(
                    expected: schemaVersion,
                    actual: envelope.schemaVersion
                )
            }
            return envelope.value
        } catch {
            try backupCorruptFile(at: url, toolID: toolID)
            try save(defaultValue, toolID: toolID, schemaVersion: schemaVersion)
            return defaultValue
        }
    }

    func save<Value: Codable>(
        _ value: Value,
        toolID: String,
        schemaVersion: Int
    ) throws {
        guard schemaVersion > 0 else { throw ToolSettingsStoreError.invalidSchemaVersion }
        let url = try settingsURL(toolID: toolID)
        try FileManager.default.createDirectory(
            at: root,
            withIntermediateDirectories: true
        )
        let envelope = ToolSettingsEnvelope(schemaVersion: schemaVersion, value: value)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try encoder.encode(envelope).write(to: url, options: .atomic)
    }

    func reset(toolID: String) throws {
        let url = try settingsURL(toolID: toolID)
        guard FileManager.default.fileExists(atPath: url.path) else { return }
        try FileManager.default.removeItem(at: url)
    }

    private func settingsURL(toolID: String) throws -> URL {
        guard toolID.range(
            of: #"^[a-z0-9]+(?:-[a-z0-9]+)*$"#,
            options: .regularExpression
        ) != nil else {
            throw ToolSettingsStoreError.invalidToolID(toolID)
        }
        return root.appendingPathComponent("\(toolID).json", isDirectory: false)
    }

    private func backupCorruptFile(at url: URL, toolID: String) throws {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let timestamp = formatter.string(from: Date())
            .replacingOccurrences(of: ":", with: "-")
        let backup = root.appendingPathComponent(
            "\(toolID).corrupt-\(timestamp)-\(UUID().uuidString).json"
        )
        try FileManager.default.moveItem(at: url, to: backup)
    }
}

enum ToolSettingsStoreError: LocalizedError, Equatable {
    case invalidToolID(String)
    case invalidSchemaVersion
    case schemaMismatch(expected: Int, actual: Int)

    var errorDescription: String? {
        switch self {
        case .invalidToolID(let toolID):
            "Invalid tool ID: \(toolID)"
        case .invalidSchemaVersion:
            "Schema version must be positive"
        case .schemaMismatch(let expected, let actual):
            "Settings schema mismatch: expected \(expected), found \(actual)"
        }
    }
}
