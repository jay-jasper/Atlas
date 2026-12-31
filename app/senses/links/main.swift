import AppKit

// 登记成默认浏览器、接链接的小应用。系统按需要打开，Atlas 没开着也能分流。
// 它只看规则、把链接交出去，不联网，不留记录。由 `Links.swift` 装进工具自己的文件夹。

let home = URL(fileURLWithPath: Bundle.main.infoDictionary?["AtlasData"] as? String ?? "/nonexistent")
let rulesFile = home.appendingPathComponent("links.json")
let chinese = Bundle.main.infoDictionary?["AtlasLanguage"] as? String == "zh"
func say(_ zh: String, _ en: String) -> String { chinese ? zh : en }
var mouseScreen: NSScreen { NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main ?? NSScreen.screens[0] }

final class Chooser: NSPanel {
    private var pick: [(String, String?)] = []
    private var url: URL!
    private var from: String?
    private let remember = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    override var canBecomeKey: Bool { true }
    init(_ url: URL, _ from: String?, _ rules: Rules) {
        super.init(contentRect: .zero, styleMask: [.titled, .closable, .nonactivatingPanel, .fullSizeContentView], backing: .buffered, defer: false)
        (self.url, self.from) = (url, from)
        (level, title, titlebarAppearsTransparent, isReleasedWhenClosed, hidesOnDeactivate, isMovableByWindowBackground) = (.floating, say("用哪个打开", "Open with"), true, false, false, true)
        let words = NSTextField(labelWithString: url.absoluteString)
        (words.lineBreakMode, words.textColor, words.font) = (.byTruncatingMiddle, .secondaryLabelColor, .systemFont(ofSize: 12))
        words.widthAnchor.constraint(equalToConstant: 320).isActive = true
        var rows: [NSView] = [words]
        for b in browsers() { for p in b.profiles.isEmpty ? [(folder: "", name: "")] : b.profiles {
            let n = pick.count
            pick.append((b.id, p.folder.isEmpty ? nil : p.folder))
            let icon = NSWorkspace.shared.icon(forFile: b.url.path)
            icon.size = NSSize(width: 22, height: 22)
            let row = NSButton(title: "  \(n < 9 ? "\(n + 1)  " : "    ")\(b.name)\(p.name.isEmpty ? "" : "  \(p.name)")", image: icon, target: self, action: #selector(choose(_:)))
            (row.tag, row.isBordered, row.imagePosition, row.alignment, row.refusesFirstResponder) = (n, false, .imageLeading, .left, true)
            row.widthAnchor.constraint(equalToConstant: 320).isActive = true
            row.heightAnchor.constraint(equalToConstant: 30).isActive = true
            rows.append(row)
        } }
        (remember.title, remember.refusesFirstResponder) = (say("以后 \(url.host ?? "") 都用它", "Always for \(url.host ?? "")"), true)
        rows.append(remember)
        let all = NSStackView(views: rows)
        (all.orientation, all.alignment, all.spacing, all.edgeInsets) = (.vertical, .leading, 4, NSEdgeInsets(top: 34, left: 16, bottom: 14, right: 16))
        contentView = all
        setContentSize(all.fittingSize)
        let (mouse, screen) = (NSEvent.mouseLocation, mouseScreen.visibleFrame)
        setFrameOrigin(CGPoint(x: min(max(mouse.x - 60, screen.minX + 8), screen.maxX - frame.width - 8), y: min(max(mouse.y - frame.height + 20, screen.minY + 8), screen.maxY - frame.height)))
        makeKeyAndOrderFront(nil)
    }
    @objc func choose(_ sender: NSButton) { go(sender.tag) }
    private func go(_ n: Int) {
        guard pick.indices.contains(n) else { return }
        let (app, profile) = pick[n]
        if remember.state == .on, let host = url.host {
            do {
                var rules = try readRules(rulesFile)
                rules.rules.removeAll { $0.match == host && ($0.from ?? "").isEmpty }
                rules.rules.insert(Rule(match: host, to: app, profile: profile), at: 0)
                try writeRules(rules, rulesFile)
            } catch { NSSound.beep() }
        }
        orderOut(nil)
        hand(url, to: app, profile: profile) { finish() }
    }
    override func keyDown(with event: NSEvent) { if let n = Int(event.charactersIgnoringModifiers ?? ""), n > 0 { go(n - 1) } else if event.keyCode == 53 { close(); finish() } else { super.keyDown(with: event) } }
    override func close() { super.close(); finish() }
}
var choosers: [Chooser] = []
var quitting: DispatchWorkItem?
/// 没事做就退出，下次点链接系统会再打开。
func finish() {
    choosers.removeAll { !$0.isVisible }
    quitting?.cancel()
    let job = DispatchWorkItem { if choosers.isEmpty { exit(0) } }
    quitting = job
    DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: job)
}
final class Receiver: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_: Notification) { NSAppleEventManager.shared().setEventHandler(self, andSelector: #selector(got(_:_:)), forEventClass: AEEventClass(kInternetEventClass), andEventID: AEEventID(kAEGetURL)) }
    func applicationDidFinishLaunching(_: Notification) { finish() }
    @objc func got(_ event: NSAppleEventDescriptor, _: NSAppleEventDescriptor) {
        guard let text = event.paramDescriptor(forKeyword: AEKeyword(keyDirectObject))?.stringValue, let url = URL(string: text) else { return }
        let pid = event.attributeDescriptor(forKeyword: AEKeyword(keySenderPIDAttr))?.int32Value ?? 0
        take(url, NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? NSWorkspace.shared.frontmostApplication?.bundleIdentifier)
    }
    // 本地网页文件
    func application(_: NSApplication, open urls: [URL]) { urls.forEach { take($0, nil) } }
    private func take(_ url: URL, _ from: String?) {
        quitting?.cancel()
        let rules = (try? readRules(rulesFile)) ?? Rules()
        let keys: [String: NSEvent.ModifierFlags] = ["option": .option, "shift": .shift, "command": .command, "control": .control]
        if let key = keys[rules.key], NSEvent.modifierFlags.contains(key), url.host != nil { choosers.append(Chooser(url, from, rules)); return }
        let to = target(rules, url, from: from)
        hand(url, to: to.app, profile: to.profile) { finish() }
    }
}
let app = NSApplication.shared
let receiver = Receiver()
app.delegate = receiver
app.setActivationPolicy(.accessory)
app.run()
