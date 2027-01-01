// 看和操作别的应用的界面时，只算数的那些：谁碰不得、叫什么种类、怎么收成一棵小树、编号认不认、按了 Esc 停谁。
// 不碰系统，自检里用假的试。Windows 那边是 `app/work/src/win/reading_rules.rs`，改一边要改另一边。
import Foundation

/// 碰不得的应用。看编号，也看程序真正在哪：改个名字、挪个地方都躲不过。
enum Untouchable {
    private static let exact: Set<String> = [
        "com.apple.keychainaccess", "com.apple.loginwindow", "com.apple.securityagent", "com.apple.authorizationhost", "com.apple.usernotificationcenter",
        "com.apple.coreservices.uiagent", "com.apple.netauthagent", "com.apple.escrowsecurityalert", "com.apple.mcx.mcxdiskauthorization",
        "com.apple.accessibility.universalaccessauthwarn", "com.apple.amsuiauthenticationviewservice",
    ]
    /// 后面还有一截的：各家的小助手、扩展。
    private static let starts = [
        "dev.atlas.", "com.apple.systempreferences", "com.apple.settings.", "com.apple.passwords", "com.apple.localauthentication", "com.apple.authenticationservices", "com.apple.tcc.", "com.apple.security.",
        "com.apple.platformsso.", "com.apple.screensaver.engine",
        "com.1password.", "com.agilebits.", "com.bitwarden.", "org.keepassxc.", "com.dashlane.", "com.lastpass.", "in.sinew.", "com.markmcguill.strongbox", "com.hicknhacksoftware.macpass", "com.nordpass.", "me.proton.pass",
        // 终端和脚本编辑器：能往里填命令，就等于绕过了“运行命令”那几项权限
        "com.apple.terminal", "com.apple.scripteditor", "com.apple.automator", "com.googlecode.iterm2", "com.mitchellh.ghostty", "dev.warp.", "net.kovidgoyal.kitty", "org.alacritty", "io.alacritty", "com.github.wez.wezterm", "co.zeit.hyper", "org.tabby", "com.raphaelamorim.rio",
    ]
    private static let places: Set<Substring> = ["system settings.app", "system preferences.app", "keychain access.app", "passwords.app", "loginwindow.app", "securityagent.bundle", "authorizationhost.bundle", "coreautha.bundle", "usernotificationcenter.app", "authorizationpromptservice.app", "terminal.app", "script editor.app", "automator.app", "iterm.app", "ghostty.app", "warp.app", "kitty.app", "alacritty.app", "wezterm.app", "hyper.app", "tabby.app", "rio.app"]
    private static let vaults = ["1password", "bitwarden", "keepass", "dashlane", "lastpass", "enpass", "strongbox", "macpass", "nordpass", "proton pass"]

    /// `ids` 是它自己的编号，和它外面每一层的。什么都问不出来的也不碰。
    static func holds(_ ids: [String], _ path: String) -> Bool {
        let ids = ids.filter { !$0.isEmpty }.map { $0.lowercased() }
        if ids.isEmpty, path.isEmpty { return true }
        for id in ids {
            if exact.contains(id) || starts.contains(where: id.hasPrefix) { return true }
            // 系统设置的每一页都是单独的程序
            if id.hasPrefix("com.apple."), id.hasSuffix("-settings.extension") { return true }
        }
        return path.lowercased().split(separator: "/").contains { part in
            places.contains(part) || part.hasSuffix(".app") && vaults.contains(where: part.hasPrefix)
        }
    }
    /// 程序外面的每一层：小助手在密码管理器里面，也算它的。
    static func homes(_ path: String) -> [String] {
        var (at, out) = ("", [String]())
        for part in path.split(separator: "/") {
            at += "/" + part
            if [".app", ".appex", ".xpc", ".bundle"].contains(where: part.lowercased().hasSuffix) { out.append(at) }
        }
        return out
    }
}

/// 读到的一个。
struct Piece {
    /// 一个值、一段字最多留多长。
    static let long = 2000
    var (role, name, value) = ("other", "", "")
    var (on, focused, secret) = (true, false, false)
    var box: CGRect?
    /// 下面还有，没全给。
    var more = false

