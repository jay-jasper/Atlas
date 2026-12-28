// 进程：是谁、什么时候启动的、温和地结束。
import AppKit

func info(_ pid: Int32) -> proc_bsdinfo? {
    var info = proc_bsdinfo()
    return proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, Int32(MemoryLayout<proc_bsdinfo>.size)) > 0 ? info : nil
}
/// 什么时候启动的。编号会给别的程序重用，两个一起才认得准。
func started(_ pid: Int32) -> String { info(pid).map { "\($0.pbi_start_tvsec).\($0.pbi_start_tvusec)" } ?? "" }
func path(_ pid: Int32) -> String {
    var path = [CChar](repeating: 0, count: Int(MAXPATHLEN) * 4)
    return proc_pidpath(pid, &path, UInt32(path.count)) > 0 ? String(cString: path) : ""
}
/// 它自己或者哪一级上面是个应用。
func owner(_ pid: Int32) -> NSRunningApplication? {
    var next = pid
    for _ in 0..<12 {
        if let app = NSRunningApplication(processIdentifier: next), app.bundleURL?.pathExtension == "app" { return app }
        guard let parent = info(next)?.pbi_ppid, parent > 1 else { return nil }
        next = Int32(parent)
    }
    return nil
}
/// 参数是编号、启动时间，和可能有的 `force`。先客气地说，最多等三秒；还在就返回 `false`。
func end(_ args: [String]) throws -> Bool {
    guard args.count >= 2, let pid = Int32(args[0]), pid > 1, !args[1].isEmpty else { throw Problem("没有这个进程", "No such process") }
    guard started(pid) == args[1] else { return true } // 已经没了，或者编号给了别的程序
    guard kill(pid, args.last == "force" ? SIGKILL : SIGTERM) == 0 else {
        if errno == ESRCH { return true }
        throw Problem("这是别的用户或系统的进程，不能结束", "This process belongs to another user or the system")
    }
    for _ in 0..<60 {
        if started(pid) != args[1] { return true }
        usleep(50_000)
    }
    return false
}
