// 系统自己的快捷键有哪些、现在是哪几个键。
import AppKit

/// 系统自己的快捷键。关掉的不列；用户改过的按改过的写。
struct SystemShortcut {
    let id: Int
    let name: String
    let code: Int
    let flags: CGEventFlags
    let keys: String
}
private let special = [36: "↩", 48: "⇥", 49: "␣", 51: "⌫", 53: "⎋", 122: "F1", 120: "F2", 99: "F3", 118: "F4", 96: "F5", 97: "F6", 98: "F7", 100: "F8", 101: "F9", 109: "F10", 103: "F11", 111: "F12", 123: "←", 124: "→", 125: "↓", 126: "↑"]
private let (shift, control, option, command) = (0x20000, 0x40000, 0x80000, 0x100000)
/// 编号、名字、没改过时的字、键码、修饰键、一开始开没开。编号是负的那几个系统不让改。
private func known(_ say: (String, String) -> String) -> [(Int, String, String, Int, Int, Bool)] {
    [
        (64, say("聚焦搜索", "Spotlight"), " ", 49, command, true),
        (65, say("在访达中搜索", "Search in Finder"), " ", 49, command | option, true),
        (-1, say("切换应用", "Switch apps"), "", 48, command, true),
        (27, say("同一个应用的下一个窗口", "Next window in the app"), "`", 50, command, true),
        (32, say("调度中心", "Mission Control"), "", 126, control, true),
        (33, say("当前应用的所有窗口", "All windows of the app"), "", 125, control, true),
        (36, say("显示桌面", "Show desktop"), "", 103, 0, true),
        (79, say("左边的桌面", "Desktop on the left"), "", 123, control, true),
        (81, say("右边的桌面", "Desktop on the right"), "", 124, control, true),
        (52, say("隐藏或显示程序坞", "Hide or show the Dock"), "d", 2, command | option, true),
        (28, say("截取整个屏幕", "Capture the screen"), "3", 20, command | shift, true),
        (29, say("截取整个屏幕并复制", "Copy the screen"), "3", 20, command | shift | control, true),
        (30, say("截取区域", "Capture an area"), "4", 21, command | shift, true),
        (31, say("截取区域并复制", "Copy an area"), "4", 21, command | shift | control, true),
        (184, say("截屏和录屏选项", "Screenshot and recording options"), "5", 23, command | shift, true),
        (60, say("上一个输入法", "Previous input source"), " ", 49, control, true),
        (61, say("下一个输入法", "Next input source"), " ", 49, control | option, true),
        (-2, say("强制退出应用", "Force quit apps"), "", 53, command | option, true),
        (-3, say("锁定屏幕", "Lock the screen"), "q", 12, command | control, true),
        (160, say("启动台", "Launchpad"), "", 0xFFFF, 0, false),
        (163, say("通知中心", "Notification Center"), "", 0xFFFF, 0, false),
        (175, say("勿扰模式", "Do Not Disturb"), "", 0xFFFF, 0, false),
        (162, say("辅助功能选项", "Accessibility shortcuts"), "", 96, command | option, true),
    ]
}
/// `saved` 是系统设置里记下的那份，只有动过的才在里面。
func systemKeys(_ saved: [String: Any], _ words: (String, String) -> String) -> [SystemShortcut] {
    known(words).compactMap { id, name, char, code, mods, on in
        let mine = saved["\(id)"] as? [String: Any]
        guard mine?["enabled"] as? Bool ?? on else { return nil }
        let given = (mine?["value"] as? [String: Any])?["parameters"] as? [Int]
        let (letter, key, flags) = given.flatMap { $0.count == 3 ? ($0[0], $0[1], $0[2]) : nil } ?? (Int(char.unicodeScalars.first?.value ?? 0xFFFF), code, mods)
        guard key != 0xFFFF || letter != 0xFFFF else { return nil }
        let face = special[key] ?? (letter == 0xFFFF ? nil : UnicodeScalar(letter).map { String($0).uppercased() }) ?? ""
        guard !face.isEmpty else { return nil }
        let marks = (flags & control != 0 ? "⌃" : "") + (flags & option != 0 ? "⌥" : "") + (flags & shift != 0 ? "⇧" : "") + (flags & command != 0 ? "⌘" : "")
        return SystemShortcut(id: id, name: name, code: key, flags: CGEventFlags(rawValue: UInt64(flags)), keys: marks + face)
    }
}
func systemKeys(_ words: (String, String) -> String) -> [SystemShortcut] {
    systemKeys(CFPreferencesCopyAppValue("AppleSymbolicHotKeys" as CFString, "com.apple.symbolichotkeys" as CFString) as? [String: Any] ?? [:], words)
}
extension SystemShortcut {
    func run() { if code != 0xFFFF { press(CGKeyCode(code), special[code].map { $0.hasPrefix("F") || "←→↑↓".contains($0) } == true ? flags.union(.maskSecondaryFn) : flags) } }
}

extension Elements {
    static func shortcuts(_ job: Job) -> Any {
        let group = job.words("系统", "System")
        return systemKeys(job.words).map { ["id": $0.id, "titles": [group, $0.name], "find": [group, $0.name].map(findable), "keys": $0.keys, "on": $0.code != 0xFFFF] as [String: Any] }
    }
    static func pressShortcut(_ job: Job) throws -> Any {
        guard AXIsProcessTrusted() else { throw Trouble("system:accessibility") }
        guard let one = systemKeys(job.words).first(where: { $0.id == job.data["id"] as? Int }) else { throw Trouble("gone:shortcut") }
        // 等搜索面板收起来，焦点回到原来的应用
        usleep(150_000)
        one.run()
        return true
    }
}