    /// 没有用处的中间层：只有一个孩子时，直接看孩子。
    var hollow: Bool { ["group", "other"].contains(role) && name.isEmpty && value.isEmpty && !focused && !secret }
    /// 给工具的样子，空的省掉。
    var said: [String: Any] {
        var one: [String: Any] = ["role": role]
        if !name.isEmpty { one["name"] = name }
        if !value.isEmpty, !secret { one["value"] = value }
        if !on { one["on"] = false }
        if focused { one["focused"] = true }
        if secret { one["secret"] = true }
        if let box { one["box"] = ["x": Int(box.minX.rounded()), "y": Int(box.minY.rounded()), "width": Int(box.width.rounded()), "height": Int(box.height.rounded())] }
        return one
    }
    /// 动手前再认一遍：种类和名字没变，中点还在原来的框里。差一行的不算，免得点到隔壁。
    func same(_ now: Piece) -> Bool {
        guard role == now.role, name == now.name, secret == now.secret else { return false }
        guard let was = box, let box = now.box else { return self.box == nil && now.box == nil }
        return abs(was.midX - box.midX) <= max(4, was.width / 2) && abs(was.midY - box.midY) <= max(4, was.height / 2)
    }

    /// 两个系统一样的一小套种类。
    static func role(_ role: String, _ sub: String = "") -> String {
        switch sub {
        case "AXTabButton": return "tab"
        case "AXSwitch", "AXToggle": return "checkbox"
        case "AXSearchField", "AXSecureTextField": return "field"
        case "AXContentList", "AXDefinitionList", "AXCollectionList": return "list"
        case "AXOutlineRow", "AXTableRow": return "row"
        default: break
        }
        switch role {
        case "AXButton", "AXPopUpButton", "AXMenuButton", "AXDisclosureTriangle", "AXColorWell", "AXDockItem": return "button"
        case "AXStaticText", "AXHeading": return "text"
        case "AXTextField", "AXTextArea", "AXComboBox", "AXDateField", "AXTimeField": return "field"
        case "AXCheckBox": return "checkbox"
        case "AXRadioButton": return "radio"
        case "AXMenu", "AXMenuBar": return "menu"
        case "AXMenuItem", "AXMenuBarItem": return "item"
        case "AXLink": return "link"
        case "AXList", "AXTable", "AXOutline", "AXGrid", "AXBrowser": return "list"
        case "AXRow": return "row"
        case "AXCell": return "cell"
        case "AXImage": return "image"
        case "AXSlider", "AXIncrementor", "AXScrollBar": return "slider"
        case "AXWindow", "AXSheet", "AXDrawer", "AXPopover": return "window"
        case "AXWebArea": return "web"
        case "AXGroup", "AXScrollArea", "AXSplitGroup", "AXTabGroup", "AXToolbar", "AXRadioGroup", "AXLayoutArea", "AXLayoutItem", "AXGenericElement", "AXSection": return "group"
        default: return "other"
        }
    }
    /// 勾上、选中写 `on`，没勾是 `off`，一半是 `mixed`。
    static func ticked(_ value: Int) -> String { value == 0 ? "off" : value == 1 ? "on" : "mixed" }
    static func short(_ text: String) -> String { text.count > long ? String(text.prefix(long)) : text }
}

/// 一层层往下读，收成一棵小树。`E` 是系统给的那个东西，自检里用假的。
struct Climb<E> {
    static var most: Int { 2000 }
    static var deepest: Int { 40 }
    let id: String
    let deep: Int
    /// 读一个和它的孩子；不该看的、已经没了的是空的。
    let read: (E) -> (piece: Piece, kids: [E])?
    /// 到点了，或者对方没反应。
    let over: () -> Bool
    private(set) var cut = false
    private(set) var all: [(E, Piece)] = []
    init(_ id: String, deep: Int = Climb.deepest, over: @escaping () -> Bool = { false }, read: @escaping (E) -> (piece: Piece, kids: [E])?) {
        (self.id, self.deep, self.over, self.read) = (id, min(max(deep, 1), Climb.deepest), over, read)
    }
    /// `sunk` 是真的往下走了多少层。压扁的不算进 `depth`，所以要另外防着绕圈。
    mutating func items(_ from: [E], depth: Int = 1, sunk: Int = 0) -> [[String: Any]] {
        var out: [[String: Any]] = []
        for one in from {
            guard all.count < Climb.most, !over() else { cut = true; break }
            guard let (piece, kids) = read(one) else { continue }
            if piece.more { cut = true }
            if piece.hollow, kids.count == 1, sunk < 150 {
                out += items(kids, depth: depth, sunk: sunk + 1)
                continue
            }
            var said = piece.said
            said["ref"] = "\(id).\(all.count)"
            all.append((one, piece))
            if !kids.isEmpty {
                if depth >= deep { cut = true } else {
                    let below = items(kids, depth: depth + 1, sunk: sunk + 1)
                    if !below.isEmpty { said["kids"] = below }
                }
            }
            out.append(said)
        }
        return out
    }
}

