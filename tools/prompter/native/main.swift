import AppKit

/// 贴着摄像头的一小块黑底，字往上滚。鼠标穿透。
final class Prompt: NSObject {
    private let window = Cover(.zero, level: .screenSaver)
    private let (words, clip) = (NSTextField(wrappingLabelWithString: ""), NSView())
    private var timer: Timer?
    private var (y, speed, size) = (0.0, 40.0, 28.0)
    private var going = false
    override init() {
        super.init()
        // 能挡住老式的录屏；新的录屏方式不认它，Atlas 的录屏会自己跳过这个窗口
        (window.sharingType, window.ignoresMouseEvents) = (.none, true)
        clip.wantsLayer = true
        clip.layer?.backgroundColor = NSColor.black.withAlphaComponent(0.88).cgColor
        clip.layer?.cornerRadius = 14
        clip.layer?.masksToBounds = true
        words.textColor = .white
        clip.addSubview(words)
        window.contentView = clip
    }
    func open(_ text: String, size: Double, speed: Double, width: Double) {
        (self.size, self.speed, y, going) = (size, speed, 0, true)
        // 带刘海的那块屏幕就是有摄像头的
        let screen = NSScreen.screens.first { $0.safeAreaInsets.top > 0 } ?? NSScreen.screens[0]
        let frame = CGRect(x: screen.frame.midX - width / 2, y: screen.frame.maxY - screen.safeAreaInsets.top - (screen.safeAreaInsets.top > 0 ? 0 : 26) - size * 5, width: width, height: size * 5)
        window.setFrame(frame, display: true)
        (words.font, words.stringValue) = (.systemFont(ofSize: size, weight: .medium), text)
        words.preferredMaxLayoutWidth = width - 32
        let high = words.sizeThatFits(NSSize(width: width - 32, height: .greatestFiniteMagnitude)).height
        words.frame = CGRect(x: 16, y: 0, width: width - 32, height: high)
        place()
        window.orderFrontRegardless()
        timer?.invalidate()
        timer = .scheduledTimer(withTimeInterval: 1 / 60, repeats: true) { [weak self] _ in
            guard let self, self.going else { return }
            self.y += self.speed / 60
            self.place()
            // 念完停在最后，不自己关
            if self.y > high - size * 1.5 { self.going = false; tell(["end": true]) }
        }
    }
    private func place() { words.setFrameOrigin(NSPoint(x: 16, y: clip.bounds.height - words.frame.height - size * 0.6 + y)) }
    func pause() { going.toggle(); tell(["paused": !going]) }
    func faster(_ by: Double) { speed = min(300, max(8, speed * by)); tell(["speed": speed]) }
    func back() { y = max(0, y - size * 1.3 * 3); place() }
}
let prompt = Prompt()
listen { message in
    switch message["do"] as? String {
    case "open": prompt.open(message["text"] as? String ?? "", size: message["size"] as? Double ?? 28, speed: message["speed"] as? Double ?? 40, width: message["width"] as? Double ?? 560)
    case "pause": prompt.pause()
    case "faster": prompt.faster(1.2)
    case "slower": prompt.faster(1 / 1.2)
    case "back": prompt.back()
    default: exit(0)
    }
}
stay()
