import Foundation

/// Enabled widgets and their order on the 组件面板.
@MainActor
final class WidgetStore: ObservableObject {
    private static let storageKey = "menuPanel.widgets"
    /// Empty by default: the board fills up from the tools the user installs.
    static let defaultWidgets: [MenuWidget] = []

    @Published private(set) var enabled: [MenuWidget] {
        didSet { save() }
    }

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        if let data = defaults.data(forKey: Self.storageKey),
           let decoded = try? JSONDecoder().decode([MenuWidget].self, from: data) {
            enabled = decoded
        } else {
            enabled = Self.defaultWidgets
        }
    }

    /// The feature backing each widget, so uninstalling a tool also drops the
    /// widgets that render its data.
    nonisolated static func featureName(for kind: WidgetKind) -> String {
        switch kind {
        case .gauges: return AtlasModule.monitoring.featureName
        case .network: return AtlasModule.networkMonitor.featureName
        case .processTop: return AtlasModule.monitoring.featureName
        case .calendar: return AtlasModule.calendar.featureName
        case .deviceBattery: return AtlasModule.bluetoothBattery.featureName
        }
    }

    func enabledFeatureNames() -> Set<String> {
        Set(enabled.map(\.featureName))
    }

    func removeWidgets(forFeature featureName: String) {
        enabled.removeAll { $0.featureName == featureName }
    }

    func isEnabled(_ widget: MenuWidget) -> Bool {
        enabled.contains(widget)
    }

    func isEnabled(_ kind: WidgetKind) -> Bool {
        enabled.contains(.builtin(kind))
    }

    func add(_ widget: MenuWidget) {
        guard !enabled.contains(widget) else { return }
        enabled.append(widget)
    }

    func add(_ kind: WidgetKind) {
        add(.builtin(kind))
    }

    func remove(_ widget: MenuWidget) {
        enabled.removeAll { $0 == widget }
    }

    func remove(_ kind: WidgetKind) {
        remove(.builtin(kind))
    }

    func moveUp(_ widget: MenuWidget) {
        guard let index = enabled.firstIndex(of: widget), index > 0 else { return }
        enabled.swapAt(index, index - 1)
    }

    func moveDown(_ widget: MenuWidget) {
        guard let index = enabled.firstIndex(of: widget), index < enabled.count - 1 else { return }
        enabled.swapAt(index, index + 1)
    }

    private func save() {
        guard let data = try? JSONEncoder().encode(enabled) else { return }
        defaults.set(data, forKey: Self.storageKey)
    }
}
