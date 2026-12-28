// 读应用的菜单，替用户点其中一条。
import AppKit
import Carbon

struct MenuItem {
    let element: AXUIElement
    /// 从菜单栏数起，每一层第几个。
    let path: [Int]
    let titles: [String]
    let keys: String
    let on: Bool
    let checked: Bool
    var title: String { titles.last ?? "" }
}
/// 键码换成当前键盘布局上的字。
private func character(_ code: Int) -> String {
    let fixed = [36: "↩", 48: "⇥", 49: "␣", 51: "⌫", 53: "⎋", 76: "⌅", 115: "↖", 116: "⇞", 117: "⌦", 119: "↘", 121: "⇟", 123: "←", 124: "→", 125: "↓", 126: "↑", 122: "F1", 120: "F2", 99: "F3", 118: "F4", 96: "F5", 97: "F6", 98: "F7", 100: "F8", 101: "F9", 109: "F10", 103: "F11", 111: "F12"]
    return fixed[code] ?? ""
}
private let glyphs = [0x02: "⇥", 0x03: "⇤", 0x04: "⌅", 0x09: "␣", 0x0A: "⌦", 0x0B: "↩", 0x0D: "↩", 0x17: "⌫", 0x1B: "⎋", 0x1C: "⌧", 0x62: "⇞", 0x64: "←", 0x65: "→", 0x66: "↖", 0x68: "↑", 0x69: "↘", 0x6A: "↓", 0x6B: "⇟", 0x6F: "F1", 0x70: "F2", 0x71: "F3", 0x72: "F4", 0x73: "F5", 0x74: "F6", 0x75: "F7", 0x76: "F8", 0x77: "F9", 0x78: "F10", 0x79: "F11", 0x7A: "F12", 0x8B: "fn"]
private func keys(_ char: Any?, _ mods: Any?, _ code: Any?, _ glyph: Any?) -> String {
    let char = char as? String ?? ""
    var name = (glyph as? Int).flatMap { glyphs[$0] } ?? ""
    if name.isEmpty { name = (code as? Int).map(character) ?? "" }
    if name.isEmpty { name = char == " " ? "␣" : char.uppercased() }
    guard !name.isEmpty else { return "" }
    // 位的意思：1 是 ⇧，2 是 ⌥，4 是 ⌃，8 是没有 ⌘，16 是 fn
    let mods = mods as? Int ?? 0
    return (mods & 16 != 0 ? "fn " : "") + (mods & 4 != 0 ? "⌃" : "") + (mods & 2 != 0 ? "⌥" : "") + (mods & 1 != 0 ? "⇧" : "") + (mods & 8 == 0 ? "⌘" : "") + name
}
private let wanted = [kAXTitleAttribute, kAXEnabledAttribute, kAXMenuItemCmdCharAttribute, kAXMenuItemCmdModifiersAttribute, kAXMenuItemCmdVirtualKeyAttribute, kAXMenuItemCmdGlyphAttribute, kAXMenuItemMarkCharAttribute, kAXChildrenAttribute, kAXRoleAttribute]

/// 全部能点的条目，层级不限。`only` 是只要有快捷键的。
func menus(_ app: NSRunningApplication, only: Bool = false, limit: Int = 6000) -> [MenuItem] {
    var found: [MenuItem] = []
    let end = Date().addingTimeInterval(4)
    func walk(_ element: AXUIElement, _ path: [Int], _ titles: [String]) {
        guard found.count < limit, Date() < end else { return }
        let v = element.many(wanted)
        let kids = v[7] as? [AXUIElement] ?? []
        if v[8] as? String == kAXMenuRole { return kids.enumerated().forEach { walk($1, path + [$0], titles) } }
        let title = (v[0] as? String ?? "").trimmingCharacters(in: .whitespaces)
        guard !title.isEmpty else { return }
        if let menu = kids.first { return walk(menu, path, titles + [title]) }
        let short = keys(v[2], v[3], v[4], v[5])
        if only, short.isEmpty { return }
        found.append(MenuItem(element: element, path: path, titles: titles + [title], keys: short, on: v[1] as? Bool ?? true, checked: !(v[6] as? String ?? "").isEmpty))
    }
    guard let bar = AXUIElement.of(app).element(kAXMenuBarAttribute) else { return [] }
    for (n, top) in bar.kids.enumerated() where n > 0 { walk(top, [n], []) } // 第一个是苹果菜单
    return found
}
/// 按路径找回来再点。菜单变了，名字对不上就不点。
func click(_ app: NSRunningApplication, _ path: [Int], _ title: String) throws {
    var element = AXUIElement.of(app).element(kAXMenuBarAttribute)
    for (depth, n) in path.enumerated() {
        var kids = element?.kids ?? []
        if depth > 0, kids.first?.read(kAXRoleAttribute, String.self) == kAXMenuRole { kids = kids[0].kids }
        element = kids.indices.contains(n) ? kids[n] : nil
    }
    guard let element, (element.read(kAXTitleAttribute, String.self) ?? "").trimmingCharacters(in: .whitespaces) == title else { throw Problem("菜单变了，再搜一次", "The menu changed. Search again") }
    guard element.act(kAXPressAction) else { throw Problem("这一条现在点不了", "This item can’t be clicked right now") }
}
func current() throws -> NSRunningApplication {
    try needAccess()
    guard let app = NSWorkspace.shared.frontmostApplication else { throw Problem("没有正在用的应用", "No app is in front") }
    return app
}
let menuJobs: [String: ([String]) throws -> Any] = [
    "menus": { args in
        // 第二个参数是进程号，不写就是正在用的应用
        let app = try args.count > 1 ? Int32(args[1]).flatMap(NSRunningApplication.init(processIdentifier:)) ?? current() : current()
        let list = menus(app, only: args.first == "keys")
        return ["pid": app.processIdentifier, "app": app.localizedName ?? "", "id": app.bundleIdentifier ?? "", "icon": picture(app.icon, 32) ?? "",
                "items": list.map { ["path": $0.path.map(String.init).joined(separator: "."), "titles": $0.titles, "keys": $0.keys, "on": $0.on, "checked": $0.checked] as [String: Any] }]
    },
    "click": { args in
        guard args.count == 3, let pid = Int32(args[0]), let app = NSRunningApplication(processIdentifier: pid) else { throw Problem("应用已经退出了", "The app quit") }
        try needAccess()
        try click(app, args[1].split(separator: ".").compactMap { Int($0) }, args[2])
        return true
    },
]
