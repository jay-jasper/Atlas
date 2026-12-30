// 系统自己的快捷键现在是哪几个键。用户能在“系统设置 › 键盘 › 键盘快捷键”里改掉、关掉，所以不能写死。
import AppKit

/// 编号是系统设置文件里的。
enum SystemKey: String {
    /// 调度中心、应用程序窗口、向左和向右移动一个空间。
    case windows = "32", app = "33", left = "79", right = "81"
    var usual: CGKeyCode { switch self { case .windows: 126; case .app: 125; case .left: 123; case .right: 124 } }
    /// 用户关掉了就没有。没改过的，设置文件里不写，按系统默认的来。
    func find(in all: [String: Any]?) -> (key: CGKeyCode, flags: CGEventFlags)? {
        let one = all?[rawValue] as? [String: Any]
        if one?["enabled"] as? Bool == false { return nil }
        let keys = (one?["value"] as? [String: Any])?["parameters"] as? [Int]
        guard let keys, keys.count == 3, keys[1] >= 0, keys[1] < 256 else { return (usual, [.maskControl, .maskSecondaryFn, .maskNumericPad]) }
        return (CGKeyCode(keys[1]), CGEventFlags(rawValue: UInt64(keys[2])))
    }
    var now: (key: CGKeyCode, flags: CGEventFlags)? {
        find(in: CFPreferencesCopyAppValue("AppleSymbolicHotKeys" as CFString, "com.apple.symbolichotkeys" as CFString) as? [String: Any])
    }
}
