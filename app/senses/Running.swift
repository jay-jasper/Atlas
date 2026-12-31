// 开着的应用：有哪些、谁在最前、开了和退了。
import AppKit

func about(_ app: NSRunningApplication, side: CGFloat = 0) -> [String: Any] {
    var one: [String: Any] = ["pid": app.processIdentifier, "id": app.bundleIdentifier ?? "", "name": app.localizedName ?? "", "path": app.bundleURL?.path ?? "", "hidden": app.isHidden, "front": app.isActive]
    if side > 0 { one["icon"] = picture(app.icon, side) ?? "" }
    return one
}
/// 能请它退出的：用户自己开着的，不算访达和 Atlas。
func quittable() -> [NSRunningApplication] {
    let atlas = getppid()
    return NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && $0.bundleIdentifier != "com.apple.finder" && $0.processIdentifier != atlas }
}
/// 有窗口的应用；`all` 连菜单栏里的也算，`mayQuit` 只要能请它退出的，按名字排。
func running(_ job: Job) throws -> Any {
    let (all, side) = (job.data["all"] as? Bool ?? false, min(job.data["icons"] as? Double ?? 0, 256))
    if job.data["mayQuit"] as? Bool == true { return quittable().sorted { ($0.localizedName ?? "").localizedStandardCompare($1.localizedName ?? "") == .orderedAscending }.map { about($0, side: side) } }
    return NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular || all && $0.activationPolicy == .accessory && $0.bundleURL?.pathExtension == "app" }.map { about($0, side: side) }
}
/// 说一句 `{what: "front" | "opened" | "quit", app}`。
let appChanges = Source { source in
    let center = NSWorkspace.shared.notificationCenter
    let kinds: [(NSNotification.Name, String)] = [(NSWorkspace.didActivateApplicationNotification, "front"), (NSWorkspace.didLaunchApplicationNotification, "opened"), (NSWorkspace.didTerminateApplicationNotification, "quit")]
    let front = { NSWorkspace.shared.frontmostApplication.map { ["what": "front", "app": about($0)] as [String: Any] } }
    let all = kinds.map { name, what in
        center.addObserver(forName: name, object: nil, queue: .main) { note in
            guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
            source.say(["what": what, "app": about(app)], keep: front())
        }
    }
    DispatchQueue.main.async { if let now = front() { source.say(now) } }
    return { all.forEach(center.removeObserver) }
}
/// 除了最前面的，都藏起来。
func hideOthers() -> Any? {
    let front = NSWorkspace.shared.frontmostApplication
    for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular && app != front { app.hide() }
    return nil
}
/// 请它退出；`force` 是强制。退了没有，最多等五秒。`apps` 是一次请几个，返回还没退的。
func quit(_ job: Job) throws -> Any {
    if let wanted = job.data["apps"] as? [[String: Any]] {
        // 进程号会给别的程序重用，加上应用的编号才认得准
        let keys = Set(wanted.map { "\($0["pid"] as? Int ?? 0)/\($0["id"] as? String ?? "")" })
        let all = quittable().filter { keys.contains("\($0.processIdentifier)/\($0.bundleIdentifier ?? "")") }
        return leave(all, job).map { about($0) }
    }
    let id = try job.text("id")
    guard id != "com.apple.finder" else { throw Trouble("denied:system") }
    let all = NSRunningApplication.runningApplications(withBundleIdentifier: id).filter { $0.processIdentifier != getppid() }
    return leave(all, job).isEmpty
}
/// 返回还没退的。
private func leave(_ all: [NSRunningApplication], _ job: Job) -> [NSRunningApplication] {
    let force = job.data["force"] as? Bool ?? false
    all.forEach { _ = force ? $0.forceTerminate() : $0.terminate() }
    for _ in 0..<50 where !job.stopped && all.contains(where: { !$0.isTerminated }) { usleep(100_000) }
    return all.filter { !$0.isTerminated }
}
