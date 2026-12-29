// 快开始了，盖住整个屏幕提醒，不会错过。用户在设置里打开了才有。
import AppKit

final class Call: NSView {
    private static var covers: [Cover] = []
    private static var again: DispatchWorkItem?
    private static var timer: Timer?
    private let start: Date, link: URL?
    private let left = NSTextField(labelWithString: "")
    /// 刚弹出来时用户可能正在打字，头一秒半的按键不算。
    private let born = Date()

    static func show(_ e: [String: Any]) {
        again?.cancel()
        close()
        if microphone() || camera() { return tell(["busy": e["id"] as? String ?? ""]) }
        for screen in NSScreen.screens {
            let cover = Cover(screen.frame)
            let view = Call(e, screen.frame.size) { answer in
                close()
                guard answer == "later" else { return }
                let job = DispatchWorkItem { show(e) }
                again = job
                DispatchQueue.main.asyncAfter(deadline: .now() + 60, execute: job)
            }
            cover.contentView = view
            cover.alphaValue = 0
            cover.orderFrontRegardless()
            NSAnimationContext.runAnimationGroup { $0.duration = 0.25; cover.animator().alphaValue = 1 }
            covers.append(cover)
        }
        covers.first { $0.frame == mouseScreen.frame }?.makeKeyAndOrderFront(nil)
        covers.forEach { $0.makeFirstResponder($0.contentView) }
        timer = .scheduledTimer(withTimeInterval: 1, repeats: true) { _ in covers.forEach { ($0.contentView as? Call)?.count() } }
    }
    private static func close() {
        timer?.invalidate()
        covers.forEach { $0.orderOut(nil) }
        covers = []
    }

    private let answer: (String) -> Void
    init(_ e: [String: Any], _ size: CGSize, _ answer: @escaping (String) -> Void) {
        start = Date(timeIntervalSince1970: (e["start"] as? Double ?? 0) / 1000)
        link = (e["link"] as? String).flatMap(URL.init(string:)).flatMap { ["http", "https"].contains($0.scheme) ? $0 : nil }
        self.answer = answer
        super.init(frame: CGRect(origin: .zero, size: size))
        appearance = NSAppearance(named: .darkAqua)
        let glass = NSVisualEffectView(frame: bounds)
        (glass.material, glass.state, glass.blendingMode) = (.fullScreenUI, .active, .behindWindow)
        addSubview(glass)
        let title = NSTextField(wrappingLabelWithString: e["title"] as? String ?? "")
        (title.font, title.textColor, title.alignment, title.maximumNumberOfLines) = (.systemFont(ofSize: 52, weight: .bold), .white, .center, 3)
        title.isSelectable = false
        title.widthAnchor.constraint(lessThanOrEqualToConstant: min(size.width - 120, 1000)).isActive = true
        let about = NSTextField(labelWithString: [e["time"] as? String ?? "", e["place"] as? String ?? ""].filter { !$0.isEmpty }.joined(separator: "   "))
        (about.font, about.textColor) = (.systemFont(ofSize: 20), .white.withAlphaComponent(0.7))
        (left.font, left.textColor) = (.monospacedDigitSystemFont(ofSize: 24, weight: .medium), .white)
        let later = button(say("一分钟后再提醒", "Remind me in a minute"), #selector(later))
        let row = NSStackView(views: link == nil ? [button(say("知道了", "Got it"), #selector(enough)), later] : [button(say("加入会议", "Join"), #selector(join)), later, button(say("不参加", "Not joining"), #selector(enough))])
        row.spacing = 14
        let keys = NSTextField(labelWithString: link == nil ? say("回车 知道了，Esc 一分钟后再提醒", "Return for got it, Esc to be reminded in a minute") : say("回车 加入，Esc 一分钟后再提醒", "Return to join, Esc to be reminded in a minute"))
        (keys.font, keys.textColor) = (.systemFont(ofSize: 13), .white.withAlphaComponent(0.55))
        let all = NSStackView(views: [left, title, about, row, keys])
        (all.orientation, all.spacing) = (.vertical, 18)
        all.setCustomSpacing(36, after: about)
        all.translatesAutoresizingMaskIntoConstraints = false
        addSubview(all)
        NSLayoutConstraint.activate([all.centerXAnchor.constraint(equalTo: centerXAnchor), all.centerYAnchor.constraint(equalTo: centerYAnchor)])
        count()
    }
    required init?(coder _: NSCoder) { nil }
    override var acceptsFirstResponder: Bool { true }
    private func button(_ title: String, _ action: Selector) -> NSButton {
        let made = NSButton(title: title, target: self, action: action)
        (made.controlSize, made.refusesFirstResponder) = (.large, true)
        made.font = .systemFont(ofSize: 17)
        return made
    }
    private func count() {
        let seconds = Int(start.timeIntervalSinceNow.rounded(.up))
        left.stringValue = seconds > 0 ? say("\(seconds) 秒后开始", "Starts in \(seconds) s") : say("已经开始了", "It has started")
        // 人不在，五分钟后自己收起
        if seconds < -300 { answer("") }
    }
    @objc private func join() {
        if let link { NSWorkspace.shared.open(link) }
        answer("")
    }
    @objc private func later() { answer("later") }
    @objc private func enough() { answer("") }
    override func keyDown(with event: NSEvent) {
        guard Date().timeIntervalSince(born) > 1.5 else { return }
        switch event.keyCode {
        case 53: later()
        case 36, 76: link == nil ? enough() : join()
        default: break
        }
    }
}
