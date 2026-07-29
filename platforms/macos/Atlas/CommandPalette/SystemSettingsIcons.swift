import AppKit
import Foundation

/// Resolves a System Settings pane to the bundle that owns it, so the launcher
/// and the shortcuts table can show the real pane icon instead of one gear for
/// every row.
///
/// macOS 13+ ships each pane as an ExtensionKit extension; a few panes are still
/// legacy `.prefPane` bundles. Both are scanned once and matched by bundle id.
enum SystemSettingsIcons {
    private static let searchRoots = [
        "/System/Library/ExtensionKit/Extensions",
        "/System/Library/PreferencePanes",
        "/Library/PreferencePanes",
        "/System/Applications",
    ]

    /// Panes whose `x-apple.systempreferences` target does not match a bundle
    /// identifier on disk. General and Screen Saver have no extension of their
    /// own — System Settings renders them — so they fall through to the app icon.
    private static let targetAliases: [String: String] = [
        "com.apple.Passwords-Settings.extension": "com.apple.Passwords",
    ]

    private static let bundleIndex: [String: URL] = {
        var index: [String: URL] = [:]
        let fileManager = FileManager.default
        for root in searchRoots {
            guard let names = try? fileManager.contentsOfDirectory(atPath: root) else { continue }
            for name in names {
                let url = URL(fileURLWithPath: root).appendingPathComponent(name)
                guard let bundle = Bundle(url: url), let identifier = bundle.bundleIdentifier else {
                    continue
                }
                if index[identifier] == nil {
                    index[identifier] = url
                }
            }
        }
        return index
    }()

    private static let systemSettingsApp: URL? = {
        for path in [
            "/System/Applications/System Settings.app",
            "/System/Applications/System Preferences.app",
        ] where FileManager.default.fileExists(atPath: path) {
            return URL(fileURLWithPath: path)
        }
        return nil
    }()

    /// The bundle whose icon represents this pane, or the System Settings app
    /// itself when the pane cannot be resolved.
    static func bundleURL(forTarget target: String) -> URL? {
        if target.isEmpty { return systemSettingsApp }
        if let url = bundleIndex[target] { return url }
        if let alias = targetAliases[target], let url = bundleIndex[alias] { return url }
        return systemSettingsApp
    }

    /// A palette icon for the pane. Falls back to a gear symbol only when even
    /// System Settings cannot be located.
    static func icon(forTarget target: String) -> PaletteIcon {
        guard let url = bundleURL(forTarget: target) else {
            return .sfSymbol("gearshape.2")
        }
        return .appIcon(url)
    }
}
