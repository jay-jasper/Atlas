// 哪些进程不给动，和“让它慢点”。界面上不给按钮，这里再拦一次。
import AppKit

/// 这个进程是替哪个应用干活的。浏览器的网页进程由系统启动，光看上一级找不到，要问系统。
let responsible = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid").map { unsafeBitCast($0, to: (@convention(c) (pid_t) -> pid_t).self) }
/// 自己和上面每一级：Atlas 就在里面，结束哪一个，监控自己都会没了。
let family: Set<Int32> = {
    var (all, next) = (Set<Int32>(), getpid())
    while next > 1, all.insert(next).inserted { next = Int32(info(next)?.pbi_ppid ?? 0) }
    return all
}()
/// 系统自己的程序。系统带的应用（备忘录、邮件）不在这几个地方，用户可以退。
func systemPath(_ path: String) -> Bool {
    let short = path.replacingOccurrences(of: "/System/Volumes/Preboot/Cryptexes/OS", with: "")
    return ["/System/Library/", "/usr/libexec/", "/usr/sbin/", "/sbin/"].contains(where: short.hasPrefix)
}
/// `app` 是它替哪个应用干活，没有就是 0。网页进程放在系统的文件夹里，所以有应用的看应用。
func guarded(_ pid: Int32, app: Int32) -> Bool {
    let boss = app > 0 ? app : pid
    return pid <= 1 || family.contains(pid) || family.contains(boss) || family.contains(responsible?(pid) ?? 0) || systemPath(path(boss))
}
func mayTouch(_ args: [String]) throws {
    guard let pid = args.first.flatMap({ Int32($0) }), args.count >= 2, started(pid) == args[1] else { return } // 已经没了的，后面自己会说
    guard !guarded(pid, app: owner(pid)?.processIdentifier ?? 0) else { throw Problem("这是系统或 Atlas 自己的，不能动", "This belongs to macOS or Atlas, so it’s left alone") }
}
/// 放到后台那一档，或者放回来。参数是 `on` 或 `off`，后面是一对对的编号和启动时间。返回动了几个。
func slow(_ args: [String]) throws -> Int {
    var done = 0
    for n in stride(from: 1, to: args.count - 1, by: 2) {
        guard let pid = Int32(args[n]), started(pid) == args[n + 1] else { continue }
        if args[0] == "on" { try mayTouch([args[n], args[n + 1]]) }
        if setpriority(PRIO_DARWIN_PROCESS, id_t(pid), args[0] == "on" ? PRIO_DARWIN_BG : 0) == 0 { done += 1 }
    }
    return done
}
/// 在访达里显示：是应用就显示应用，不是就显示那个程序。
func reveal(_ args: [String]) throws -> Bool {
    guard let pid = args.first.flatMap({ Int32($0) }) else { return false }
    let place = NSRunningApplication(processIdentifier: pid)?.bundleURL ?? (path(pid).isEmpty ? nil : URL(fileURLWithPath: path(pid)))
    guard let place else { throw Problem("它已经不在了", "It’s no longer running") }
    NSWorkspace.shared.activateFileViewerSelecting([place])
    return true
}

/// 自检：只动自己启动的一个空转程序。返回没对上的几条。
func check() throws -> [String] {
    var wrong: [String] = []
    func expect(_ what: String, _ ok: Bool) { if !ok { wrong.append(what) } }
    expect("自己和上一级不给动", guarded(getpid(), app: 0) && guarded(getppid(), app: 0) && guarded(1, app: 0))
    for path in ["/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder", "/usr/libexec/x", "/System/Volumes/Preboot/Cryptexes/OS/System/Library/Frameworks/x"] { expect("系统的：\(path)", systemPath(path)) }
    for path in ["/System/Applications/Notes.app/Contents/MacOS/Notes", "/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/x", "/Applications/A.app/x", "/usr/bin/x"] { expect("不是系统的：\(path)", !systemPath(path)) }
    let finder = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first?.processIdentifier ?? 1
    expect("访达不给动", guarded(finder, app: finder))
    let mine = Process()
    mine.executableURL = URL(fileURLWithPath: "/bin/sleep")
    mine.arguments = ["30"]
    try mine.run()
    let pid = mine.processIdentifier
    let name = [String(pid), started(pid)]
    // 自己启动的归自己这一家，所以该拦；换启动时间就是别人了
    expect("自己启动的也归 Atlas", guarded(pid, app: 0) || responsible == nil)
    expect("编号给了别的程序就不动", try slow(["on", name[0], "0"]) == 0)
    expect("放回来不拦", try slow(["off"] + name) == 1)
    expect("系统进程的放不慢", setpriority(PRIO_DARWIN_PROCESS, 1, PRIO_DARWIN_BG) != 0)
    mine.terminate()
    mine.waitUntilExit()
    return wrong
}
