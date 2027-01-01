// 截屏、录屏拍哪里：一块屏幕、屏幕上的一块、一个窗口；哪些窗口不拍进去也在这里定。
// 坐标都和 `windows.list` 一样：单位是点，主屏左上角是 0,0。受保护的画面（例如付费影片）系统给的就是黑的，这是正常的。
import AppKit
import ScreenCaptureKit

/// 屏幕前面的一个窗口。
struct SeenWindow {
    enum Whose { case others, atlas, helper }
    var (id, pid, layer, box): (CGWindowID, pid_t, Int, CGRect)
    var title = ""
    /// 它自己说了不让别人拍。
    var secret = false
    var whose = Whose.others
    /// 在程序坞里有图标的普通应用。
    var plain = true

    /// 不拍进去的：Atlas 自己的窗口，和 Atlas 替工具开的提示、提词、参考框、刘海岛。
    /// 屏幕画笔、光圈、按键显示是给看的人看的，照样拍。
    var hides: Bool {
        switch whose {
        case .others: return false
        case .atlas: return true
        case .helper: return secret || title.hasPrefix("Atlas ") && title != ClickRings.title || layer == NSWindow.Level.mainMenu.rawValue + 2
        }
    }
}
/// 现在屏幕上的窗口，前面的在前。
func seenWindows() -> [SeenWindow] {
    let (me, boss) = (path(getpid()), getppid())
    var known: [pid_t: (SeenWindow.Whose, Bool)] = [:]
    let about = { (pid: pid_t) -> (SeenWindow.Whose, Bool) in
        if let old = known[pid] { return old }
        // 别的工具、别的活各有各的 `atlas-senses`，认程序不认编号
        let whose: SeenWindow.Whose = pid == boss ? .atlas : pid == getpid() || path(pid) == me ? .helper : .others
        known[pid] = (whose, NSRunningApplication(processIdentifier: pid)?.activationPolicy == .regular)
        return known[pid]!
    }
    return (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []).compactMap { one in
        guard let id = one[kCGWindowNumber as String] as? CGWindowID, let pid = one[kCGWindowOwnerPID as String] as? pid_t, one[kCGWindowAlpha as String] as? Double ?? 1 > 0,
              let place = one[kCGWindowBounds as String] as? NSDictionary, let box = CGRect(dictionaryRepresentation: place) else { return nil }
        let (whose, plain) = about(pid)
        return SeenWindow(id: id, pid: pid, layer: one[kCGWindowLayer as String] as? Int ?? 0, box: box, title: one[kCGWindowName as String] as? String ?? "", secret: one[kCGWindowSharingState as String] as? Int == 0, whose: whose, plain: plain)
    }
}

/// 一块屏幕。`key` 拔了再插也不变，和 `windows.screens` 的 `id` 一样。
struct ScreenRoom: Equatable {
    var (id, key, frame, scale): (CGDirectDisplayID, String, CGRect, CGFloat)
    static func == (a: ScreenRoom, b: ScreenRoom) -> Bool { a.id == b.id }
    /// 只在主线程上问。
    static var all: [ScreenRoom] {
        NSScreen.screens.map { screen in
            let key = CGDisplayCreateUUIDFromDisplayID(screen.id).flatMap { CFUUIDCreateString(nil, $0.takeRetainedValue()) as String? }
            return ScreenRoom(id: screen.id, key: key ?? "\(screen.id)", frame: flip(screen.frame), scale: screen.backingScaleFactor)
        }
    }
    var screen: NSScreen? { NSScreen.screens.first { $0.id == id } }
}

/// 定下来要拍的。
struct ScreenAim {
    enum What: Equatable { case screen, front, window(CGWindowID), area(CGRect) }
    var room: ScreenRoom
    /// 在整个桌面的哪里。
    var area: CGRect
    /// 只拍这一个窗口，挡住它的不进来。
    var window: CGWindowID?

