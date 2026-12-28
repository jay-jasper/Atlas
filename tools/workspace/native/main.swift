import AppKit

extension NSScreen {
    /// 拔了再插也不变的编号。
    var uuid: String { CGDisplayCreateUUIDFromDisplayID(id).map { CFUUIDCreateString(nil, $0.takeRetainedValue()) as String } ?? "\(id)" }
}
/// 现在接着哪几块屏幕。
func displays() -> String { NSScreen.screens.map(\.uuid).sorted().joined(separator: "+") }

/// 位置按占所在屏幕的比例记，换了分辨率也放得对。
func snapshot() -> [[String: Any]] {
    allWindows().filter { !$0.minimized }.compactMap { window in
        let frame = flip(window.frame)
        guard let screen = NSScreen.screens.max(by: { $0.frame.intersection(frame).area < $1.frame.intersection(frame).area }), let app = window.app.bundleIdentifier else { return nil }
        let area = screen.visibleFrame
        return ["app": app, "name": window.app.localizedName ?? app, "title": window.title, "screen": screen.uuid,
                "frame": [(frame.minX - area.minX) / area.width, (area.maxY - frame.maxY) / area.height, frame.width / area.width, frame.height / area.height]]
    }
}
extension CGRect { var area: CGFloat { isNull ? 0 : width * height } }

/// 还原。`launch` 是没开的应用也打开。每个窗口都说成没成、为什么。
func restore(_ saved: [[String: Any]], launch: Bool) -> [[String: Any]] {
    var results: [[String: Any]] = []
    let groups = Dictionary(grouping: saved) { $0["app"] as? String ?? "" }
    let running = { (id: String) in NSRunningApplication.runningApplications(withBundleIdentifier: id).first }
    var opened = Set<String>()
    if launch {
        for id in groups.keys where running(id) == nil {
            guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else { continue }
            let quiet = NSWorkspace.OpenConfiguration()
            quiet.activates = false
            NSWorkspace.shared.openApplication(at: url, configuration: quiet)
            opened.insert(id)
        }
    }
    for (id, wanted) in groups {
        let name = wanted[0]["name"] as? String ?? id
        // 刚打开的应用等它出窗口，最多 15 秒
        let end = Date().addingTimeInterval(opened.contains(id) ? 15 : 0)
        var open = running(id).map(windows) ?? []
        while open.isEmpty, Date() < end {
            Thread.sleep(forTimeInterval: 0.3)
            open = running(id).map(windows) ?? []
        }
        guard running(id) != nil else {
            if launch || NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) == nil { results.append(["name": name, "why": launch ? say("没能打开", "couldn’t open") : say("没有安装", "not installed")]) }
            continue
        }
        // 先按标题配，剩下的按顺序配
        var pairs: [([String: Any], AppWindow)] = []
        var left = wanted
        for one in wanted {
            guard let title = one["title"] as? String, let n = open.firstIndex(where: { $0.title == title }) else { continue }
            pairs.append((one, open.remove(at: n)))
            left.removeAll { ($0 as NSDictionary) === (one as NSDictionary) || ($0 as NSDictionary).isEqual(to: one) }
        }
        for one in left {
            guard !open.isEmpty else {
                results.append(["name": name, "title": one["title"] ?? "", "why": say("这个窗口没开", "that window isn’t open")])
                continue
            }
            pairs.append((one, open.removeFirst()))
        }
        for (one, window) in pairs {
            guard let f = one["frame"] as? [Double], f.count == 4 else { continue }
            let screen = NSScreen.screens.first { $0.uuid == one["screen"] as? String } ?? NSScreen.screens[0]
            let area = screen.visibleFrame
            let to = CGRect(x: area.minX + f[0] * area.width, y: area.maxY - (f[1] + f[3]) * area.height, width: f[2] * area.width, height: f[3] * area.height)
            if window.minimized { window.element.set(kAXMinimizedAttribute, kCFBooleanFalse) }
            window.element.frame = flip(to)
            let now = window.element.frame.map(flip) ?? .null
            let close = abs(now.minX - to.minX) < 30 && abs(now.maxY - to.maxY) < 30
            results.append(close ? ["name": name, "title": window.title] : ["name": name, "title": window.title, "why": say("它不让移动", "it refused to move")])
        }
    }
    return results
}
if CommandLine.arguments.dropFirst().first != "stay" {
    once([
        "save": { _ in try needAccess(); return ["displays": displays(), "windows": snapshot()] },
        "restore": { _ in
            try needAccess()
            let saved = try JSONSerialization.jsonObject(with: given()) as? [[String: Any]] ?? []
            return restore(saved, launch: true)
        },
    ])
}
// 每种显示器组合，平时记着窗口在哪；组合变了，就请工具把那一套拿来
var key = displays()
var settling: DispatchWorkItem?
func record() {
    guard AXIsProcessTrusted(), settling == nil, key == displays() else { return }
    DispatchQueue.global(qos: .utility).async {
        let now = snapshot()
        DispatchQueue.main.async { if !now.isEmpty, settling == nil { tell(["displays": key, "windows": now]) } }
    }
}
NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in
    settling?.cancel()
    let job = DispatchWorkItem {
        settling = nil
        guard displays() != key else { return }
        key = displays()
        tell(["changed": key])
    }
    settling = job
    DispatchQueue.main.asyncAfter(deadline: .now() + 2, execute: job) // 插上显示器时会连着变好几次
}
Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { _ in record() }
listen { message in
    guard let saved = message["restore"] as? [[String: Any]] else { return }
    DispatchQueue.global(qos: .userInitiated).async { tell(["restored": restore(saved, launch: false).count { $0["why"] == nil }]) }
}
stay()
