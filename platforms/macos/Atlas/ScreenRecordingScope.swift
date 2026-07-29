import AppKit

/// What a screen recording covers. macshot and Snapzy both let the user pick a
/// region or a whole display; Atlas recorded the main display's full screen and
/// nothing else.
enum ScreenRecordingScope: String, CaseIterable, Identifiable {
    case region
    case fullScreen

    var id: String { rawValue }

    var title: String {
        switch self {
        case .region: return loc("选择区域", "Selected Region")
        case .fullScreen: return loc("整个屏幕", "Full Screen")
        }
    }
}

enum ScreenRecordingDisplays {
    /// Display names for the picker, index-aligned with `NSScreen.screens`.
    static func displayTitles() -> [String] {
        NSScreen.screens.enumerated().map { index, screen in
            let size = screen.frame.size
            return "\(index + 1) · \(Int(size.width))×\(Int(size.height))"
        }
    }

    /// The display a recording should use. `index` of -1 (or out of range)
    /// resolves to the screen holding the mouse, falling back to the main one.
    static func resolveScreen(index: Int, screens: [NSScreen] = NSScreen.screens) -> NSScreen? {
        if index >= 0, index < screens.count {
            return screens[index]
        }
        let mouse = NSEvent.mouseLocation
        return screens.first { NSMouseInRect(mouse, $0.frame, false) }
            ?? NSScreen.main
            ?? screens.first
    }
}
