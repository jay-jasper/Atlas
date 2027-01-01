import AppKit
import ScreenCaptureKit

let arguments = Array(CommandLine.arguments.dropFirst())
let mode = arguments.first ?? "area"
/// 工具给的：用户的设置，能去哪些地方，要改的图。
let options = arguments.count > 1 ? (try? JSONSerialization.jsonObject(with: Data(arguments[1].utf8)) as? [String: Any]) ?? [:] : [:]
follow(options)
if mode == "folder" { exit(0) } // 换了文件夹，记下来给别的工具看就行
Editor.allow = Set((options["goals"] as? String ?? "cs").map(String.init))
Editor.single = mode == "window"
Editor.twins = twins
Editor.preset = goals.first { $0.key == options["goal"] as? String }
Editor.quick = options["quick"] as? Bool ?? false
if let tools = options["tools"] as? String { Bar.tools = tools }
if let front = options["front"] as? String { Bar.front = front }
/// 框过的地方，新的在前。
let regionFile = dataFolder.appendingPathComponent("regions.json")
let regions = ((try? Data(contentsOf: regionFile)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [[Double]] } ?? []).filter { $0.count == 4 }.map { CGRect(x: $0[0], y: $0[1], width: $0[2], height: $0[3]) }
func onScreen(_ r: CGRect) -> NSScreen? { NSScreen.screens.first { CGDisplayBounds($0.id).contains(CGPoint(x: r.midX, y: r.midY)) } }

