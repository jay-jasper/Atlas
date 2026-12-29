import AppKit

let arguments = Array(CommandLine.arguments.dropFirst())
let mode = arguments.first ?? "area"
let keeping = arguments.count > 1 && arguments[1] == "keep"
if arguments.count > 2 { Editor.allow = Set(arguments[2].split(separator: ",").map(String.init)) }
let lastFile = dataFolder.appendingPathComponent("last.json")

/// 屏幕前面的窗口，左上角起算。
func openWindows() -> [CGRect] {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    return list.compactMap { one in
        guard let b = one[kCGWindowBounds as String] as? [String: CGFloat], one[kCGWindowAlpha as String] as? Double ?? 0 > 0.05, one[kCGWindowOwnerPID as String] as? pid_t != getpid(),
              one[kCGWindowLayer as String] as? Int ?? 0 < 1000, !["Dock", "Window Server"].contains(one[kCGWindowOwnerName as String] as? String ?? "") else { return nil }
        let box = CGRect(x: b["X"]!, y: b["Y"]!, width: b["Width"]!, height: b["Height"]!)
        return box.width > 40 && box.height > 24 ? box : nil
    }
}
/// 收尾：存、复制，或者交给工具转给别人。
func finish(_ to: String, _ image: CGImage, _ scale: CGFloat, _ frame: CGRect) {
    windows.forEach { $0.orderOut(nil) }
    do {
        if mode != "edit" { try? JSONSerialization.data(withJSONObject: [frame.minX, frame.minY, frame.width, frame.height]).write(to: lastFile) }
        var file: URL?
        if to == "s" || keeping { file = try keepShot(image, scale: scale) }
        if to == "c" { try copyShot(image, scale: scale) }
        if !["c", "s", "w"].contains(to), file == nil { file = try passShot(image, scale: scale) }
        tell(["to": to, "file": file?.path ?? "", "frame": [frame.minX, frame.minY, frame.width, frame.height]])
        exit(0)
    } catch { give(up: explain(error)) }
}
var windows: [Cover] = []

/// 不弹界面，直接拍屏幕上的一块。
func direct(_ pick: @escaping ([(screen: NSScreen, shot: Shot)]) throws -> (Shot, CGRect, CGRect)) {
    Task { @MainActor in
        do {
            let (shot, part, frame) = try pick(try await shots())
            finish("c", try render(shot.image, scale: shot.scale, crop: part, marks: []), shot.scale, frame)
        } catch { give(up: explain(error)) }
    }
    stay()
}
func area() {
    let snaps = openWindows()
    Task { @MainActor in
        do {
            for (screen, shot) in try await shots() {
                let (cover, all) = (Cover(screen.frame), CGRect(origin: .zero, size: screen.frame.size))
                let back = Backdrop(shot.image, all)
                let editor = Editor(shot.image, place: all, scale: shot.scale, size: all.size, whole: false, shot: shot)
                let origin = CGDisplayBounds(screen.id).origin
                editor.snaps = snaps.map { $0.offsetBy(dx: -origin.x, dy: -origin.y).intersection(all) }.filter { !$0.isNull && $0.width > 20 && $0.height > 20 }
                back.addSubview(editor)
                (cover.contentView, cover.isOpaque) = (back, true)
                cover.orderFrontRegardless()
                windows.append(cover)
                Editor.all.append(editor)
            }
            let at = NSEvent.mouseLocation
            (Editor.all.first { $0.window!.frame.contains(at) } ?? Editor.all[0]).focus()
        } catch { give(up: explain(error)) }
    }
    stay()
}
/// 改一张已有的图片：放在屏幕中间，四周压暗。
func edit(_ url: URL) throws {
    let picture = try Picture(url).image()
    let screen = mouseScreen
    let most = CGSize(width: screen.visibleFrame.width * 0.86, height: screen.visibleFrame.height * 0.78)
    // 一个点对几个像素：尽量按原来的大小，放不下就缩
    let scale = max(scaleOf(url), CGFloat(picture.width) / most.width, CGFloat(picture.height) / most.height)
    let size = CGSize(width: CGFloat(picture.width) / scale, height: CGFloat(picture.height) / scale)
    let cover = Cover(screen.frame)
    let place = CGRect(x: (screen.frame.width - size.width) / 2, y: (screen.frame.height - size.height) / 2 - 30, width: size.width, height: size.height)
    let back = NSView()
    back.wantsLayer = true
    back.layer?.backgroundColor = NSColor.black.withAlphaComponent(0.62).cgColor
    back.frame = CGRect(origin: .zero, size: screen.frame.size)
    back.addSubview(Backdrop(picture, CGRect(x: place.minX, y: screen.frame.height - place.maxY, width: place.width, height: place.height)))
    let editor = Editor(picture, place: place, scale: scale, size: screen.frame.size, whole: true)
    back.addSubview(editor)
    cover.contentView = back
    windows = [cover]
    Editor.all = [editor]
    cover.orderFrontRegardless()
    editor.focus()
    stay()
}

