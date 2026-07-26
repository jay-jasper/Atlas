import Foundation

protocol PluginStorageServing {
    func read(pluginID: String, key: String) throws -> String?
    func write(pluginID: String, key: String, valueJSON: String) throws
    func remove(pluginID: String, key: String) throws -> Bool
    func clear(pluginID: String) throws
    func list(
        pluginID: String,
        prefix: String,
        cursor: String?,
        limit: UInt32,
        includeValues: Bool
    ) throws -> PluginStorageListPage
}

struct LivePluginStorageService: PluginStorageServing {
    func read(pluginID: String, key: String) throws -> String? {
        try Atlas.pluginStorageRead(pluginId: pluginID, key: key)
    }

    func write(pluginID: String, key: String, valueJSON: String) throws {
        try Atlas.pluginStorageWrite(pluginId: pluginID, key: key, valueJson: valueJSON)
    }

    func remove(pluginID: String, key: String) throws -> Bool {
        try Atlas.pluginStorageRemove(pluginId: pluginID, key: key)
    }

    func clear(pluginID: String) throws {
        try Atlas.pluginStorageClear(pluginId: pluginID)
    }

    func list(
        pluginID: String,
        prefix: String,
        cursor: String?,
        limit: UInt32,
        includeValues: Bool
    ) throws -> PluginStorageListPage {
        try Atlas.pluginStorageList(
            pluginId: pluginID,
            prefix: prefix,
            cursor: cursor,
            limit: limit,
            includeValues: includeValues
        )
    }
}

@MainActor
final class PluginStorageAdapter: PlatformCapabilityAdapter {
    let capabilities: Set<String> = ["storage.read", "storage.write", "storage.list"]
    private let service: any PluginStorageServing

    init(service: any PluginStorageServing = LivePluginStorageService()) {
        self.service = service
    }

    func perform(
        context: PluginCapabilityContext,
        request: PluginHostRequestPayload
    ) async throws -> Any {
        let payload = try object(from: request.payload)
        switch (request.capability, request.operation) {
        case ("storage.read", "read"):
            guard let key = payload["key"] as? String else {
                throw PluginPlatformAdapterError.invalidPayload
            }
            guard let value = try service.read(pluginID: context.pluginID, key: key) else {
                return NSNull()
            }
            return try jsonValue(from: value)

        case ("storage.write", "write"):
            if payload["clear"] as? Bool == true {
                try service.clear(pluginID: context.pluginID)
                return NSNull()
            }
            guard let key = payload["key"] as? String else {
                throw PluginPlatformAdapterError.invalidPayload
            }
            if payload["remove"] as? Bool == true {
                _ = try service.remove(pluginID: context.pluginID, key: key)
                return NSNull()
            }
            guard let value = payload["value"],
                  JSONSerialization.isValidJSONObject(["value": value])
            else {
                throw PluginPlatformAdapterError.invalidPayload
            }
            let wrapper = try JSONSerialization.data(
                withJSONObject: ["value": value],
                options: [.sortedKeys]
            )
            let decoded = try JSONSerialization.jsonObject(with: wrapper) as? [String: Any]
            guard let normalized = decoded?["value"] else {
                throw PluginPlatformAdapterError.invalidPayload
            }
            let data = try JSONSerialization.data(
                withJSONObject: normalized,
                options: [.fragmentsAllowed, .sortedKeys]
            )
            try service.write(
                pluginID: context.pluginID,
                key: key,
                valueJSON: String(decoding: data, as: UTF8.self)
            )
            return NSNull()

        case ("storage.list", "list"):
            guard let prefix = payload["prefix"] as? String,
                  prefix.lengthOfBytes(using: .utf8) <= 1_024,
                  let limit = payload["limit"] as? Int,
                  (1 ... 50).contains(limit)
            else {
                throw PluginPlatformAdapterError.invalidPayload
            }
            let cursor: String?
            if payload["cursor"] == nil || payload["cursor"] is NSNull {
                cursor = nil
            } else if let value = payload["cursor"] as? String {
                cursor = value
            } else {
                throw PluginPlatformAdapterError.invalidPayload
            }
            let page = try service.list(
                pluginID: context.pluginID,
                prefix: prefix,
                cursor: cursor,
                limit: UInt32(limit),
                includeValues: payload["includeValues"] as? Bool ?? false
            )
            let items = try page.items.map { item -> [String: Any] in
                var result: [String: Any] = [
                    "key": item.key,
                    "oversized": item.oversized,
                ]
                if let valueJSON = item.valueJson {
                    result["value"] = try jsonValue(from: valueJSON)
                }
                return result
            }
            var result: [String: Any] = ["items": items]
            if let nextCursor = page.nextCursor {
                result["nextCursor"] = nextCursor
            }
            return result

        default:
            throw PluginPlatformAdapterError.unsupportedOperation
        }
    }

    private func object(from bytes: [UInt8]) throws -> [String: Any] {
        guard let object = try JSONSerialization.jsonObject(with: Data(bytes)) as? [String: Any] else {
            throw PluginPlatformAdapterError.invalidPayload
        }
        return object
    }

    private func jsonValue(from value: String) throws -> Any {
        do {
            return try JSONSerialization.jsonObject(
                with: Data(value.utf8),
                options: [.fragmentsAllowed]
            )
        } catch {
            throw PluginPlatformAdapterError.invalidPayload
        }
    }
}