/// `layer` 是 0 的才是平常的窗口，菜单和弹出来的在上面。
struct Open { var box: CGRect, id: CGWindowID, layer: Int, pid: pid_t = 0, app = "" }
/// 屏幕前面的窗口，左上角起算，前面的在前。`own` 是我们自己别的窗口，例如角上的卡片：不吸附，也不拍进去。
func openWindows() -> (open: [Open], own: [CGWindowID]) {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    var paths: [pid_t: Bool] = [:]
    let ours = { (pid: pid_t) -> Bool in
        if let known = paths[pid] { return known }
        let same = NSRunningApplication(processIdentifier: pid)?.executableURL?.resolvingSymlinksInPath() == Bundle.main.executableURL?.resolvingSymlinksInPath()
        paths[pid] = same
        return same
    }
    var (open, own): ([Open], [CGWindowID]) = ([], [])
    for one in list {
        guard let b = one[kCGWindowBounds as String] as? [String: CGFloat], let id = one[kCGWindowNumber as String] as? CGWindowID, let pid = one[kCGWindowOwnerPID as String] as? pid_t else { continue }
        if ours(pid) { own.append(id); continue }
        guard one[kCGWindowAlpha as String] as? Double ?? 0 > 0.05, one[kCGWindowLayer as String] as? Int ?? 0 < 1000, !["Dock", "Window Server"].contains(one[kCGWindowOwnerName as String] as? String ?? "") else { continue }
        let box = CGRect(x: b["X"]!, y: b["Y"]!, width: b["Width"]!, height: b["Height"]!)
        if box.width > 40, box.height > 24 { open.append(Open(box: box, id: id, layer: one[kCGWindowLayer as String] as? Int ?? 0, pid: pid, app: one[kCGWindowOwnerName as String] as? String ?? "")) }
    }
    return (open, own)
}
/// 被别的窗口压着的。上面是它自己弹出来的菜单时不算：单独拍就没有菜单了。
func coveredOnes(_ open: [Open]) -> Set<CGWindowID> {
    Set(open.enumerated().compactMap { n, one -> CGWindowID? in
        let above = open[..<n].filter { let both = $0.box.intersection(one.box); return both.width > 8 && both.height > 8 }
        return one.layer == 0 && !above.isEmpty && above.allSatisfy { $0.layer == 0 } ? one.id : nil
    })
}
/// 单独拍一个窗口，挡住它的不进来。`clear` 是窗口外面留透明，不然垫白。
func grab(_ id: CGWindowID, clear: Bool) async -> CGImage? {
    guard let window = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true).windows.first(where: { $0.windowID == id }) else { return nil }
    let filter = SCContentFilter(desktopIndependentWindow: window)
    let wanted = SCStreamConfiguration()
    (wanted.width, wanted.height) = (Int(filter.contentRect.width * CGFloat(filter.pointPixelScale)), Int(filter.contentRect.height * CGFloat(filter.pointPixelScale)))
    (wanted.showsCursor, wanted.ignoreShadowsSingleWindow, wanted.shouldBeOpaque) = (false, true, !clear)
    return try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: wanted)
}
/// 打码：图直接拿来用，不写成文件。
func cover(_ image: CGImage, _ scale: CGFloat, _ frame: CGRect?) {
    redact(image, scale, frame, faces: options["faces"] as? Bool ?? true) { covered, to in
        do {
            let made = try put(covered, scale, to)
            if to == "c" { try copyShot(covered, scale: scale, file: made.url) }
            report(to, made, frame ?? .zero, more: ["said": to == "c" ? say("打码后的图片已复制", "Copied the redacted image") : say("打码后的图片已保存", "Saved the redacted image")])
        } catch { give(up: explain(error)) }
    }
}
/// 收尾：存、复制、认字、打码，或者交给工具转给别人。
/// 截的是哪个应用：框中间最上面那个窗口。
var shownApps: [Open] = []
func appAt(_ frame: CGRect) -> String { shownApps.first { $0.layer == 0 && $0.box.contains(CGPoint(x: frame.midX, y: frame.midY)) }?.app ?? "" }
/// 问存到哪。不存了就回到刚才的样子。
func choose() -> URL? {
    windows.forEach { $0.orderOut(nil) }
    let panel = NSSavePanel()
    (panel.nameFieldStringValue, panel.isExtensionHidden, panel.canCreateDirectories) = (suggested(), false, true)
    panel.allowedContentTypes = [formats[shotType] ?? .png] + formats.values.filter { $0 != formats[shotType] }
    NSApp.activate(ignoringOtherApps: true)
    if panel.runModal() == .OK, let url = panel.url { return url }
    windows.forEach { $0.orderFrontRegardless() }
    Editor.all.first { $0.chosen != nil }?.focus()
    return nil
}
func finish(_ to: String, _ image: CGImage, _ scale: CGFloat, _ frame: CGRect, _ layers: Layers?) {
    var picked: URL?
    if to == "e" {
        picked = choose()
        if picked == nil { return }
    }
    windows.forEach { $0.orderOut(nil) }
    bench?.window.orderOut(nil)
    do {
        // 窗口里放大缩小过，存出来还是原来的倍率
        let (bare, seen, scale) = (image, frame, bench?.real ?? scale)
        let (image, frame, layers) = "xt".contains(to) ? (image, frame, layers) : try dressed(image, frame, layers)
        if ["area", "window", "timer"].contains(mode) { try? JSONSerialization.data(withJSONObject: Array(([frame] + regions.filter { $0 != frame }).prefix(12)).map { [$0.minX, $0.minY, $0.width, $0.height] }).write(to: regionFile) }
        if options["app"] as? Bool == true { shotApp = appAt(frame) }
        let made = try settle(to, image, scale, mode: mode, keeping: options["keep"] as? Bool ?? true, layers: layers)
        switch to {
        case "x": cover(image, scale, frame)
        case "e":
            guard let picked else { return }
            try saveShot(image, scale: scale, to: picked)
            // 挑好的地方不是没存对
            report("s", (picked, true), frame, more: ["astray": false])
        case "agent":
            guard let made, let bench else { return }
            let words = bench.brief(made.url.path, seen.offsetBy(dx: -bench.editor.origin.x, dy: -bench.editor.origin.y), CGFloat(bare.width) / seen.width)
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(words, forType: .string)
            report("c", made, frame, more: ["said": say("图片路径和说明已复制", "Copied the image path and notes")])
        case "t":
            let astray = made.map { isAstray($0.url) } ?? false
            if options["after"] as? String == "show" { try pickText(image, scale, frame, astray: astray) } else { copied(try textOn(image), astray: astray) }
        default:
            if to == "c" { try copyShot(image, scale: scale, file: made?.url) }
            report(to, made, frame, more: to == "w" ? ["app": shotApp] : [:])
        }
    } catch { give(up: explain(error)) }
}
var windows: [Cover] = []

