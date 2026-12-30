// 会话在哪个终端的哪个标签：看它是不是正露着，和跳回去。找不准就说找不准，不碰别的标签。
import AppKit

func parent(_ pid: Int32) -> Int32 { info(pid).map { Int32($0.pbi_ppid) } ?? 0 }
func name(_ pid: Int32) -> String { info(pid).map { withUnsafeBytes(of: $0.pbi_name) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) } } ?? "" }
/// 没有自己终端的（后台服务）是空的。
func tty(_ pid: Int32) -> String? {
    guard let i = info(pid), i.e_tdev != UInt32.max, i.e_tdev != 0, let name = devname(dev_t(bitPattern: i.e_tdev), S_IFCHR) else { return nil }
    return "/dev/" + String(cString: name)
}
func pids(_ list: (UnsafeMutableRawPointer?, Int32) -> Int32) -> [Int32] {
    var all = [Int32](repeating: 0, count: 8192)
    let count = all.withUnsafeMutableBytes { list($0.baseAddress, Int32($0.count)) }
    return Array(all.prefix(Int(max(0, count)))).filter { $0 > 0 }
}
func children(_ pid: Int32) -> [(name: String, start: Date)] {
    pids { proc_listchildpids(pid, $0, $1) }.compactMap { kid in info(kid).map { (name(kid), Date(timeIntervalSince1970: Double($0.pbi_start_tvsec) + Double($0.pbi_start_tvusec) / 1e6)) } }
}
func folder(_ pid: Int32) -> String {
    var i = proc_vnodepathinfo()
    guard proc_pidinfo(pid, PROC_PIDVNODEPATHINFO, 0, &i, Int32(MemoryLayout<proc_vnodepathinfo>.size)) > 0 else { return "" }
    return withUnsafeBytes(of: i.pvi_cdir.vip_path) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
}
/// 终端里开着的 `codex`，不算后台服务。
func codexes() -> [(pid: Int32, folder: String)] {
    pids { proc_listallpids($0, $1) }.filter { name($0).contains("codex") && tty($0) != nil }.map { ($0, folder($0)) }
}
func app(over pid: Int32) -> NSRunningApplication? {
    var at = pid
    for _ in 0..<20 where at > 1 { if let found = NSRunningApplication(processIdentifier: at), found.activationPolicy == .regular { return found }; at = parent(at) }
    return nil
}

/// 会话露在哪：哪个应用，应用里标签的 tty；在 tmux 里的，还有是哪一格。
struct Spot {
    var app: NSRunningApplication?
    var line: String?
    var inside: (tool: String, socket: [String], pane: Pane)?
}
private func tmux(over pid: Int32) -> String? {
    var at = pid
    for _ in 0..<20 where at > 1 { if name(at).hasPrefix("tmux") { return path(at) }; at = parent(at) }
    return nil
}
func spot(_ one: Session) throws -> Spot {
    let line = tty(one.pid)
    guard let tool = tmux(over: one.pid) else { return Spot(app: app(over: one.pid), line: line) }
    let socket = one.note.tmux.isEmpty ? [] : ["-S", one.note.tmux]
    func ask(_ words: [String]) -> String { (try? run(tool, socket + words)).flatMap { $0.code == 0 ? $0.out : nil } ?? "" }
    guard let line, let pane = pane(ask(["list-panes", "-a", "-F", "#{pane_tty}\t#{pane_id}\t#{session_name}\t#{window_active}\t#{pane_active}"]), tty: line) else {
        throw Problem("它在 tmux 里，但找不到是哪一格，没有跳", "It’s in tmux, but its pane couldn’t be found, so nothing was switched")
    }
    guard let client = client(ask(["list-clients", "-F", "#{client_tty}\t#{client_pid}\t#{client_session}\t#{client_activity}"]), session: pane.session) else {
        throw Problem("它在 tmux 的“\(pane.session)”里，现在没有窗口连着。在终端里运行 tmux attach -t \(pane.session)", "It’s in the tmux session “\(pane.session)”, which no window is attached to. Run tmux attach -t \(pane.session) in a terminal")
    }
    return Spot(app: app(over: client.pid), line: client.tty, inside: (tool, socket, pane))
}

private let terminals = [
    "com.apple.Terminal": "tty of selected tab of front window",
    "com.googlecode.iterm2": "tty of current session of current window",
    "com.mitchellh.ghostty": "tty of focused terminal of selected tab of front window",
]
/// 不弹窗去问；用户还没准的，就当不知道。第一次准不准，在他自己点“回到终端”时系统会问。
private func mayAsk(_ id: String) -> Bool {
    let target = NSAppleEventDescriptor(bundleIdentifier: id)
    return AEDeterminePermissionToAutomateTarget(target.aeDesc, typeWildCard, typeWildCard, false) == noErr
}
/// `tab`：正看着它。`app`：应用在最前，是不是这个标签不知道。空的：没在看。
func watching(_ one: Session) -> String {
    guard let spot = try? spot(one), let app = spot.app, app.processIdentifier == NSWorkspace.shared.frontmostApplication?.processIdentifier else { return "" }
    if let inside = spot.inside, !inside.pane.shown { return "" }
    guard let id = app.bundleIdentifier, let ask = terminals[id], mayAsk(id), let now = try? script("tell application id \"\(id)\" to get \(ask)").stringValue else { return "app" }
    return now == spot.line ? "tab" : ""
}