/// 记着的最近几次。编号猜不着，别的工具拿去也没用。
final class Looks<E> {
    struct Page {
        let id: String, tool: String
        let pid: Int32, born: String
        /// 应用的名字，提示条上写。
        let app: String
        var all: [(element: E, piece: Piece)] = []
    }
    /// 一个工具留几次、一共留几次。
    private let (each, most) = (6, 24)
    private var pages: [Page] = []
    private let lock = NSLock()
    static func fresh() -> String { String(UInt64.random(in: .min ... .max), radix: 36) }
    func keep(_ page: Page) {
        lock.withLock {
            pages.append(page)
            let mine = pages.indices.filter { pages[$0].tool == page.tool }
            if mine.count > each { pages.remove(at: mine[0]) } else if pages.count > most { pages.removeFirst() }
        }
    }
    func find(_ ref: String, _ tool: String) -> (page: Page, n: Int)? {
        let parts = ref.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 2, let n = Int(parts[1]), n >= 0 else { return nil }
        return lock.withLock { pages.first { $0.id == parts[0] && $0.tool == tool && $0.all.indices.contains(n) }.map { ($0, n) } }
    }
    /// 我们自己把它滚到别处了，以后照新的地方认。
    func moved(_ page: String, _ n: Int, _ box: CGRect?) {
        lock.withLock { if let at = pages.firstIndex(where: { $0.id == page }) { pages[at].all[n].piece.box = box } }
    }
}

/// 谁在动手，按了 Esc 停谁。
struct Reins {
    /// 提示条多留一会儿；按了 Esc 以后多久不许再动。
    static let (linger, rest) = (2.0, 10.0)
    private var (busy, last, until) = ([String: Int](), [String: Double](), [String: Double]())
    mutating func began(_ tool: String) { busy[tool, default: 0] += 1 }
    mutating func ended(_ tool: String, _ now: Double) {
        busy[tool] = (busy[tool] ?? 1) > 1 ? busy[tool]! - 1 : nil
        last[tool] = now
    }
    /// 正在动手的，和提示条还没收掉的，都停。
    mutating func escape(_ now: Double) {
        for tool in Set(busy.keys).union(last.filter { now - $0.value < Reins.linger }.keys) { until[tool] = now + Reins.rest }
    }
    func stopped(_ tool: String, _ now: Double) -> Bool { until[tool].map { now < $0 } ?? false }
    /// 提示条能收了没有。
    func quiet(_ now: Double) -> Bool { busy.isEmpty && last.values.allSatisfy { now - $0 >= Reins.linger - 0.05 } }
}

enum FillRules {
    /// 填进去了没有。电话、卡号这类，对方会自己加空格和横线，字和数字一样就算。
    static func took(_ asked: String, _ got: String) -> Bool {
        let plain = { (text: String) in text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n").trimmingCharacters(in: .newlines) }
        if plain(asked) == plain(got) { return true }
        let bare = { (text: String) in text.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }.map(String.init).joined() }
        // 标点也是要填的：去掉的只能是空白，多出来的只能是标点和空白
        let marks = { (text: String) in text.unicodeScalars.filter { !CharacterSet.alphanumerics.union(.whitespacesAndNewlines).contains($0) }.count }
        return !bare(asked).isEmpty && bare(asked) == bare(got) && marks(got) >= marks(asked)
    }
    /// 一个字一个字按。换行单独一个；只有一行的框里换行是提交，所以换成空格。
    static func strokes(_ text: String, lines: Bool) -> [String] {
        text.replacingOccurrences(of: "\r\n", with: "\n").compactMap { one in
            if one.isNewline { return lines ? "\n" : " " }
            if one == "\t" { return " " } // 按 Tab 会跳到下一个框
            return one.unicodeScalars.allSatisfy { $0.properties.generalCategory == .control } ? nil : String(one)
        }
    }
    /// 滚动条拉到哪，`from`、`size` 是要看的那个，放在中间。不用滚是空的。
    static func rolled(_ from: Double, _ size: Double, view: (from: Double, size: Double), all: (from: Double, size: Double)) -> Double? {
        if from >= view.from, from + size <= view.from + view.size { return nil }
        guard all.size > view.size + 1 else { return nil }
        return min(max((from - all.from - max(0, view.size - size) / 2) / (all.size - view.size), 0), 1)
    }
    /// 提示条上的话。名字是别人起的，换行和太长的收一收。
    static func notice(_ tool: String, _ app: String, chinese: Bool) -> String {
        let tidy = { (name: String) in String(name.split(whereSeparator: \.isNewline).joined(separator: " ").trimmingCharacters(in: .whitespaces).prefix(40)) }
        let (tool, app) = (tidy(tool), tidy(app))
        return chinese ? "\(tool.isEmpty ? "一个工具" : tool)正在操作\(app.isEmpty ? "别的应用" : app)，按 Esc 停" : "\(tool.isEmpty ? "A tool" : tool) is controlling \(app.isEmpty ? "another app" : app). Press Esc to stop"
    }
}