/// 不弹界面，直接拍屏幕上的一块。
func direct(_ pick: @escaping ([(screen: NSScreen, shot: Shot)]) throws -> (Shot, CGRect, CGRect)) {
    Task { @MainActor in
        do {
            let seen = openWindows()
            shownApps = seen.open
            let (shot, part, frame) = try pick(try await shots(pointer: options["pointer"] as? Bool ?? false, hiding: seen.own))
            finish("c", try render(shot.image, scale: shot.scale, crop: part, marks: []), shot.scale, frame, nil)
        } catch { give(up: explain(error)) }
    }
    stay()
}
func area() {
    let seen = openWindows()
    shownApps = seen.open
    Editor.regions = regions.filter { onScreen($0) != nil }
    Editor.covered = coveredOnes(seen.open)
    if AXIsProcessTrusted() { let parts = Parts(Dictionary(seen.open.map { ($0.id, $0.pid) }, uniquingKeysWith: { a, _ in a })); Editor.parts = parts.find }
    // 头几次在放大镜下面说能按什么
    let modes = Editor.modes || Editor.preset == nil && mode != "window"
    Editor.modes = modes
    let strip = modes && options["strip"] as? Bool ?? true
    let hints = dataFolder.appendingPathComponent("hints"), times = (try? String(contentsOf: hints, encoding: .utf8)).flatMap { Int($0) } ?? 0
    if times < 5 {
        Editor.hint = Editor.quick ? say("松开即复制，按住 ⌥ 松开可标注", "Release to copy. Hold ⌥ to annotate") : strip ? say("拖动选取，或点击窗口   Tab 精细吸附", "Drag or click a window   Tab: finer snapping") : say("拖动选取，或点击窗口   Tab 精细吸附   A 全屏   R 上次区域", "Drag or click a window   Tab: finer snapping   A: screen   R: last area")
        try? String(times + 1).write(to: hints, atomically: true, encoding: .utf8)
    }
    Editor.grab = { id, then in Task { @MainActor in then(await grab(id, clear: options["clear"] as? Bool ?? true)) } }
    Task { @MainActor in
        do {
            for (screen, shot) in try await shots(pointer: options["pointer"] as? Bool ?? false, hiding: seen.own) {
                let (cover, all) = (Cover(screen.frame), CGRect(origin: .zero, size: screen.frame.size))
                let back = Backdrop(shot.image, all)
                let editor = Editor(shot.image, place: all, scale: shot.scale, size: all.size, whole: false, shot: shot)
                editor.origin = CGDisplayBounds(screen.id).origin
                editor.snaps = seen.open.map { ($0.box.offsetBy(dx: -editor.origin.x, dy: -editor.origin.y), $0.id) }.filter { let seen = $0.0.intersection(all); return seen.width > 20 && seen.height > 20 }
                back.addSubview(editor)
                (cover.contentView, cover.isOpaque) = (back, true)
                cover.orderFrontRegardless()
                windows.append(cover)
                Editor.all.append(editor)
            }
            let at = NSEvent.mouseLocation
            let here = Editor.all.first { $0.window!.frame.contains(at) } ?? Editor.all[0]
            if strip, let screen = NSScreen.screens.first(where: { $0.frame == here.window!.frame }) { here.offer(lift: screen.visibleFrame.minY - screen.frame.minY + 28) }
            here.focus()
        } catch { give(up: explain(error)) }
    }
    stay()
}
/// 数完再截。菜单、悬停的样子要先摆好。
func afterDelay() {
    let hint = Hint(size: 28)
    let wait = min(max(options["delay"] as? Int ?? 3, 1), 60)
    for n in 0..<wait { DispatchQueue.main.asyncAfter(deadline: .now() + Double(n)) { hint.show("\(wait - n)", seconds: 0.95) } }
    DispatchQueue.main.asyncAfter(deadline: .now() + Double(wait) + 0.1) { hint.hide(); area() }
}
/// 改一张已有的图片：开一个窗口。自己标过的，箭头和字还能挪，背景还能换。
var bench: Bench?
func edit(_ url: URL) throws {
    let scale = scaleOf(url), old = Layers.open(url, scale: scale)
    let made = Bench(try old?.base ?? Picture(url).image(), scale: scale, title: url.deletingPathExtension().lastPathComponent, marks: old?.marks ?? [], style: styled(old?.dress), dressed: options["dress"] as? Bool ?? false)
    Editor.allow.subtract(["w", "b"]) // 图片滚不了，也已经在窗口里了
    Editor.allow.insert("agent")
    Editor.quick = false
    bench = made
    Editor.all = [made.editor]
    made.show()
    stay()
}
/// 编辑窗口里垫了背景的，这时才画上去；没垫的那张跟着标注一起留着。
func dressed(_ image: CGImage, _ frame: CGRect, _ layers: Layers?) throws -> (CGImage, CGRect, Layers?) {
    guard let bench, let style = bench.style else { return (image, frame, layers) }
    var layers = layers ?? Layers(base: image, marks: [], scale: 1, corner: .zero)
    layers.dress = noted(style)
    return (try dress(image, style), bench.framed(frame), layers)
}

