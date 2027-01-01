// 一个程序在哪个终端的哪个标签：看它是不是正露着，和切过去。找不准就说找不准，不碰别的标签。
import AppKit

enum Terminals {
    /// 要找的那个程序，和终端自己的联系地址；没有就是空的。
    struct Wanted {
        let pid: Int32
        let tmux, wezterm, kitty: String
        init(_ job: Job) throws {
            guard let pid = (job.data["pid"] as? Int).flatMap(Int32.init(exactly:)), pid > 1 else { throw Trouble("gone:") }
            let place = { (name: String) in (job.data[name] as? String).flatMap { $0.hasPrefix("/") ? $0 : nil } ?? "" }
            self.pid = pid
            (tmux, wezterm) = (place("tmux"), place("wezterm"))
            // 只和这台电脑上的说话
            kitty = (job.data["kitty"] as? String).flatMap { to in ["unix:", "tcp:localhost:", "tcp:127.0.0.1:"].contains(where: to.hasPrefix) ? to : nil } ?? ""
        }
    }

    static func parent(_ pid: Int32) -> Int32 { info(pid).map { Int32($0.pbi_ppid) } ?? 0 }
    static func name(_ pid: Int32) -> String { info(pid).map { withUnsafeBytes(of: $0.pbi_name) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) } } ?? "" }
    /// 没有自己终端的（后台服务）是空的。
    static func tty(_ pid: Int32) -> String? {
        guard let i = info(pid), i.e_tdev != UInt32.max, i.e_tdev != 0, let name = devname(dev_t(bitPattern: i.e_tdev), S_IFCHR) else { return nil }
        return "/dev/" + String(cString: name)
    }
    static func app(over pid: Int32) -> NSRunningApplication? {
        var at = pid
        for _ in 0..<20 where at > 1 { if let found = NSRunningApplication(processIdentifier: at), found.activationPolicy == .regular { return found }; at = parent(at) }
        return nil
    }

    // MARK: tmux

    /// tmux 里的一格：哪一格、在哪个会话、现在露没露着。
    struct Pane: Equatable { let id, session: String; let shown: Bool }
    private static func rows(_ list: String, _ count: Int) -> [[String]] { list.split(separator: "\n").map { $0.split(separator: "\t", omittingEmptySubsequences: false).map(String.init) }.filter { $0.count == count } }
    static func pane(_ list: String, tty: String) -> Pane? { rows(list, 5).first { $0[0] == tty }.map { Pane(id: $0[1], session: $0[2], shown: $0[3] == "1" && $0[4] == "1") } }
    /// 连着这个会话的窗口，最近用过的那个。
    static func client(_ list: String, session: String) -> (tty: String, pid: Int32)? {
        rows(list, 4).filter { $0[2] == session }.max { (Int($0[3]) ?? 0) < (Int($1[3]) ?? 0) }.flatMap { one in Int32(one[1]).map { (one[0], $0) } }
    }
    private static func tmux(over pid: Int32) -> String? {
        var at = pid
        for _ in 0..<20 where at > 1 { if name(at).hasPrefix("tmux") { return path(at) }; at = parent(at) }
        return nil
    }

    /// 露在哪：哪个应用，应用里标签的 tty；在 tmux 里的，还有是哪一格。
    struct Spot {
        var app: NSRunningApplication?
        var line: String?
        var inside: (tool: String, socket: [String], pane: Pane)?
    }
    static func spot(_ one: Wanted) throws -> Spot {
        let line = tty(one.pid)
        guard let tool = tmux(over: one.pid) else { return Spot(app: app(over: one.pid), line: line) }
        let socket = one.tmux.isEmpty ? [] : ["-S", one.tmux]
        func ask(_ words: [String]) -> String { (try? run(tool, socket + words)).flatMap { $0.code == 0 ? $0.out : nil } ?? "" }
        guard let line, let pane = Self.pane(ask(["list-panes", "-a", "-F", "#{pane_tty}\t#{pane_id}\t#{session_name}\t#{window_active}\t#{pane_active}"]), tty: line) else { throw Trouble("failed:terminal.pane") }
        guard let client = Self.client(ask(["list-clients", "-F", "#{client_tty}\t#{client_pid}\t#{client_session}\t#{client_activity}"]), session: pane.session) else { throw Trouble("failed:terminal.detached \(pane.session)") }
        return Spot(app: app(over: client.pid), line: client.tty, inside: (tool, socket, pane))
    }

    // MARK: 问终端

    private static let front = [
        "com.apple.Terminal": "tty of selected tab of front window",
        "com.googlecode.iterm2": "tty of current session of current window",
        "com.mitchellh.ghostty": "tty of focused terminal of selected tab of front window",
    ]
    /// 系统准不准控制它。`ask` 会弹窗等用户答，所以不能在主线程上。
    private static func may(_ id: String, ask: Bool) -> OSStatus {
        AEDeterminePermissionToAutomateTarget(NSAppleEventDescriptor(bundleIdentifier: id).aeDesc, typeWildCard, typeWildCard, ask)
    }
    /// AppleScript 只能在主线程上跑。终端卡住了最多等三秒，不拖住别的活。
    private static func tellApp(_ id: String, _ how: String) -> String? {
        DispatchQueue.main.sync { try? script("with timeout of 3 seconds\ntell application id \"\(id)\"\n\(how)\nend tell\nend timeout").stringValue }
    }
    /// `tab`：正看着它。`app`：应用在最前，是不是这个标签不知道。空的：没在看。不弹窗去问；用户还没准的，就当不知道。
    static func watching(_ job: Job) throws -> Any {
        guard let spot = try? Self.spot(Wanted(job)), let app = spot.app, app.processIdentifier == NSWorkspace.shared.frontmostApplication?.processIdentifier else { return "" }
        if let inside = spot.inside, !inside.pane.shown { return "" }
        guard let id = app.bundleIdentifier, let ask = front[id], may(id, ask: false) == noErr, let now = tellApp(id, "get \(ask)") else { return "app" }
        return now == spot.line ? "tab" : ""
    }

    /// 找到了就选中它并说 yes。tty 在一台电脑上不会重复，所以不会选错。
    private static func choose(_ id: String, _ line: String) -> String? {
        switch id {
        case "com.apple.Terminal": return "repeat with w in windows\nrepeat with t in tabs of w\nif tty of t is \"\(line)\" then\nset miniaturized of w to false\nset selected of t to true\nset index of w to 1\nactivate\nreturn \"yes\"\nend if\nend repeat\nend repeat"
        case "com.googlecode.iterm2": return "repeat with w in windows\nrepeat with t in tabs of w\nrepeat with s in sessions of t\nif tty of s is \"\(line)\" then\nselect w\nselect t\nselect s\nactivate\nreturn \"yes\"\nend if\nend repeat\nend repeat\nend repeat"
        case "com.mitchellh.ghostty": return "repeat with t in terminals\nif tty of t is \"\(line)\" then\nfocus t\nactivate\nreturn \"yes\"\nend if\nend repeat"
        default: return nil
        }
    }
    private static func inside(_ app: NSRunningApplication, _ tool: String) -> String { (app.bundleURL?.path ?? "") + "/Contents/MacOS/" + tool }
    /// WezTerm：按 tty 找格子。开着几个窗口时，它的命令行不一定把那个窗口叫到前面，所以只有一个窗口才算准。
    private static func wezterm(_ one: Wanted, _ app: NSRunningApplication, _ line: String) -> Bool {
        // 联系地址只能从环境变量给它
        let start = one.wezterm.isEmpty ? [] : ["WEZTERM_UNIX_SOCKET=\(one.wezterm)"]
        let tool = inside(app, "wezterm")
        guard let list = try? run("/usr/bin/env", start + [tool, "cli", "list", "--format", "json"]), let all = try? JSONSerialization.jsonObject(with: Data(list.out.utf8)) as? [[String: Any]],
              let id = weztermPane(all, tty: line), (try? run("/usr/bin/env", start + [tool, "cli", "activate-pane", "--pane-id", "\(id)"]))?.code == 0 else { return false }
        return Set(all.compactMap { $0["window_id"] as? Int }).count == 1
    }
    static func weztermPane(_ all: [[String: Any]], tty: String) -> Int? { all.first { $0["tty_name"] as? String == tty }?["pane_id"] as? Int }
    /// kitty：用户自己开了远程控制才行。格子里的进程要是它的上级，才是它。
    private static func kitty(_ one: Wanted, _ app: NSRunningApplication) -> Bool {
        guard !one.kitty.isEmpty else { return false }
        let start = ["@", "--to", one.kitty]
        var (above, at): ([Int], Int32) = ([], one.pid)
        while at > 1, above.count < 20 { above.append(Int(at)); at = parent(at) }
        guard let list = try? run(inside(app, "kitten"), start + ["ls"]), let all = try? JSONSerialization.jsonObject(with: Data(list.out.utf8)) as? [[String: Any]], let id = kittyWindow(all, above: above) else { return false }
        return (try? run(inside(app, "kitten"), start + ["focus-window", "--match", "id:\(id)"]))?.code == 0
    }
    static func kittyWindow(_ all: [[String: Any]], above: [Int]) -> Int? {
        let windows = all.flatMap { ($0["tabs"] as? [[String: Any]]) ?? [] }.flatMap { ($0["windows"] as? [[String: Any]]) ?? [] }
        return windows.first { ($0["pid"] as? Int).map(above.contains) ?? false }?["id"] as? Int
    }

    /// 切过去。`tab` 是正好到了那个标签；不然只打开了应用，标签要用户自己找。
    static func focus(_ job: Job) throws -> Any {
        let one = try Wanted(job)
        let spot = try Self.spot(one)
        guard let app = spot.app else { throw Trouble(info(one.pid) == nil ? "gone:" : tty(one.pid) == nil ? "failed:terminal.background" : "failed:terminal.unknown") }
        if let (tool, socket, pane) = spot.inside {
            try must(tool, socket + ["select-window", "-t", pane.id])
            try must(tool, socket + ["select-pane", "-t", pane.id])
        }
        let (id, line) = (app.bundleIdentifier ?? "", spot.line ?? "")
        var found = false
        if let how = choose(id, line) {
            if may(id, ask: true) == OSStatus(errAEEventNotPermitted) { throw Trouble("denied:automation") }
            // 旧版 Ghostty 没有 tty，会出错，当没找到
            found = !line.isEmpty && tellApp(id, how) == "yes"
        } else if id == "com.github.wez.wezterm" { found = wezterm(one, app, line) }
        else if id == "net.kovidgoyal.kitty" { found = spot.inside == nil && kitty(one, app) }
        app.activate()
        return ["tab": found, "app": app.localizedName ?? ""] as [String: Any]
    }
}