NSApplication.shared.setActivationPolicy(.accessory)
Editor.done = finish
Editor.color = { hex in
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(hex, forType: .string)
    tell(["color": hex])
    exit(0)
}
Editor.cancel = {
    tell(NSNull())
    exit(0)
}
do {
    switch mode {
    case "area": area()
    case "timer":
        try needScreen()
        let hint = Hint(size: 28)
        for n in 0..<3 { DispatchQueue.main.asyncAfter(deadline: .now() + Double(n)) { hint.show("\(3 - n)", seconds: 0.95) } }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3.1) { hint.hide(); area() }
        stay()
    case "screen":
        direct { all in
            let one = all.first { $0.screen.frame.contains(NSEvent.mouseLocation) } ?? all[0]
            return (one.shot, CGRect(origin: .zero, size: one.screen.frame.size), CGDisplayBounds(one.screen.id))
        }
    case "again":
        guard let data = try? Data(contentsOf: lastFile), let f = try? JSONSerialization.jsonObject(with: data) as? [Double], f.count == 4 else { throw Problem("还没有截过区域", "No area captured yet") }
        let frame = CGRect(x: f[0], y: f[1], width: f[2], height: f[3])
        direct { all in
            guard let one = all.first(where: { CGDisplayBounds($0.screen.id).contains(CGPoint(x: frame.midX, y: frame.midY)) }) else { throw Problem("上次那块屏幕不在了", "That display isn’t connected") }
            let bounds = CGDisplayBounds(one.screen.id)
            return (one.shot, frame.intersection(bounds).offsetBy(dx: -bounds.minX, dy: -bounds.minY), frame)
        }
    case "edit":
        guard arguments.count > 3 else { throw Problem("没有选图片", "No image chosen") }
        try edit(URL(fileURLWithPath: arguments[3]))
    // 自检：不碰屏幕，把每种标注画到一张图上，看裁剪、倍率、遮住的地方对不对
    case "check":
        let context = CGContext(data: nil, width: 200, height: 120, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        context.setFillColor(.white)
        context.fill(CGRect(x: 0, y: 0, width: 200, height: 120))
        context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
        context.fill(CGRect(x: 40, y: 80, width: 20, height: 20)) // 左上角起是 (40,20)
        let hide = Mark(.hide, CGPoint(x: 20, y: 10), .black, 3)
        hide.points[1] = CGPoint(x: 25, y: 20)
        let made = try Shot(render(context.makeImage()!, scale: 2, crop: CGRect(x: 10, y: 5, width: 60, height: 40), marks: [hide]), scale: 2)
        // 裁掉 (20,10) 个像素：遮住的从 (20,10) 到 (30,30)，剩下的红从 x=30 到 40
        let p = { (x: Int, y: Int) in let c = made.pixel(x, y); return [c.r, c.g, c.b] }
        tell(["size": [made.width, made.height], "covered": p(25, 15), "red": p(35, 15), "white": p(45, 15), "hex": made.hex(35, 15)])
        exit(0)
    default: give(up: mode)
    }
} catch { give(up: explain(error)) }
