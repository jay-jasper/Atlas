import AppKit

// 同一个程序两种用法：在工具里跑命令；放进一个小应用里，当默认浏览器收链接。
// 小应用由系统按需要打开，Atlas 没开着也能分流。它只看规则、把链接交出去，不联网，不留记录。

struct Rule: Codable {
    /// 域名，`*.a.com` 含子域名，也能写 `a.com/path*`；空的就是不管。
    var match: String?
    /// 从哪个应用点的，编号；空的就是不管。
    var from: String?
    /// 用哪个浏览器打开。`profile` 是 Chromium 系的用户配置文件夹。
    var to: String
    var profile: String?
}
struct Rules: Codable { var rules: [Rule] = []; var fallback = ""; var profile: String?; var key = "option" }
let inside = Bundle.main.bundleIdentifier == "com.atlas.links"
let home = inside ? URL(fileURLWithPath: Bundle.main.infoDictionary?["AtlasData"] as? String ?? "/nonexistent") : dataFolder
let rulesFile = home.appendingPathComponent("rules.json")
let bundle = home.appendingPathComponent("Atlas Links.app")
/// 没有文件是还没设过；坏了要说，不当成空的写回去。
func read() throws -> Rules { FileManager.default.fileExists(atPath: rulesFile.path) ? try JSONDecoder().decode(Rules.self, from: Data(contentsOf: rulesFile)) : Rules() }

/// 按域名的一段一段对，不会把 `notgithub.com` 当成 `github.com`。
func fits(_ pattern: String, _ url: URL) -> Bool {
    let clean = pattern.trimmingCharacters(in: .whitespaces).lowercased().replacingOccurrences(of: "^https?://", with: "", options: .regularExpression)
    guard !clean.isEmpty, let host = url.host?.lowercased() else { return false }
    let cut = clean.firstIndex(of: "/") ?? clean.endIndex
    let (name, path) = (String(clean[..<cut]), String(clean[cut...]))
    let domain = name.hasPrefix("*.") ? host == name.dropFirst(2) || host.hasSuffix(name.dropFirst(1)) : host == name || host == "www." + name || "www." + host == name
    guard domain else { return false }
    let want = path.hasSuffix("*") ? String(path.dropLast()) : path
    guard !want.isEmpty, want != "/" else { return true }
    let real = url.path.lowercased()
    return path.hasSuffix("*") ? real.hasPrefix(want) : real == want || real.hasPrefix(want.hasSuffix("/") ? want : want + "/")
}
func choose(_ rules: Rules, _ url: URL, from: String?) -> (app: String, profile: String?) {
    let one = rules.rules.first { r in
        let (m, f) = (r.match ?? "", r.from ?? "")
        return !(m.isEmpty && f.isEmpty) && (m.isEmpty || fits(m, url)) && (f.isEmpty || f == from)
    }
    return one.map { ($0.to, $0.profile) } ?? (rules.fallback, rules.profile)
}

struct Browser { let id, name: String; let url: URL; var profiles: [(folder: String, name: String)] = [] }
let support = NSHomeDirectory() + "/Library/Application Support/"
let chromium = ["com.google.Chrome": "Google/Chrome", "com.microsoft.edgemac": "Microsoft Edge", "com.brave.Browser": "BraveSoftware/Brave-Browser", "com.vivaldi.Vivaldi": "Vivaldi", "org.chromium.Chromium": "Chromium", "com.google.Chrome.beta": "Google/Chrome Beta", "com.google.Chrome.canary": "Google/Chrome Canary"]
func browsers() -> [Browser] {
    var seen = Set<String>()
    return NSWorkspace.shared.urlsForApplications(toOpen: URL(string: "https://example.com")!).compactMap { url in
        guard let b = Bundle(url: url), let id = b.bundleIdentifier, id != "com.atlas.links", seen.insert(id).inserted else { return nil }
        var one = Browser(id: id, name: FileManager.default.displayName(atPath: url.path).replacingOccurrences(of: ".app", with: ""), url: url)
        if let folder = chromium[id], let data = try? Data(contentsOf: URL(fileURLWithPath: support + folder + "/Local State")), let all = ((try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["profile"] as? [String: Any])?["info_cache"] as? [String: [String: Any]], all.count > 1 {
            one.profiles = all.map { ($0.key, $0.value["name"] as? String ?? $0.key) }.sorted { $0.name < $1.name }
        }
        return one
    }
}
func open(_ url: URL, in id: String, profile: String?, _ done: @escaping () -> Void = {}) {
    // 选好的浏览器卸载了就用 Safari，链接不能丢
    let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Safari")!
    if let profile, !profile.isEmpty, chromium[id] != nil, let binary = Bundle(url: app)?.executableURL {
        let p = Process()
        (p.executableURL, p.arguments) = (binary, ["--profile-directory=\(profile)", url.absoluteString])
        (p.standardOutput, p.standardError) = (FileHandle.nullDevice, FileHandle.nullDevice)
        if (try? p.run()) != nil { return done() }
    }
    NSWorkspace.shared.open([url], withApplicationAt: app, configuration: .init()) { _, _ in DispatchQueue.main.async(execute: done) }
}

// MARK: 当默认浏览器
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
                var rules = try read()
                rules.rules.removeAll { $0.match == host && ($0.from ?? "").isEmpty }
                rules.rules.insert(Rule(match: host, to: app, profile: profile), at: 0)
                try JSONEncoder().encode(rules).write(to: rulesFile, options: .atomic)
            } catch { NSSound.beep() }
        }
        orderOut(nil)
        open(url, in: app, profile: profile) { finish() }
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
        let rules = (try? read()) ?? Rules()
        let keys: [String: NSEvent.ModifierFlags] = ["option": .option, "shift": .shift, "command": .command, "control": .control]
        if let key = keys[rules.key], NSEvent.modifierFlags.contains(key), url.host != nil { choosers.append(Chooser(url, from, rules)); return }
        let to = choose(rules, url, from: from)
        open(url, in: to.app, profile: to.profile) { finish() }
    }
}
if inside {
    let app = NSApplication.shared
    let receiver = Receiver()
    app.delegate = receiver
    app.setActivationPolicy(.accessory)
    app.run()
    exit(0)
}