    static func what(_ said: Any?) throws -> What {
        if let word = said as? String { if word == "screen" { return .screen }; if word == "front" { return .front } }
        if let one = said as? [String: Any] {
            if let id = one["window"] as? Int, let id = CGWindowID(exactly: id) { return .window(id) }
            if let a = one["area"] as? [String: Any] {
                let all = ["x", "y", "width", "height"].compactMap { (a[$0] as? NSNumber)?.doubleValue }
                if all.count == 4, all.allSatisfy(\.isFinite), all[2] > 0, all[3] > 0 { return .area(CGRect(x: all[0], y: all[1], width: all[2], height: all[3])) }
            }
        }
        throw Trouble("failed:what")
    }
    /// 不问系统，自检也用它。`mouse` 是指针在哪。
    static func find(_ what: What, display: String?, rooms: [ScreenRoom], windows: [SeenWindow], mouse: CGPoint) throws -> ScreenAim {
        let most = { (box: CGRect) in rooms.max { shared($0.frame, box) < shared($1.frame, box) }.flatMap { shared($0.frame, box) > 0 ? $0 : nil } }
        switch what {
        case .screen:
            if let display {
                guard let room = rooms.first(where: { $0.key == display }) else { throw Trouble("gone:display") }
                return ScreenAim(room: room, area: room.frame)
            }
            guard let room = rooms.first(where: { $0.frame.contains(mouse) }) ?? rooms.first else { throw Trouble("gone:display") }
            return ScreenAim(room: room, area: room.frame)
        case .area(let box):
            guard let room = most(box) else { throw Trouble("gone:display") }
            return ScreenAim(room: room, area: box.intersection(room.frame))
        case .front, .window:
            let one = windows.first { one in
                if case .window(let id) = what { return one.id == id && one.whose == .others }
                // 太小的是应用自己的小零件
                return one.whose == .others && one.layer == 0 && one.plain && one.box.width > 60 && one.box.height > 60
            }
            guard let one, let room = most(one.box) ?? rooms.first else { throw Trouble("gone:window") }
            return ScreenAim(room: room, area: one.box, window: one.id)
        }
    }
    /// 照工具说的找。只在主线程上叫。
    static func find(_ job: Job) throws -> ScreenAim {
        try find(what(job.data["what"]), display: job.data["display"] as? String, rooms: ScreenRoom.all, windows: seenWindows(), mouse: flip(CGRect(origin: NSEvent.mouseLocation, size: .zero)).origin)
    }
    private static func shared(_ a: CGRect, _ b: CGRect) -> CGFloat { let both = a.intersection(b); return both.isNull ? 0 : both.width * both.height }

    /// 交给系统的单子，和没拍进去的窗口。
    func filter() async throws -> (SCContentFilter, Set<CGWindowID>) {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        if let window {
            guard let one = content.windows.first(where: { $0.windowID == window }) else { throw Trouble("gone:window") }
            return (SCContentFilter(desktopIndependentWindow: one), [])
        }
        guard let display = content.displays.first(where: { $0.displayID == room.id }) else { throw Trouble("gone:display") }
        let hidden = Set(seenWindows().filter(\.hides).map(\.id))
        let out = content.windows.filter { hidden.contains($0.windowID) }
        return (SCContentFilter(display: display, excludingWindows: out), Set(out.map(\.windowID)))
    }
    /// 拍屏幕上的一块时，是这块屏上的哪里。
    var inside: CGRect { area.offsetBy(dx: -room.frame.minX, dy: -room.frame.minY) }
}
/// 没有录屏权限就请系统问一次；还没有就抛，和 `screen.pick` 一样。
func needScreenAccess() throws {
    guard CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() else { throw Trouble("system:screen") }
}
/// 系统拍屏幕时报的错，换成代号。
func screenCode(_ error: Error) -> String {
    let ns = error as NSError
    guard ns.domain == SCStreamErrorDomain else { return codeOf(error) }
    return ns.code == SCStreamError.Code.userDeclined.rawValue ? "system:screen" : "failed:said \(ns.localizedDescription)"
}

/// 拍一张。受保护的画面是黑的。
func takeShot(_ job: Job) throws -> Any? {
    try needScreenAccess()
    let aim = try DispatchQueue.main.sync { try ScreenAim.find(job) }
    let (cursor, clear) = (job.data["cursor"] as? Bool ?? false, job.data["clear"] as? Bool ?? true)
    let (image, scale): (CGImage, CGFloat)
    do {
        (image, scale) = try wait {
            let (filter, _) = try await aim.filter()
            let wanted = SCStreamConfiguration()
            var scale = aim.room.scale
            if aim.window != nil {
                scale = CGFloat(filter.pointPixelScale)
                (wanted.width, wanted.height) = (Int(filter.contentRect.width * scale), Int(filter.contentRect.height * scale))
                (wanted.ignoreShadowsSingleWindow, wanted.shouldBeOpaque) = (true, !clear)
            } else {
                wanted.sourceRect = aim.inside
                (wanted.width, wanted.height) = (max(1, Int(aim.area.width * scale)), max(1, Int(aim.area.height * scale)))
            }
            wanted.showsCursor = cursor
            return (try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: wanted), scale)
        }
    } catch { throw Trouble(screenCode(error)) }
    return try hold(image, job, dpi: 72 * scale)
}
