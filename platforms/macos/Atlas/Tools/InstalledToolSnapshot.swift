import Foundation

/// A thread-safe snapshot of which tools are installed.
///
/// Launcher providers run off the main actor, so they cannot read the
/// `@MainActor` `ToolInstallStore` directly. `ContentView` pushes the current
/// set here whenever install state changes, and the adapters read it while
/// collecting search results.
final class InstalledToolSnapshot: @unchecked Sendable {
    static let shared = InstalledToolSnapshot()

    private let lock = NSLock()
    private var names: Set<String> = []
    /// Until the first update the launcher must not hide anything, otherwise a
    /// race at launch would silently empty the palette.
    private var hasLoaded = false

    func update(_ installed: Set<String>) {
        lock.lock()
        names = installed
        hasLoaded = true
        lock.unlock()
    }

    func isInstalled(_ featureName: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard hasLoaded else { return true }
        return names.contains(featureName)
    }
}
