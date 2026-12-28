import AppKit

let events = dataFolder.appendingPathComponent("events")
let hook = dataFolder.appendingPathComponent("hook.sh")
let configs = ["claude": NSHomeDirectory() + "/.claude/settings.json", "codex": NSHomeDirectory() + "/.codex/hooks.json"]
/// 只取编号、文件夹、发生了什么，和是哪个进程；说了什么一个字都不留。
let body = #"""
#!/bin/sh
# Atlas：告诉 Atlas 这个 AI 会话在忙、在等你，还是做完了。不记内容，不影响它。
D=$(/bin/cat)
g() { printf %s "$D" | /usr/bin/plutil -extract "$1" raw -o - - 2>/dev/null; }
S=$(g session_id | /usr/bin/tr -cd 'A-Za-z0-9-')
[ -n "$S" ] || exit 0
F="$(/usr/bin/dirname "$0")/events"
[ -d "$F" ] || exit 0
E=$(g hook_event_name); W=$(g cwd); N=$(g notification_type)
printf '%s\n%s\n%s\n%s\n%s\n' "$1" "$E" "$N" "$PPID" "$W" > "$F/.$S.$$" && /bin/mv -f "$F/.$S.$$" "$F/$S"
exit 0
"""#

struct Session { var (id, who, state, folder, at, pid): (String, String, String, String, Date, Int32) }
func state(_ event: String, _ note: String) -> String {
    switch event {
    case "PermissionRequest", "Elicitation": return "waiting"
    case "Notification": return note == "permission_prompt" || note.hasPrefix("elicitation") ? "waiting" : "done"
    case "UserPromptSubmit", "PreToolUse", "PostToolUse": return "working"
    case "Stop", "StopFailure", "Interrupt": return "done"
    case "SessionEnd": return "gone"
    default: return "new"
    }
}
/// 钩子是会话的 shell 叫起来的，往上找到真正的那个进程。
func parent(_ pid: Int32) -> Int32 { info(pid).map { Int32($0.pbi_ppid) } ?? 0 }
func real(_ pid: Int32, _ who: String) -> Int32 {
    var at = pid
    for _ in 0..<6 where at > 1 {
        guard let i = info(at) else { return 0 }
        // 有自己终端、名字对得上的那个
        let name = withUnsafeBytes(of: i.pbi_name) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
        if name.contains(who) || path(at).contains(who) || name == "node" { return at }
        at = Int32(i.pbi_ppid)
    }
    return info(pid) == nil ? 0 : pid
}
func read() -> [Session] {
    ((try? FileManager.default.contentsOfDirectory(atPath: events.path)) ?? []).filter { !$0.hasPrefix(".") }.compactMap { id in
        let file = events.appendingPathComponent(id)
        guard let text = try? String(contentsOf: file, encoding: .utf8), let at = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date else { return nil }
        let lines = text.components(separatedBy: "\n")
        guard lines.count >= 5 else { return nil }
        let now = state(lines[1], lines[2])
        let pid = real(Int32(lines[3]) ?? 0, lines[0])
        // 会话结束了，或者进程没了
        if now == "gone" || pid == 0 { try? FileManager.default.removeItem(at: file); return nil }
        return Session(id: id, who: lines[0], state: now, folder: lines[4], at: at, pid: pid)
    }
}
func tty(_ pid: Int32) -> String? { (try? run("/bin/ps", ["-o", "tty=", "-p", "\(pid)"]))?.out.trimmingCharacters(in: .whitespacesAndNewlines) }
/// 回到那个终端。能找到标签的找到标签，不能的把应用叫到前面。
func jump(_ id: String) throws {
    guard let one = read().first(where: { $0.id == id }) else { throw Problem("这个会话已经结束了", "That session has ended") }
    var (at, app): (Int32, NSRunningApplication?) = (one.pid, nil)
    for _ in 0..<20 where at > 1 { if let found = NSRunningApplication(processIdentifier: at), found.activationPolicy == .regular { app = found; break }; at = parent(at) }
    guard let app else { throw Problem("找不到它在哪个窗口，可能在 tmux 或远程里", "Couldn’t find its window. It may be in tmux or on another machine") }
    let line = "/dev/" + (tty(one.pid) ?? "")
    if app.bundleIdentifier == "com.apple.Terminal" {
        _ = try? script("tell application \"Terminal\"\nrepeat with w in windows\nrepeat with t in tabs of w\nif tty of t is \"\(line)\" then\nset selected of t to true\nset index of w to 1\nend if\nend repeat\nend repeat\nend tell")
    } else if app.bundleIdentifier == "com.googlecode.iterm2" {
        _ = try? script("tell application \"iTerm2\"\nrepeat with w in windows\nrepeat with t in tabs of w\nrepeat with s in sessions of t\nif tty of s is \"\(line)\" then\nselect w\nselect t\nselect s\nend if\nend repeat\nend repeat\nend repeat\nend tell")
    }
    app.activate()
}
switch CommandLine.arguments.dropFirst().first {
case "read":
    // 没有文件是空的；读不了要说，不能当成空的
    let file = configs[CommandLine.arguments[2]]!
    if !FileManager.default.fileExists(atPath: file) { tell(["text": "", "home": FileManager.default.fileExists(atPath: (file as NSString).deletingLastPathComponent), "hook": hook.path]); exit(0) }
    do { tell(["text": try String(contentsOfFile: file, encoding: .utf8), "home": true, "hook": hook.path]); exit(0) } catch { give(up: explain(error)) }
case "write":
    // {was, now}：写之前再对一遍，这中间别人改过就不写
    do {
        let file = URL(fileURLWithPath: configs[CommandLine.arguments[2]]!).resolvingSymlinksInPath()
        guard let d = try JSONSerialization.jsonObject(with: given()) as? [String: String], let was = d["was"], let now = d["now"] else { throw Problem("没有给内容", "Nothing to write") }
        let have = FileManager.default.fileExists(atPath: file.path)
        guard have ? try String(contentsOf: file, encoding: .utf8) == was : was.isEmpty else { throw Problem("设置文件刚刚被改过，再试一次", "The settings file just changed. Try again") }
        try FileManager.default.createDirectory(at: events, withIntermediateDirectories: true)
        try Data(body.utf8).write(to: hook)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: hook.path)
        if have { try? FileManager.default.removeItem(at: dataFolder.appendingPathComponent("\(CommandLine.arguments[2]).json.bak")); try FileManager.default.copyItem(at: file, to: dataFolder.appendingPathComponent("\(CommandLine.arguments[2]).json.bak")) }
        let mode = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.posixPermissions]
        try Data(now.utf8).write(to: file, options: .atomic)
        if let mode { try FileManager.default.setAttributes([.posixPermissions: mode], ofItemAtPath: file.path) }
        tell(true)
        exit(0)
    } catch { give(up: explain(error)) }
case "jump":
    do { try jump(CommandLine.arguments[2]); usleep(200_000); tell(true); exit(0) } catch { give(up: explain(error)) }
case "script": print(body); exit(0)
default: break
}
try? FileManager.default.createDirectory(at: events, withIntermediateDirectories: true)
var last = Data()
func look() {
    let all = read().sorted { $0.at > $1.at }.map { one -> [String: Any] in
        // 在忙却很久没消息：可能在跑很长的命令，也可能停了，不猜
        let state = one.state == "working" && Date().timeIntervalSince(one.at) > 600 ? "unsure" : one.state
        return ["id": one.id, "who": one.who, "state": state, "folder": one.folder, "at": one.at.timeIntervalSince1970 * 1000]
    }
    guard let now = try? JSONSerialization.data(withJSONObject: all, options: .sortedKeys), now != last else { return }
    last = now
    tell(["sessions": all])
}
let fd = open(events.path, O_EVTONLY)
let watch = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: .write, queue: .main)
watch.setEventHandler(handler: look)
watch.resume()
Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in look() }
look()
listen { _ in }
stay()