// MARK: 工具里用的命令
func defaultNow() -> String { NSWorkspace.shared.urlForApplication(toOpen: URL(string: "https://example.com")!).flatMap { Bundle(url: $0)?.bundleIdentifier } ?? "" }
/// 做出那个小应用，放在工具自己的文件夹里。工具删掉，它也没了，系统会换回别的浏览器。
func build() throws {
    let contents = bundle.appendingPathComponent("Contents")
    try? FileManager.default.removeItem(at: bundle)
    try FileManager.default.createDirectory(at: contents.appendingPathComponent("MacOS"), withIntermediateDirectories: true)
    try FileManager.default.copyItem(at: Bundle.main.executableURL!, to: contents.appendingPathComponent("MacOS/links"))
    let types: [[String: Any]] = [["CFBundleTypeRole": "Viewer", "LSHandlerRank": "Alternate", "LSItemContentTypes": ["public.html", "public.xhtml"]]]
    let info: [String: Any] = ["CFBundleIdentifier": "com.atlas.links", "CFBundleName": "Atlas Links", "CFBundleDisplayName": say("Atlas 链接分流", "Atlas Links"), "CFBundleExecutable": "links", "CFBundlePackageType": "APPL", "CFBundleVersion": "1", "CFBundleShortVersionString": "1.0", "LSUIElement": true, "LSMinimumSystemVersion": "14.0", "NSHighResolutionCapable": true, "AtlasData": home.path, "LSEnvironment": ["ATLAS_LANGUAGE": chinese ? "zh" : "en"],
                               "CFBundleURLTypes": [["CFBundleURLName": "Web", "CFBundleTypeRole": "Viewer", "CFBundleURLSchemes": ["http", "https"]]], "CFBundleDocumentTypes": types]
    try PropertyListSerialization.data(fromPropertyList: info, format: .xml, options: 0).write(to: contents.appendingPathComponent("Info.plist"))
    try must("/usr/bin/codesign", ["--force", "--sign", "-", bundle.path])
}
func set(_ app: URL) -> Never {
    // 系统会自己弹窗问用户换不换
    NSWorkspace.shared.setDefaultApplication(at: app, toOpenURLsWithScheme: "http") { error in
        if let error { give(up: (error as NSError).code == -128 || (error as NSError).domain == NSCocoaErrorDomain ? say("没有换。系统问的时候要选“使用”", "Not changed. Choose “Use” when macOS asks") : explain(error)) }
        tell(true)
        exit(0)
    }
    NSApplication.shared.setActivationPolicy(.accessory)
    NSApplication.shared.run()
    exit(0)
}
switch CommandLine.arguments.dropFirst().first {
case "on":
    do {
        var rules = try read()
        let now = defaultNow()
        if now != "com.atlas.links" { (rules.fallback, rules.profile) = (now, nil) }
        try JSONEncoder().encode(rules).write(to: rulesFile, options: .atomic)
        try build()
        guard LSRegisterURL(bundle as CFURL, true) == noErr else { throw Problem("系统没登记上", "macOS couldn’t register it") }
        set(bundle)
    } catch { give(up: explain(error)) }
case "off":
    guard let id = try? read().fallback, let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Safari") else { give(up: say("找不到原来的浏览器", "Couldn’t find your previous browser")) }
    if defaultNow() != "com.atlas.links" { tell(true); exit(0) }
    set(app)
default: once([
    "apps": { _ in appList() },
    "state": { _ in
        let rules = try read()
        return ["on": defaultNow() == "com.atlas.links", "rules": try JSONSerialization.jsonObject(with: JSONEncoder().encode(rules)), "browsers": browsers().map { ["id": $0.id, "name": $0.name, "icon": picture(NSWorkspace.shared.icon(forFile: $0.url.path), 32) ?? "", "profiles": $0.profiles.map { ["folder": $0.folder, "name": $0.name] }] as [String: Any] }]
    },
    "save": { _ in try JSONEncoder().encode(try JSONDecoder().decode(Rules.self, from: given())).write(to: rulesFile, options: .atomic); return true },
    "try": { args in
        guard let url = URL(string: args[0]) else { throw Problem("这个网址不对", "That address isn’t valid") }
        let to = choose(try read(), url, from: args.count > 1 ? args[1] : nil)
        return ["app": to.app, "profile": to.profile ?? ""]
    },
    "check": { _ in
        let u = { URL(string: $0)! }
        let r = Rules(rules: [Rule(match: "github.com", to: "a"), Rule(match: "*.corp.com", to: "b", profile: "Work"), Rule(from: "slack", to: "c"), Rule(match: "x.com/docs*", from: nil, to: "d"), Rule(to: "never")], fallback: "z")
        return [("https://github.com/x", nil), ("https://notgithub.com", nil), ("https://www.github.com", nil), ("https://github.com.evil.com", nil), ("https://a.b.corp.com", nil), ("https://corp.com", nil), ("https://q.com", "slack"), ("https://x.com/docs/1", nil), ("https://x.com/other", nil)].map { choose(r, u($0.0), from: $0.1).app }.joined()
    },
    "bundle": { _ in try build(); return try run("/usr/bin/codesign", ["--verify", "--strict", bundle.path]).code == 0 },
]) }
