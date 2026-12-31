// 访达里 ⌘X 剪切、⌘V 移动、F2 改名。只换成访达自己的键：⌘C、⌥⌘V、回车，文件由访达移，所以 ⌘Z 能撤销。
// 判断在 KeyRules.swift。两样都关着就不听。
import AppKit
import Carbon

final class FinderKeys {
    var escape: () -> Void = {}
    private var wants = FinderWants()
    private var words: Job?
    private var cut = FinderCut()
    private var eaten = Set<Int64>()
    private var made = false
    private let board = NSPasteboard.general
    private lazy var hint = Hint()
    private lazy var tap = Tap([.keyDown, .keyUp]) { [weak self] type, event in self.map { $0.heard(type, event) } ?? event }
    private lazy var system: AXUIElement = {
        let all = AXUIElementCreateSystemWide()
        // 访达没反应时，按键不能跟着卡住
        AXUIElementSetMessagingTimeout(all, 0.25)
        return all
    }()
    private var now: Double { ProcessInfo.processInfo.systemUptime }

    func set(_ next: FinderWants, words: Job?) {
        (wants, self.words) = (next, words)
        if !wants.cut { cut.clear() }
        guard made || wants != FinderWants() else { return }
        made = true
        tap.on = wants != FinderWants()
    }
    private func place() -> FinderPlace {
        var pid: pid_t = 0
        guard let app = front.app, let typing = system.element(kAXFocusedApplicationAttribute), AXUIElementGetPid(typing, &pid) == .success, pid == app.processIdentifier,
              let focus = typing.element(kAXFocusedUIElementAttribute) else { return FinderPlace(finder: false) }
        let top = focus.element(kAXTopLevelUIElementAttribute)
        return FinderPlace(role: focus.read(kAXRoleAttribute), subrole: focus.read(kAXSubroleAttribute), top: top?.read(kAXRoleAttribute), topKind: top?.read(kAXSubroleAttribute))
    }
    /// 访达放上剪贴板要一点时间。只看是不是文件，不读是哪些。
    private func look() {
        if cut.look(board.changeCount, files: board.types?.contains(.fileURL) == true, at: now), let words { hint.show(words.words("剪好了，到要放的文件夹按 ⌘V", "Cut. Press ⌘V in the folder you want"), seconds: 1.4) }
        if cut.waiting { DispatchQueue.main.asyncAfter(deadline: .now() + 0.04) { [weak self] in self?.look() } }
    }
    /// 三个字都找得到才照现在的布局，不然照平常的位置。
    private var letters: [Int64: Character] {
        let found = KeyLayout.now.letters.filter { "xcv".contains($0.value) }
        return found.count == 3 ? found : [7: "x", 8: "c", 9: "v"]
    }
    private func key(_ letter: Character) -> CGKeyCode { CGKeyCode(letters.first { $0.value == letter }?.key ?? 0) }

    private func heard(_ type: CGEventType, _ event: CGEvent) -> CGEvent? {
        if isEscape(type, event) { escape(); return event }
        let code = event.getIntegerValueField(.keyboardEventKeycode)
        if type == .keyUp { return eaten.remove(code) == nil ? event : nil }
        guard front.id == "com.apple.finder", !IsSecureEventInputEnabled() else { return event }
        // 按住不放只算一次
        if event.getIntegerValueField(.keyboardEventAutorepeat) != 0 { return eaten.contains(code) ? nil : event }
        let flags = event.flags
        let command = flags.contains(.maskCommand)
        switch finderDoes(letter: command ? letters[code] : nil, f2: code == 120, command: command, others: !flags.isDisjoint(with: [.maskShift, .maskAlternate, .maskControl]), wants: wants, holding: cut.holds(board.changeCount), place: place) {
        case .nothing: return event
        case .forget:
            cut.clear()
            return event
        case .cut:
            cut.start(board.changeCount, at: now)
            press(key("c"), .maskCommand)
            look()
        case .paste:
            // 只移一次，再按 ⌘V 就是平常的拷贝
            cut.clear()
            press(key("v"), [.maskCommand, .maskAlternate])
        case .rename: press(36)
        }
        eaten.insert(code)
        return nil
    }
}
