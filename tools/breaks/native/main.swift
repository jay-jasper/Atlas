import AppKit
import AVFoundation
import CoreAudio
import CoreMediaIO
import IOKit.pwr_mgt

// MARK: 现在能不能打断
func audio<T>(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector, _ first: T) -> T {
    var (address, size, value) = (AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain), UInt32(MemoryLayout<T>.size), first)
    AudioObjectGetPropertyData(id, &address, 0, nil, &size, &value)
    return value
}
func microphone() -> Bool {
    let id: AudioObjectID = audio(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultInputDevice, 0 as AudioObjectID)
    return id != 0 && audio(id, kAudioDevicePropertyDeviceIsRunningSomewhere, 0 as UInt32) != 0
}
func camera() -> Bool {
    AVCaptureDevice.DiscoverySession(deviceTypes: [.builtInWideAngleCamera, .external], mediaType: .video, position: .unspecified).devices.contains { $0.isInUseByAnotherApplication }
}
/// 有应用不让屏幕变黑：在放视频、在演示。
func watching() -> Bool {
    var found: Unmanaged<CFDictionary>?
    guard IOPMCopyAssertionsByProcess(&found) == kIOReturnSuccess, let all = found?.takeRetainedValue() as? [NSNumber: [[String: Any]]] else { return false }
    let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
    return all.contains { pid, rows in pid.int32Value == front && rows.contains { ["PreventUserIdleDisplaySleep", "NoDisplaySleepAssertion"].contains($0["AssertType"] as? String ?? "") } }
}
func fullScreen() -> Bool {
    guard let front = NSWorkspace.shared.frontmostApplication, let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return false }
    return all.contains { w in
        guard w[kCGWindowOwnerPID as String] as? Int32 == front.processIdentifier, w[kCGWindowLayer as String] as? Int == 0, let box = (w[kCGWindowBounds as String] as? NSDictionary).flatMap({ CGRect(dictionaryRepresentation: $0) }) else { return false }
        return NSScreen.screens.contains { $0.frame.size == box.size }
    }
}
func busy() -> String? {
    if microphone() || camera() { return say("你在开会或录音", "You’re in a call or recording") }
    if watching() { return say("你在看视频或演示", "You’re watching or presenting") }
    if fullScreen() { return say("你在全屏", "You’re in full screen") }
    return nil
}
func idle() -> Double { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!) }

if CommandLine.arguments.dropFirst().first == "check" { tell(["busy": busy() ?? "", "idle": idle()]); exit(0) }

