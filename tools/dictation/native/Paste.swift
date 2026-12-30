import AppKit
import Carbon

/// 键盘现在在哪。`focus` 是真正收着键盘的，搜索框这类浮着的面板不会跑到最前面；有的应用问不出来，就是 `nil`。
struct Place: Equatable {
    var front: pid_t?, focus: pid_t?
    static var now: Place {
        let all = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(all, 0.3) // 对方没反应时不跟着卡住
        var pid: pid_t = 0
        let focus = all.element(kAXFocusedApplicationAttribute).flatMap { AXUIElementGetPid($0, &pid) == .success ? pid : nil }
        // 拖过自己的小条，键盘会算在我们头上，小条一收就还回去了
        return Place(front: NSWorkspace.shared.frontmostApplication?.processIdentifier, focus: focus).past(getpid())
    }
    /// 浮着的那个马上就收起来，不算要打进去的地方：我们的小条，或者从 Atlas 的面板里按的“结束”。
    func past(_ floating: pid_t) -> Place { Place(front: front, focus: focus == floating && front != floating ? nil : focus) }
    /// 不知道原来是谁，就不放。
    func same(_ now: Place) -> Bool { front != nil && front == now.front && (focus == nil || now.focus == nil || focus == now.focus) }
    var name: String { front.flatMap { NSRunningApplication(processIdentifier: $0)?.localizedName } ?? "" }
}
/// 还在不在原来的地方。面板收起、应用换到前面都要一点时间，所以多看几次。不能睡着等，睡着了系统不更新谁在最前面。
func arrive(_ target: Place, tries: Int = 10, look: @escaping () -> Place = { .now }, _ then: @escaping (Bool) -> Void) {
    if target.same(look()) { return then(true) }
    guard tries > 1 else { return then(false) }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { arrive(target, tries: tries - 1, look: look, then) }
}

/// 在一种布局上，按着 ⌘ 时哪个键打出 `letter`。有的布局按着 ⌘ 会换成英文字母，所以要连它一起查。
func key(_ letter: Character, on layout: TISInputSource) -> CGKeyCode? {
    guard let raw = TISGetInputSourceProperty(layout, kTISPropertyUnicodeKeyLayoutData) else { return nil }
    let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue()
    guard let bytes = CFDataGetBytePtr(data) else { return nil }
    return bytes.withMemoryRebound(to: UCKeyboardLayout.self, capacity: 1) { table in
        (0..<128).first { code in
            var (dead, count, out) = (UInt32(0), 0, [UniChar](repeating: 0, count: 4))
            let failed = UCKeyTranslate(table, code, UInt16(kUCKeyActionDown), UInt32(cmdKey >> 8), UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, out.count, &count, &out)
            return failed == noErr && String(utf16CodeUnits: out, count: count) == String(letter)
        }
    }
}
/// 现在按 ⌘V 要按哪个键。开着输入法时看它底下的布局，查不到再看英文的。只能在主线程上叫。
func pasteKey() -> CGKeyCode {
    [TISCopyCurrentKeyboardLayoutInputSource(), TISCopyCurrentASCIICapableKeyboardLayoutInputSource()].lazy
        .compactMap { $0?.takeRetainedValue() }.compactMap { key("v", on: $0) }.first ?? CGKeyCode(kVK_ANSI_V)
}

/// 打到光标处。用一下剪贴板，马上还回去；换了应用（`here` 是 `false`）、没有权限或在密码框里，就留在剪贴板。
func put(_ text: String, here: Bool) -> Bool {
    let board = NSPasteboard.general
    let able = here && AXIsProcessTrusted() && !IsSecureEventInputEnabled()
    let before: [NSPasteboardItem] = able ? (board.pasteboardItems ?? []).map { item in
        let copy = NSPasteboardItem()
        for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
        return copy
    } : []
    board.clearContents()
    let item = NSPasteboardItem()
    item.setString(text, forType: .string)
    // 剪贴板历史看到这个记号就不记
    if able { item.setData(Data(), forType: NSPasteboard.PasteboardType("org.nspasteboard.TransientType")) }
    board.writeObjects([item])
    guard able else { return false }
    let mine = board.changeCount
    press(pasteKey(), .maskCommand)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
        guard board.changeCount == mine else { return }
        board.clearContents()
        if !before.isEmpty { board.writeObjects(before) }
    }
    return true
}
