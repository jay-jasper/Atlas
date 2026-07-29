import Foundation

/// Which optional sources feed root search. Toggled in the 启动台 tab and read
/// from launcher providers, which run off the main actor.
enum RootSearchSources {
    private static let filesKey = "launcher.rootSearch.includeFiles"
    private static let menuBarKey = "launcher.rootSearch.includeMenuBarItems"
    private static let quicklinksKey = "launcher.rootSearch.includeQuicklinks"

    /// Defaults to on: the keys are absent until the user touches a switch.
    private static func flag(_ key: String) -> Bool {
        UserDefaults.standard.object(forKey: key) as? Bool ?? true
    }

    static var includeFiles: Bool { flag(filesKey) }
    static var includeMenuBarItems: Bool { flag(menuBarKey) }
    static var includeQuicklinks: Bool { flag(quicklinksKey) }
}
