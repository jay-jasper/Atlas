import Foundation

/// 命令启用状态:默认全部启用,只持久化被禁用的命令 key。
/// 禁用的命令不参与启动台搜索、别名解析与每命令热键注册。
@MainActor
final class CommandEnabledStore: ObservableObject {
    private static let storageKey = "launcher.disabledCommands"

    @Published private(set) var disabled: Set<String> {
        didSet { save() }
    }

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        disabled = Set(defaults.stringArray(forKey: Self.storageKey) ?? [])
    }

    func isEnabled(_ key: String) -> Bool {
        !disabled.contains(key)
    }

    func setEnabled(_ enabled: Bool, for key: String) {
        setEnabled(enabled, for: [key])
    }

    func setEnabled(_ enabled: Bool, for keys: [String]) {
        guard !keys.isEmpty else { return }
        if enabled {
            disabled.subtract(keys)
        } else {
            disabled.formUnion(keys)
        }
    }

    private func save() {
        defaults.set(Array(disabled).sorted(), forKey: Self.storageKey)
    }
}
