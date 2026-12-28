import AppKit
import VisionKit

/// 认出来的行按版面排：先分段，段里按行。挨着的一行是换行，隔得远的空一行。
func layout(_ lines: [(text: String, box: CGRect)]) -> String {
    var out = ""
    var last: CGRect?
    for line in lines {
        if let last {
            let gap = line.box.minY - last.maxY
            if abs(line.box.midY - last.midY) < min(line.box.height, last.height) * 0.5 { out += "  " } else { out += gap > max(line.box.height, last.height) * 1.1 ? "\n\n" : "\n" }
        }
        out += line.text
        last = line.box
    }
    return out
}
/// 一段话断成几行时接回去：中文直接接，英文加空格。
func joined(_ text: String) -> String {
    text.components(separatedBy: "\n\n").map { part in
        part.components(separatedBy: "\n").reduce(into: "") { all, line in
            guard let last = all.unicodeScalars.last, let first = line.unicodeScalars.first else { all += line; return }
            let wide = { (s: Unicode.Scalar) in s.value >= 0x2E80 }
            if last == "-", first.properties.isLowercase { all.removeLast(); all += line } else { all += (wide(last) || wide(first) ? "" : " ") + line }
        }
    }.joined(separator: "\n\n")
}

/// 图片原样放在屏幕上，字能直接选。用系统的实况文本。
@MainActor final class Reader: NSObject, NSWindowDelegate {
    let window: NSPanel
    let overlay = ImageAnalysisOverlayView()
    private let text: String
    init(_ image: CGImage, scale: CGFloat, at: CGRect?, text: String) {
        self.text = text
        let screen = mouseScreen.visibleFrame
        let size = CGSize(width: CGFloat(image.width) / scale, height: CGFloat(image.height) / scale)
        let fit = min(1, screen.width * 0.8 / size.width, (screen.height * 0.8 - 44) / size.height)
        let shown = CGSize(width: max(320, size.width * fit), height: size.height * fit + 44)
        window = NSPanel(contentRect: CGRect(origin: .zero, size: shown), styleMask: [.titled, .closable, .resizable, .nonactivatingPanel, .utilityWindow], backing: .buffered, defer: false)
        super.init()
        window.title = say("选中文字，按 ⌘C 复制", "Select text and press ⌘C to copy")
        (window.level, window.isReleasedWhenClosed, window.hidesOnDeactivate, window.delegate) = (.floating, false, false, self)
        let picture = NSImageView(image: NSImage(cgImage: image, size: size))
        picture.imageScaling = .scaleProportionallyUpOrDown
        picture.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        picture.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        overlay.trackingImageView = picture
        overlay.preferredInteractionTypes = [.textSelection, .dataDetectors]
        overlay.autoresizingMask = [.width, .height]
        overlay.frame = picture.bounds
        picture.addSubview(overlay)
        let all = NSButton(title: say("复制全部", "Copy all"), target: self, action: #selector(copyAll))
        let one = NSButton(title: say("接成段落再复制", "Copy as paragraphs"), target: self, action: #selector(copyJoined))
        for button in [all, one] { button.refusesFirstResponder = true }
        let bar = NSStackView(views: [NSView(), one, all])
        bar.edgeInsets = NSEdgeInsets(top: 6, left: 10, bottom: 6, right: 10)
        let stack = NSStackView(views: [picture, bar])
        (stack.orientation, stack.spacing) = (.vertical, 0)
        window.contentView = stack
        if let at { window.setFrameTopLeftPoint(NSPoint(x: min(at.minX, screen.maxX - window.frame.width), y: max(flip(at).maxY + 28, screen.minY + window.frame.height))) } else { window.center() }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(overlay)
        Task { @MainActor in
            let wanted = ImageAnalyzer.Configuration([.text, .machineReadableCode])
            overlay.analysis = try? await ImageAnalyzer().analyze(image, orientation: .up, configuration: wanted)
        }
    }
    @objc private func copyAll() { finish(text) }
    @objc private func copyJoined() { finish(joined(text)) }
    private func finish(_ text: String) {
        window.orderOut(nil)
        tell(["copy": text])
        exit(0)
    }
    func windowWillClose(_: Notification) { exit(0) }
}
func read(_ image: CGImage) throws -> String { layout(try see(image, codes: false).lines) }

switch CommandLine.arguments.dropFirst().first {
case "show":
    do {
        let url = URL(fileURLWithPath: CommandLine.arguments[2])
        let image = try Picture(url).image()
        let text = try read(image)
        guard !text.isEmpty else { throw Problem("图上没有认出文字", "No text found in the image") }
        let at = CommandLine.arguments.count > 3 ? (try? JSONSerialization.jsonObject(with: Data(CommandLine.arguments[3].utf8)) as? [Double]) ?? [] : []
        NSApplication.shared.setActivationPolicy(.accessory)
        let place = at.count == 4 ? CGRect(x: at[0], y: at[1], width: at[2], height: at[3]) : nil
        let reader = MainActor.assumeIsolated { Reader(image, scale: scaleOf(url), at: place, text: text) }
        withExtendedLifetime(reader) { stay() }
    } catch { give(up: explain(error)) }
default:
    once([
        "area": { _ in
            guard let data = try capture() else { return NSNull() }
            let image = try bitmap(data)
            return ["text": try read(image), "file": try passShot(image, scale: mouseScreen.backingScaleFactor).path]
        },
        "text": { args in try args.map { try read(Picture(URL(fileURLWithPath: $0)).image()) }.filter { !$0.isEmpty }.joined(separator: "\n\n") },
        "join": { _ in joined(String(decoding: given(), as: UTF8.self)) },
    ])
}
