import Foundation
import Security

protocol ToolSecretStoring {
    func data(service: String, account: String) throws -> Data?
    func set(_ data: Data, service: String, account: String) throws
    func remove(service: String, account: String) throws
}

protocol ToolKeychainClient {
    func data(service: String, account: String) throws -> Data?
    func set(_ data: Data, service: String, account: String) throws
    func remove(service: String, account: String) throws
}

struct ToolSecretStore: ToolSecretStoring {
    private let client: ToolKeychainClient

    init(client: ToolKeychainClient = SecurityToolKeychainClient()) {
        self.client = client
    }

    func data(service: String, account: String) throws -> Data? {
        try validate(service: service, account: account)
        return try client.data(service: service, account: account)
    }

    func set(_ data: Data, service: String, account: String) throws {
        try validate(service: service, account: account)
        try client.set(data, service: service, account: account)
    }

    func remove(service: String, account: String) throws {
        try validate(service: service, account: account)
        try client.remove(service: service, account: account)
    }

    private func validate(service: String, account: String) throws {
        guard service.hasPrefix("ai.atlas."), service.count > "ai.atlas.".count else {
            throw ToolSecretStoreError.foreignService(service)
        }
        guard !account.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw ToolSecretStoreError.emptyAccount
        }
    }
}

struct SecurityToolKeychainClient: ToolKeychainClient {
    func data(service: String, account: String) throws -> Data? {
        var query = baseQuery(service: service, account: account)
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else {
            throw ToolSecretStoreError.keychain(status)
        }
        return data
    }

    func set(_ data: Data, service: String, account: String) throws {
        let query = baseQuery(service: service, account: account)
        let attributes = [kSecValueData: data] as CFDictionary
        let updateStatus = SecItemUpdate(query as CFDictionary, attributes)
        if updateStatus == errSecSuccess { return }
        guard updateStatus == errSecItemNotFound else {
            throw ToolSecretStoreError.keychain(updateStatus)
        }
        var add = query
        add[kSecValueData] = data
        let addStatus = SecItemAdd(add as CFDictionary, nil)
        guard addStatus == errSecSuccess else {
            throw ToolSecretStoreError.keychain(addStatus)
        }
    }

    func remove(service: String, account: String) throws {
        let status = SecItemDelete(baseQuery(service: service, account: account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw ToolSecretStoreError.keychain(status)
        }
    }

    private func baseQuery(service: String, account: String) -> [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: account,
        ]
    }
}

final class InMemoryToolKeychainClient: ToolKeychainClient {
    private var values: [String: Data] = [:]

    func data(service: String, account: String) throws -> Data? {
        values[key(service: service, account: account)]
    }

    func set(_ data: Data, service: String, account: String) throws {
        values[key(service: service, account: account)] = data
    }

    func remove(service: String, account: String) throws {
        values.removeValue(forKey: key(service: service, account: account))
    }

    private func key(service: String, account: String) -> String {
        "\(service)\u{0}\(account)"
    }
}

enum ToolSecretStoreError: LocalizedError, Equatable {
    case foreignService(String)
    case emptyAccount
    case keychain(OSStatus)

    var errorDescription: String? {
        switch self {
        case .foreignService(let service):
            "Keychain service is outside the Atlas scope: \(service)"
        case .emptyAccount:
            "Keychain account must not be empty"
        case .keychain(let status):
            "Keychain operation failed with status \(status)"
        }
    }
}