NSApplication.shared.setActivationPolicy(.accessory)
Editor.done = finish
/// 画了一半就关掉的：存成临时图，标注也留着，角上的小图点一下接着画。
Editor.draft = { image, scale, frame, layers in
    windows.forEach { $0.orderOut(nil) }
    bench?.window.orderOut(nil)
    do {
        let (scale, (image, frame, layers)) = (bench?.real ?? scale, try dressed(image, frame, layers))
        let url = try passShot(image, scale: scale)
        try layers?.keep(for: url)
        report("draft", (url, false), frame)
    } catch { give(up: explain(error)) }
}
Editor.color = { hex in
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(hex, forType: .string)
    tell(["color": hex])
    exit(0)
}
/// 先把定住的画面放开，让用户去摆，数完再定一次。
Editor.later = {
    windows.forEach { $0.orderOut(nil) }
    (windows, Editor.all) = ([], [])
    afterDelay()
}
if options["record"] as? Bool == true { Editor.record = { windows.forEach { $0.orderOut(nil) }; tell(["to": "record"]); exit(0) } }
Editor.cancel = {
    tell(NSNull())
    exit(0)
}
do {
    // 还没给录屏权限：先由工具说明为什么要，用户点了才让系统来问
    if ["area", "window", "timer", "screen", "again"].contains(mode), !CGPreflightScreenCaptureAccess() { tell(["need": "screen"]); exit(0) }
    switch mode {
    case "access": tell(CGPreflightScreenCaptureAccess()); exit(0)
    case "ask":
        // 系统只会问一次，问过就直接带去开关那里
        let asked = dataFolder.appendingPathComponent("asked")
        if FileManager.default.fileExists(atPath: asked.path) { NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")!) } else { try? Data().write(to: asked); CGRequestScreenCaptureAccess() }
        tell(CGPreflightScreenCaptureAccess())
        exit(0)
    // 只在设置里点了才问，截图的时候从不弹
    case "trusted": tell(AXIsProcessTrusted()); exit(0)
    case "trust":
        AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
        tell(AXIsProcessTrusted())
        exit(0)
    case "stay": stayWithCards()
    case "area", "window": area()
    case "timer":
        afterDelay()
        stay()
    case "screen":
        direct { all in
            let one = all.first { $0.screen.frame.contains(NSEvent.mouseLocation) } ?? all[0]
            return (one.shot, CGRect(origin: .zero, size: one.screen.frame.size), CGDisplayBounds(one.screen.id))
        }
    case "again":
        guard let frame = regions.first else { throw Problem("还没有截取过区域", "No area captured yet") }
        direct { all in
            guard let one = all.first(where: { $0.screen == onScreen(frame) }) else { throw Problem("上次使用的屏幕未连接", "The last display isn’t connected") }
            let bounds = CGDisplayBounds(one.screen.id)
            return (one.shot, frame.intersection(bounds).offsetBy(dx: -bounds.minX, dy: -bounds.minY), frame)
        }
    case "edit":
        guard let file = options["file"] as? String else { throw Problem("未选择图片", "No image chosen") }
        try edit(URL(fileURLWithPath: file))
    case "text-file":
        let files = (options["files"] as? [String] ?? []).map { URL(fileURLWithPath: $0) }
        guard let first = files.first else { throw Problem("未选择图片", "No image chosen") }
        if files.count > 1 { copied(try files.map { try textOn(Picture($0).image()) }.filter { !$0.isEmpty }.joined(separator: "\n\n")) }
        DispatchQueue.main.async { do { try pickText(Picture(first).image(), scaleOf(first), nil) } catch { give(up: explain(error)) } }
        stay()
    case "redact-file":
        guard let file = (options["files"] as? [String])?.first.map({ URL(fileURLWithPath: $0) }) else { throw Problem("未选择图片", "No image chosen") }
        let image = try Picture(file).image()
        DispatchQueue.main.async { cover(image, scaleOf(file), nil) }
        stay()
    case "check": tell(["wrong": try check(arguments.count > 1 ? arguments[1] : nil)]); exit(0)
    default: give(up: mode)
    }
} catch { give(up: explain(error)) }