// MARK: 预告和休息
final class Bar: NSPanel {
    private let words = NSTextField(labelWithString: "")
    init() {
        super.init(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        (level, isOpaque, backgroundColor, hasShadow, hidesOnDeactivate, isReleasedWhenClosed) = (.statusBar, false, .clear, true, false, false)
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        let glass = NSVisualEffectView()
        (glass.material, glass.state, glass.wantsLayer) = (.popover, .active, true)
        glass.layer?.cornerRadius = 12
        glass.layer?.masksToBounds = true
        words.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
        let button = { (title: String, action: Selector) -> NSButton in let b = NSButton(title: title, target: self, action: action); b.refusesFirstResponder = true; return b }
        let row = NSStackView(views: [words, button(say("推迟 5 分钟", "In 5 minutes"), #selector(later)), button(say("这次不歇", "Skip"), #selector(skip)), button(say("现在就歇", "Break now"), #selector(go))])
        (row.spacing, row.edgeInsets) = (8, NSEdgeInsets(top: 10, left: 14, bottom: 10, right: 12))
        row.translatesAutoresizingMaskIntoConstraints = false
        glass.addSubview(row)
        NSLayoutConstraint.activate([row.topAnchor.constraint(equalTo: glass.topAnchor), row.bottomAnchor.constraint(equalTo: glass.bottomAnchor), row.leadingAnchor.constraint(equalTo: glass.leadingAnchor), row.trailingAnchor.constraint(equalTo: glass.trailingAnchor)])
        contentView = glass
    }
    func show(_ seconds: Int) {
        words.stringValue = say("\(seconds) 秒后休息一下", "Break in \(seconds) s")
        guard !isVisible else { return }
        let (size, screen) = (contentView!.fittingSize, mouseScreen.visibleFrame)
        setFrame(CGRect(x: screen.midX - size.width / 2, y: screen.maxY - size.height - 12, width: size.width + 6, height: size.height), display: true)
        orderFrontRegardless()
    }
    @objc func later() { worked = every - 300; warned = nil; orderOut(nil); report() }
    @objc func skip() { worked = 0; warned = nil; orderOut(nil); report() }
    @objc func go() { orderOut(nil); rest() }
}
final class RestView: NSView {
    let tips = [say("看看六米以外的地方", "Look at something far away"), say("站起来走两步", "Stand up and walk a little"), say("转转脖子，放松肩膀", "Roll your neck and relax your shoulders"), say("喝口水", "Have some water"), say("闭上眼睛，慢慢呼吸", "Close your eyes and breathe slowly")]
    let big = NSTextField(labelWithString: ""), tip = NSTextField(labelWithString: "")
    override var acceptsFirstResponder: Bool { true }
    init(_ size: CGSize) {
        super.init(frame: CGRect(origin: .zero, size: size))
        let glass = NSVisualEffectView(frame: bounds)
        (glass.material, glass.state, glass.blendingMode, glass.appearance) = (.fullScreenUI, .active, .behindWindow, NSAppearance(named: .darkAqua))
        addSubview(glass)
        (tip.font, tip.textColor, tip.stringValue) = (.systemFont(ofSize: 30, weight: .medium), .white, tips.randomElement()!)
        (big.font, big.textColor) = (.monospacedDigitSystemFont(ofSize: 20, weight: .regular), .white.withAlphaComponent(0.7))
        let leave = NSButton(title: say("结束休息", "End break"), target: self, action: #selector(leave))
        (leave.refusesFirstResponder, leave.appearance) = (true, NSAppearance(named: .darkAqua))
        let all = NSStackView(views: [tip, big, leave])
        (all.orientation, all.spacing) = (.vertical, 20)
        all.translatesAutoresizingMaskIntoConstraints = false
        addSubview(all)
        NSLayoutConstraint.activate([all.centerXAnchor.constraint(equalTo: centerXAnchor), all.centerYAnchor.constraint(equalTo: centerYAnchor)])
    }
    required init?(coder _: NSCoder) { nil }
    @objc func leave() { finish() }
    override func keyDown(with event: NSEvent) { if event.keyCode == 53 { finish() } }
}
var (every, length, enabled) = (1500.0, 20.0, true)
/// 连着用了多少秒；离开够久就归零。
var worked = 0.0
var warned: Date?
var resting: Date?
var covers: [Cover] = []
let bar = Bar()
var last = Date()
var said = ""
func report() {
    let wait = max(0, Int((every - worked) / 60))
    let text = resting != nil ? "rest" : enabled ? "\(wait)" : "off"
    guard text != said else { return }
    said = text
    tell(["left": enabled && resting == nil ? wait : -1, "resting": resting != nil])
}
func rest() {
    warned = nil
    resting = Date()
    for screen in NSScreen.screens {
        let cover = Cover(screen.frame, level: .screenSaver)
        let view = RestView(screen.frame.size)
        cover.contentView = view
        cover.alphaValue = 0
        cover.orderFrontRegardless()
        NSAnimationContext.runAnimationGroup { $0.duration = 0.4; cover.animator().alphaValue = 1 }
        covers.append(cover)
    }
    covers.first { $0.frame == mouseScreen.frame }?.makeKeyAndOrderFront(nil)
    covers.forEach { $0.makeFirstResponder($0.contentView) }
    report()
}
func finish() {
    covers.forEach { $0.orderOut(nil) }
    (covers, resting, worked) = ([], nil, 0)
    report()
}
func tick() {
    let now = Date()
    let step = now.timeIntervalSince(last)
    last = now
    if let from = resting {
        let left = length - now.timeIntervalSince(from)
        if left <= 0 { NSSound(named: "Glass")?.play(); finish(); return }
        for cover in covers { (cover.contentView as? RestView)?.big.stringValue = left > 90 ? String(format: "%d:%02d", Int(left) / 60, Int(left) % 60) : "\(Int(left.rounded(.up)))" }
        return
    }
    guard enabled else { return }
    // 睡过、离开过一次休息那么久，就当歇过了
    if step > 60 || idle() > max(length, 120) { worked = 0; warned = nil; bar.orderOut(nil); report(); return }
    if idle() < 60 { worked += step }
    if let from = warned {
        // 预告的时候开始开会了，也不打断
        if busy() != nil { warned = nil; bar.orderOut(nil); worked = every - 60; return }
        let left = 20 - Int(now.timeIntervalSince(from))
        left > 0 ? bar.show(left) : bar.go()
    } else if worked >= every {
        if busy() != nil { worked = every - 60 } else { warned = now }
    }
    report()
}
Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in tick() }
listen { d in
    if let n = d["every"] as? Double, n > 0 { every = n * 60 }
    if let n = d["length"] as? Double, n > 0 { length = n }
    if let on = d["on"] as? Bool { enabled = on; if !on { warned = nil; bar.orderOut(nil) } else { worked = 0 } }
    if d["now"] != nil, resting == nil { bar.orderOut(nil); rest() }
    said = ""
    report()
}
stay()
