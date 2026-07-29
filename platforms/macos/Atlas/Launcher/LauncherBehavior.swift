import AppKit
import Foundation

/// Launcher behaviour the user controls from the 启动台 tab: where the panel
/// appears and when it pops back to root search.
enum LauncherBehavior {
    enum ScreenPlacement: String, CaseIterable, Identifiable {
        case mouse
        case main

        var id: String { rawValue }

        var title: String {
            switch self {
            case .mouse: return loc("鼠标所在屏幕", "Screen with mouse")
            case .main: return loc("主屏幕", "Main screen")
            }
        }
    }

    enum PopToRoot: String, CaseIterable, Identifiable {
        case immediately
        case after30
        case after90
        case never

        var id: String { rawValue }

        var title: String {
            switch self {
            case .immediately: return loc("立即", "Immediately")
            case .after30: return loc("30 秒后", "After 30 seconds")
            case .after90: return loc("90 秒后", "After 90 seconds")
            case .never: return loc("从不", "Never")
            }
        }

        /// Seconds the panel may stay closed before the next open resets it.
        var timeout: TimeInterval? {
            switch self {
            case .immediately: return 0
            case .after30: return 30
            case .after90: return 90
            case .never: return nil
            }
        }
    }

    static let placementKey = "launcher.screenPlacement"
    static let popToRootKey = "launcher.popToRoot"

    static var placement: ScreenPlacement {
        ScreenPlacement(rawValue: UserDefaults.standard.string(forKey: placementKey) ?? "")
            ?? .mouse
    }

    static var popToRoot: PopToRoot {
        PopToRoot(rawValue: UserDefaults.standard.string(forKey: popToRootKey) ?? "")
            ?? .after90
    }

    /// The screen the panel should open on.
    static func targetScreen() -> NSScreen? {
        switch placement {
        case .main:
            return NSScreen.main
        case .mouse:
            let mouse = NSEvent.mouseLocation
            return NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) }
                ?? NSScreen.main
        }
    }

    /// Whether reopening after `hiddenAt` should return to root search.
    static func shouldPopToRoot(since hiddenAt: Date?) -> Bool {
        guard let timeout = popToRoot.timeout else { return false }
        guard let hiddenAt else { return true }
        return Date().timeIntervalSince(hiddenAt) >= timeout
    }
}
