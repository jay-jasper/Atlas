import Foundation

/// Which built-in tools the user has installed. Only installed names are
/// persisted, so a fresh install starts empty and the store is the only place
/// an uninstalled tool appears.
///
/// Install state is deliberately separate from enable state: installing must
/// never trigger a permission prompt, and a tool the user keeps but has turned
/// off should stay visible on the dashboard.
@MainActor
final class ToolInstallStore: ObservableObject {
    private static let storageKey = "tools.installed"
    private static let migrationKey = "tools.installMigrated.v1"

    @Published private(set) var installed: Set<String> {
        didSet { save() }
    }

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        let stored = defaults.stringArray(forKey: Self.storageKey) ?? []
        installed = Set(stored.filter { AtlasModule(rawValue: $0) != nil })
        publishSnapshot()
    }

    func isInstalled(_ featureName: String) -> Bool {
        installed.contains(featureName)
    }

    func install(_ featureName: String) {
        guard AtlasModule(rawValue: featureName) != nil else { return }
        guard !installed.contains(featureName) else { return }
        installed.insert(featureName)
    }

    func uninstall(_ featureName: String) {
        guard installed.contains(featureName) else { return }
        installed.remove(featureName)
    }

    /// One-time upgrade path: anything the user was already using counts as
    /// installed. The flag is written on the first run either way, so a fresh
    /// install stays empty rather than migrating an empty set forever.
    func migrateIfNeeded(
        enabledFeatures: Set<String>,
        dashboardTools: [String],
        enabledWidgetFeatures: Set<String>
    ) {
        guard !defaults.bool(forKey: Self.migrationKey) else { return }
        defaults.set(true, forKey: Self.migrationKey)
        installed = enabledFeatures
            .union(dashboardTools)
            .union(enabledWidgetFeatures)
            .filter { AtlasModule(rawValue: $0) != nil }
    }

    private func save() {
        defaults.set(installed.sorted(), forKey: Self.storageKey)
        publishSnapshot()
    }

    /// Launcher providers run off the main actor and cannot read this store, so
    /// every change is mirrored into a lock-guarded snapshot. Stores backed by a
    /// test suite stay out of the shared snapshot.
    private func publishSnapshot() {
        guard defaults == .standard else { return }
        InstalledToolSnapshot.shared.update(installed)
    }
}