/// 找到了就选中它并说 yes。tty 在一台电脑上不会重复，所以不会选错。
private func choose(_ id: String, _ line: String) -> String? {
    switch id {
    case "com.apple.Terminal": return "repeat with w in windows\nrepeat with t in tabs of w\nif tty of t is \"\(line)\" then\nset miniaturized of w to false\nset selected of t to true\nset index of w to 1\nactivate\nreturn \"yes\"\nend if\nend repeat\nend repeat"
    case "com.googlecode.iterm2": return "repeat with w in windows\nrepeat with t in tabs of w\nrepeat with s in sessions of t\nif tty of s is \"\(line)\" then\nselect w\nselect t\nselect s\nactivate\nreturn \"yes\"\nend if\nend repeat\nend repeat\nend repeat"
    case "com.mitchellh.ghostty": return "repeat with t in terminals\nif tty of t is \"\(line)\" then\nfocus t\nactivate\nreturn \"yes\"\nend if\nend repeat"
    default: return nil
    }
}
private func inside(_ app: NSRunningApplication, _ tool: String) -> String { (app.bundleURL?.path ?? "") + "/Contents/MacOS/" + tool }
/// WezTerm：按 tty 找格子。开着几个窗口时，它的命令行不一定把那个窗口叫到前面，所以只有一个窗口才算准。
private func wezterm(_ one: Session, _ app: NSRunningApplication, _ line: String) -> Bool {
    // 联系地址只能从环境变量给它
    let start = one.note.wezterm.isEmpty ? [] : ["WEZTERM_UNIX_SOCKET=\(one.note.wezterm)"]
    let tool = inside(app, "wezterm")
    guard let list = try? run("/usr/bin/env", start + [tool, "cli", "list", "--format", "json"]), let all = try? JSONSerialization.jsonObject(with: Data(list.out.utf8)) as? [[String: Any]],
          let id = weztermPane(all, tty: line), (try? run("/usr/bin/env", start + [tool, "cli", "activate-pane", "--pane-id", "\(id)"]))?.code == 0 else { return false }
    return Set(all.compactMap { $0["window_id"] as? Int }).count == 1
}
func weztermPane(_ all: [[String: Any]], tty: String) -> Int? { all.first { $0["tty_name"] as? String == tty }?["pane_id"] as? Int }
/// kitty：用户自己开了远程控制才行。格子里的进程要是会话的上级，才是它。
private func kitty(_ one: Session, _ app: NSRunningApplication) -> Bool {
    guard !one.note.kitty.isEmpty else { return false }
    let start = ["@", "--to", one.note.kitty]
    var (above, at): ([Int], Int32) = ([], one.pid)
    while at > 1, above.count < 20 { above.append(Int(at)); at = parent(at) }
    guard let list = try? run(inside(app, "kitten"), start + ["ls"]), let all = try? JSONSerialization.jsonObject(with: Data(list.out.utf8)) as? [[String: Any]], let id = kittyWindow(all, above: above) else { return false }
    return (try? run(inside(app, "kitten"), start + ["focus-window", "--match", "id:\(id)"]))?.code == 0
}
func kittyWindow(_ all: [[String: Any]], above: [Int]) -> Int? {
    let windows = all.flatMap { ($0["tabs"] as? [[String: Any]]) ?? [] }.flatMap { ($0["windows"] as? [[String: Any]]) ?? [] }
    return windows.first { ($0["pid"] as? Int).map(above.contains) ?? false }?["id"] as? Int
}

/// 回到那个终端。返回空的是正好到了那个标签；不然是要告诉用户的一句话。
func jump(_ one: Session) throws -> String {
    if one.lost { throw Problem("有几个 Codex 开在同一个文件夹里，或者它不在终端里，分不清是哪个，没有跳", "Several Codex sessions share this folder, or it isn’t in a terminal. It’s not clear which one, so nothing was switched") }
    let spot = try spot(one)
    guard let app = spot.app else {
        throw tty(one.pid) == nil ? Problem("这是后台会话，没有自己的窗口", "This is a background session without its own window") : Problem("找不到它在哪个窗口，可能在远程或别的终端工具里", "Couldn’t find its window. It may be on another machine or inside another terminal tool")
    }
    if let (tool, socket, pane) = spot.inside {
        try must(tool, socket + ["select-window", "-t", pane.id])
        try must(tool, socket + ["select-pane", "-t", pane.id])
    }
    let (id, line) = (app.bundleIdentifier ?? "", spot.line ?? "")
    var found = false
    if let how = choose(id, line) { found = try !line.isEmpty && Atlas.ask(id, how) == "yes" }
    else if id == "com.github.wez.wezterm" { found = wezterm(one, app, line) }
    else if id == "net.kovidgoyal.kitty" { found = spot.inside == nil && kitty(one, app) }
    if found { app.activate(); return "" }
    app.activate()
    let name = app.localizedName ?? ""
    return say("打开了 \(name)，但找不准是哪个标签，要自己找一下", "Opened \(name), but couldn’t tell which tab it is. You’ll need to find it")
}
private enum Atlas {
    /// 旧版 Ghostty 没有 tty，会出错，当没找到；没让控制的要说清楚去哪开。
    static func ask(_ id: String, _ how: String) throws -> String? {
        do { return try script("tell application id \"\(id)\"\n\(how)\nend tell").stringValue } catch let error as Problem where error.text.contains("System Settings") || error.text.contains("系统设置") { throw error } catch { return nil }
    }
}
