import AppKit

/// What a screen recording covers. macshot and Snapzy both let the user pick a
/// region or a whole display; Atlas recorded the main display's full screen and
/// nothing else.
enum ScreenRecordingScope: String, CaseIterable, Identifiable {
    case region
    case fullScreen
    case window

    var id: String { rawValue }

    var title: String {
        switch self {
        case .region: return loc("选择区域", "Selected Region")
        case .fullScreen: return loc("整个屏幕", "Full Screen")
        case .window: return loc("指定窗口", "A Window")
        }
    }
}

/// What happens once a recording is written.
enum ScreenRecordingPostAction: String, CaseIterable, Identifiable {
    case revealInFinder
    case openEditor
    case copyPath
    case none

    var id: String { rawValue }

    var title: String {
        switch self {
        case .revealInFinder: return loc("在访达中显示", "Reveal in Finder")
        case .openEditor: return loc("打开录制编辑器", "Open Recording Editor")
        case .copyPath: return loc("复制文件路径", "Copy File Path")
        case .none: return loc("不做任何事", "Do Nothing")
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
