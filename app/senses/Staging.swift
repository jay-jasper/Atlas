// 演示时的样子：藏起桌面图标、打开勿扰，结束就还原。
// 先记下来再改：工具停了、这个程序崩了、断电了，都能照着记的还原。只还原我们改过的。
import AppKit

enum Staging {
    /// 真的去改系统的几下。自检时换成假的。
    struct Levers {
        var hidden: () -> Bool
        var hide: (Bool) -> Bool
        /// 有没有设好开、关勿扰的快捷指令。
        var ready: (Bool) -> Bool
        var focus: (Bool) -> Bool
    }
    static var levers = Levers(hidden: iconsHidden, hide: hideIcons, ready: { shortcut($0) != nil }, focus: { on in shortcut(on).map { (try? run("/usr/bin/shortcuts", ["run", $0]))?.code == 0 } ?? false })

    /// 改和还原都在这条线上，一件一件来。跑快捷指令要几秒，不能占着主线程。
    private static let queue = DispatchQueue(label: "staging")
    /// 正开着的：记在哪个文件，是哪件活。只在 `queue` 上用。
    private static var live: [String: Int] = [:]
    /// 这个程序被停掉、Atlas 退出时，还原完再走。
    private static let leaving: Void = onLeave { queue.sync { endAll() } }

    static func open(_ job: Job) throws {
        let note = URL(fileURLWithPath: try job.text("note"))
        let wants = { (name: String) in job.data[name] as? Bool == true }
        _ = leaving
        job.onStop = { queue.async { if live[note.path] == job.id { live[note.path] = nil; _ = restore(note) } } }
        queue.async {
            guard !job.stopped, live[note.path] ?? 0 < job.id else { return }
            live[note.path] = job.id
            job.say(begin(note, icons: wants("icons"), focus: wants("focus")))
        }
    }
    /// 还原，答没还原成的。
    static func close(_ job: Job) throws -> Any {
        let note = URL(fileURLWithPath: try job.text("note"))
        return queue.sync { live[note.path] = nil; return restore(note) }
    }
    /// 上次没来得及还原的。Atlas 一打开就叫，不用等工具。
    static func recover(_ job: Job) throws -> Any {
        let folder = URL(fileURLWithPath: try job.text("folder"))
        return queue.sync { notes(folder).filter { live[$0.path] == nil }.flatMap(restore) }
    }
    static func ready() -> Any { ["on": levers.ready(true), "off": levers.ready(false)] }
    private static func endAll() {
        live.keys.forEach { _ = restore(URL(fileURLWithPath: $0)) }
        live = [:]
    }

    /// 做成了哪些，没成哪些。能力程序重开以后会再走一遍，以前记着的仍然算我们改的。
    static func begin(_ note: URL, icons: Bool, focus: Bool) -> [String: [String]] {
        var (done, failed): ([String], [String]) = ([], [])
        var changed = read(note)
        /// 记不下来就不改。
        let change = { (name: String, turn: () -> Bool) in
            changed.insert(name)
            guard (try? write(note, changed)) != nil else { return failed.append(name) }
            turn() ? done.append(name) : failed.append(name)
        }
        if icons {
            // 别的工具藏的，也算上自己：先结束的那个不能把它放回来
            if levers.hidden(), !changed.contains("icons"), !others(note).contains("icons") { done.append("iconsAlready") } else { change("icons") { levers.hidden() || levers.hide(true) } }
        }
        if focus {
            if !levers.ready(true) || !levers.ready(false) { failed.append("focusSetup") } else if changed.contains("focus") { done.append("focus") } else { change("focus") { levers.focus(true) } }
        }
        return ["done": done, "failed": failed]
    }
    static func restore(_ note: URL) -> [String] {
        let (changed, still) = (read(note), others(note))
        var failed: [String] = []
        if changed.contains("icons"), !still.contains("icons"), !levers.hide(false) { failed.append("icons") }
        if changed.contains("focus"), !still.contains("focus"), !levers.focus(false) { failed.append("focus") }
        try? FileManager.default.removeItem(at: note)
        return failed
    }

    private static func read(_ note: URL) -> Set<String> { Set((try? JSONDecoder().decode([String].self, from: Data(contentsOf: note))) ?? []) }
    private static func notes(_ folder: URL) -> [URL] { ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []).filter { $0.hasSuffix(".json") }.map(folder.appendingPathComponent) }
    private static func others(_ note: URL) -> Set<String> { notes(note.deletingLastPathComponent()).filter { $0.lastPathComponent != note.lastPathComponent }.reduce(into: []) { $0.formUnion(read($1)) } }
    /// 真的落到硬盘上才算记下，断电也在。
    private static func write(_ note: URL, _ changed: Set<String>) throws {
        let folder = note.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let draft = note.appendingPathExtension("new")
        try JSONEncoder().encode(changed.sorted()).write(to: draft)
        for (path, then) in [(draft, { rename(draft.path, note.path) == 0 }), (folder, { true })] {
            let file = Darwin.open(path.path, O_RDONLY)
            defer { Darwin.close(file) }
            guard file >= 0, fcntl(file, F_FULLFSYNC) == 0 || fsync(file) == 0, then() else { throw Trouble("failed:write") }
        }
    }
}

private let manager = "com.apple.WindowManager" as CFString
private func iconsHidden() -> Bool { CFPreferencesAppSynchronize(manager); return CFPreferencesCopyAppValue("StandardHideDesktopIcons" as CFString, manager) as? Bool ?? false }
private func hideIcons(_ on: Bool) -> Bool {
    CFPreferencesSetAppValue("StandardHideDesktopIcons" as CFString, on as CFBoolean, manager)
    CFPreferencesAppSynchronize(manager)
    return iconsHidden() == on
}
/// 系统不让程序直接开关勿扰，要用户自己建两个快捷指令。名字写死，工具不能叫别的。
private func shortcut(_ on: Bool) -> String? {
    guard let all = try? run("/usr/bin/shortcuts", ["list"]), all.code == 0 else { return nil }
    let names = Set(all.out.split(separator: "\n").map(String.init))
    return (on ? ["Atlas 勿扰开", "Atlas Focus On"] : ["Atlas 勿扰关", "Atlas Focus Off"]).first { names.contains($0) }
}
