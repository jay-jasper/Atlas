// 提词窗：黑底、字、鼠标停上去才有的一排按钮、要用户拿主意时的一行话。
import AppKit

/// 自己画的按钮：窗口不抢焦点，第一下点击就要管用。
final class PromptKey: NSView {
    var symbol: String { didSet { needsDisplay = true } }
    var on = false { didSet { needsDisplay = true; setAccessibilityValue(on) } }
    private let (title, strong, act): (String?, Bool, () -> Void)
    private var hot = false { didSet { needsDisplay = true } }
    /// 只有图标的，`tip` 念给读屏软件，也是停着时的提示。
    init(_ symbol: String, _ tip: String, titled: Bool = false, strong: Bool = false, _ act: @escaping () -> Void) {
        (self.symbol, title, self.strong, self.act) = (symbol, titled ? tip : nil, strong, act)
        super.init(frame: .zero)
        toolTip = titled ? nil : tip
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        setAccessibilityLabel(tip)
        frame.size = CGSize(width: title.map { ($0 as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium)]).width.rounded(.up) + 24 } ?? 30, height: titled ? 26 : 30)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    required init?(coder: NSCoder) { nil }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func mouseEntered(with _: NSEvent) { hot = true }
    override func mouseExited(with _: NSEvent) { hot = false }
    override func mouseDown(with _: NSEvent) {}
    override func mouseUp(with event: NSEvent) { if bounds.contains(convert(event.locationInWindow, from: nil)) { act() } }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .arrow) }
    override func accessibilityPerformPress() -> Bool { act(); return true }
    override func draw(_: NSRect) {
        let ink: NSColor = strong ? .black : on ? promptMint : .white
        (strong ? NSColor.white.withAlphaComponent(hot ? 0.85 : 1) : NSColor.white.withAlphaComponent(hot ? 0.22 : title != nil ? 0.14 : 0)).setFill()
        NSBezierPath(roundedRect: bounds, xRadius: bounds.height / 2, yRadius: bounds.height / 2).fill()
        if let title {
            let text = NSAttributedString(string: title, attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium), .foregroundColor: ink]), size = text.size()
            return text.draw(at: CGPoint(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2))
        }
        guard let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 13, weight: .semibold).applying(.init(paletteColors: [ink]))) else { return }
        image.draw(in: CGRect(x: (bounds.width - image.size.width) / 2, y: (bounds.height - image.size.height) / 2, width: image.size.width, height: image.size.height))
    }
}

/// 底边一条：左边一句话，右边几个按钮。底下垫一层渐变，盖住后面的字。
final class PromptFoot: NSView {
    var text = "" { didSet { words.stringValue = text } }
    var keys: [PromptKey] = [] { didSet { oldValue.forEach { $0.removeFromSuperview() }; keys.forEach(addSubview); needsLayout = true } }
    private let words = NSTextField(labelWithString: "")
    private let several: Bool
    /// `several` 是话长，能折成两行。
    init(several: Bool = false) {
        self.several = several
        super.init(frame: .zero)
        (words.font, words.textColor, words.lineBreakMode) = (.systemFont(ofSize: 12, weight: .medium), NSColor.white.withAlphaComponent(several ? 0.95 : 0.75), .byTruncatingTail)
        if several { (words.maximumNumberOfLines, words.lineBreakMode) = (3, .byWordWrapping); words.cell?.truncatesLastVisibleLine = true }
        addSubview(words)
    }
    required init?(coder: NSCoder) { nil }
    /// 话要几行、按钮放得下，一共多高。
    func height(_ width: Double) -> Double {
        guard several else { return 44 }
        return max(46, words.sizeThatFits(CGSize(width: room(width), height: 60)).height + 24)
    }
    private func room(_ width: Double) -> Double { max(0, width - 34 - keys.reduce(0) { $0 + ($1.isHidden ? 0 : $1.frame.width + 6) }) }
    override func layout() {
        super.layout()
        var x = bounds.width - 12.0
        for key in keys.reversed() where !key.isHidden { x -= key.frame.width; key.frame.origin = CGPoint(x: x, y: (min(bounds.height, several ? bounds.height : 40) - key.frame.height) / 2); x -= several ? 6 : 2 }
        let high = several ? min(bounds.height, words.sizeThatFits(CGSize(width: room(bounds.width), height: 60)).height) : 16
        words.frame = CGRect(x: 18, y: ((several ? bounds.height : 40) - high) / 2, width: max(0, x - 24), height: high)
        words.isHidden = words.frame.width < 40
    }
    override func draw(_: NSRect) {
        let black = NSColor.black
        NSGradient(colorsAndLocations: (black.withAlphaComponent(0.96), 0), (black.withAlphaComponent(several ? 0.96 : 0.86), 0.7), (black.withAlphaComponent(several ? 0.9 : 0), 1))?.draw(in: bounds, angle: 90)
    }
    override func mouseDown(with _: NSEvent) {}
}

final class PromptRoot: NSView {
    let page = PromptPage(), bar = PromptFoot(), notice = PromptFoot(several: true)
    var back = 0.9 { didSet { needsDisplay = true } }
    /// 贴着上边时上面是直角，和刘海连成一块。
    var docked = true { didSet { needsDisplay = true } }
    var hover: (Bool) -> Void = { _ in }
    private let corner = 18.0
    override init(frame: NSRect) {
        super.init(frame: frame)
        [page, bar, notice].forEach(addSubview)
        (bar.isHidden, notice.isHidden) = (true, true)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    required init?(coder: NSCoder) { nil }
    override func mouseEntered(with _: NSEvent) { hover(true) }
    override func mouseExited(with _: NSEvent) { hover(false) }
    private var shape: NSBezierPath {
        let r = min(corner, bounds.height / 2), b = bounds
        guard docked else { return NSBezierPath(roundedRect: b, xRadius: r, yRadius: r) }
        let path = NSBezierPath()
        path.move(to: CGPoint(x: b.minX, y: b.maxY))
        path.line(to: CGPoint(x: b.minX, y: r))
        path.appendArc(withCenter: CGPoint(x: r, y: r), radius: r, startAngle: 180, endAngle: 270)
        path.line(to: CGPoint(x: b.maxX - r, y: 0))
        path.appendArc(withCenter: CGPoint(x: b.maxX - r, y: r), radius: r, startAngle: 270, endAngle: 0)
        path.line(to: CGPoint(x: b.maxX, y: b.maxY))
        path.close()
        return path
    }
    override func draw(_: NSRect) {
        NSColor.black.withAlphaComponent(back).setFill()
        shape.fill()
    }
    override func layout() {
        super.layout()
        page.frame = bounds
        page.resize()
        bar.frame = CGRect(x: 0, y: 0, width: bounds.width, height: 44)
        notice.frame = CGRect(x: 0, y: 0, width: bounds.width, height: notice.height(bounds.width))
        let mask = CAShapeLayer()
        mask.path = shape.cgPath
        wantsLayer = true
        layer?.mask = mask
    }
}

/// 一次提词：开、走、停、听、跳。
final class Prompt: NSObject {
    let window = Cover(CGRect(x: 0, y: 0, width: 560, height: 180), level: .screenSaver)
    let root = PromptRoot()
    private(set) var o = PromptOptions()
    private var follower = PromptFollower(PromptScript(""))
    private var script: PromptScript { follower.script }
    /// 念到第几个词，匀速走时有零头。
    private(set) var at = 0.0
    private var (hold, going, talking) = (0.0, false, false)
    private var (link, last): (CADisplayLink?, CFTimeInterval) = (nil, 0)
    private var counting: Timer?
    /// 换成跟读以前是哪种走法，关掉跟读回到那里。
    private var before = "even"
    private var hovered = false
    /// 用户说了先不下载、先不管麦克风，这次就照匀速走。
    private var fallen = false
    private weak var job: Job?
    private let words: (String, String) -> String
    private let chinese: Bool
    /// 用户让不让这个工具用麦克风，由 Atlas 说。没让就不听，先请工具去问。
    private var mayListen = false
    private var screens: NSObjectProtocol?
    private lazy var ear = PromptEar(chinese: chinese, changed: { [weak self] in self?.heard($0) }, heard: { [weak self] in self?.hear($0, $1) }, level: { [weak self] in self?.loud($0) })
    private var (play, slow, fast, follow): (PromptKey?, PromptKey?, PromptKey?, PromptKey?)

    /// 一个工具同时只有一份，再开就换稿子，窗口不闪。
    private static var all: [String: Prompt] = [:]
    static func open(_ job: Job) {
        let one = all[job.tool] ?? Prompt(job)
        if let old = one.job { (one.job, old.onStop) = (nil, nil); old.finish() }
        (all[job.tool], one.job) = (one, job)
        job.onStop = { all[job.tool] = nil; one.close() }
        one.open(job.data.merging(job.data["now"] as? [String: Any] ?? [:]) { $1 })
        job.onTell = { one.take($0) }
    }
    init(_ job: Job) {
        (words, chinese) = (job.words, job.language.hasPrefix("zh"))
        super.init()
        // Atlas 的录屏靠这个名字跳过它
        window.title = "Atlas Prompter"
        // 能挡住老式的录屏；新的录屏方式不认它，Atlas 的录屏会自己跳过这个窗口
        (window.sharingType, window.becomesKeyOnlyIfNeeded, window.contentView) = (.none, true, root)
        root.page.tap = { [weak self] n in guard let self else { return }; self.jump(self.script.token(from: n)) }
        root.page.wheel = { [weak self] in self?.wheel($0) }
        root.page.moved = { [weak self] in self?.moved($0, $1, $2) }
        root.hover = { [weak self] on in self?.hovered = on; self?.dress() }
        let back = PromptKey("arrow.uturn.up", words("退回几行", "Go back a few lines")) { [weak self] in self?.back() }
        let slow = PromptKey("minus", words("减速", "Slower")) { [weak self] in self?.faster(1 / 1.1) }
        let play = PromptKey("pause.fill", words("暂停或继续", "Pause or resume")) { [weak self] in self?.pause() }
        let fast = PromptKey("plus", words("加速", "Faster")) { [weak self] in self?.faster(1.1) }
        let follow = PromptKey("waveform", words("跟读", "Follow my voice")) { [weak self] in self?.toggle() }
        let close = PromptKey("xmark", words("关闭", "Close")) { [weak self] in self?.job?.finish() }
        (self.play, self.slow, self.fast, self.follow) = (play, slow, fast, follow)
        root.bar.keys = [back, slow, play, fast, follow, close]
        screens = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in if self?.window.isVisible == true { self?.put() } }
    }
    private var mode: String { fallen ? "even" : o.mode }
    private func close() {
        ear.stop()
        counting?.invalidate()
        link?.invalidate()
        if let screens { NotificationCenter.default.removeObserver(screens) }
        window.orderOut(nil)
    }
    private func take(_ said: [String: Any]) {
        if let may = said["mayListen"] as? Bool { mayListen = may }
        switch said["do"] as? String {
        case "pause": pause()
        case "faster": faster(1.1)
        case "slower": faster(1 / 1.1)
        case "back": back()
        case "follow": toggle()
        // 问过用户了
        case "listen": listen()
        case "refused": heard(.failed("denied:microphone", denied: true))
        default: change(said)
        }
    }

    // MARK: 开和改

    func open(_ message: [String: Any]) {
        mayListen = message["mayListen"] as? Bool ?? false
        o = PromptOptions()
        o.take(message)
        before = o.mode == "follow" ? "even" : o.mode
        counting?.invalidate()
        (counting, going) = (nil, false)
        load(message["text"] as? String ?? "", from: message["at"] as? Int ?? 0)
        put()
        window.orderFrontRegardless()
        let link = root.displayLink(target: self, selector: #selector(tick))
        self.link?.invalidate()
        self.link = link
        link.add(to: .main, forMode: .common)
        if o.count { countdown(3) } else { run(true) }
    }
    /// 换稿子，或者自检时直接摆好。
    func load(_ text: String, from: Int = 0) {
        let script = PromptScript(text)
        follower = PromptFollower(script, at: script.token(from: from))
        (at, hold, fallen) = (Double(follower.at), 0, false)
        root.page.show(script, o)
        settle()
    }
    /// 用户在大窗口里改了样子，马上看得到。
    func change(_ message: [String: Any]) {
        let old = o
        o.take(message)
        if old.size != o.size || old.gap != o.gap || old.align != o.align || old.mirror != o.mirror {
            root.page.show(script, o)
            settle()
        }
        if old.docked != o.docked || old.place == nil && old.size != o.size { put() }
        if old.mode != o.mode || old.language != o.language || old.mic != o.mic { fallen = false; if o.mode != "follow" { before = o.mode }; listen() }
        dress()
        wake()
    }
    private func put() {
        let to = promptHome(o, PromptSpot.all)
        (root.docked, root.back) = (to.docked, o.back)
        window.setFrame(to.frame, display: true)
        root.layoutSubtreeIfNeeded()
        settle()
    }
    private func moved(_ from: CGPoint, _ by: CGSize, _ done: Bool) {
        let held = promptGrip(from, root.bounds.size), screen = window.screen?.frame ?? window.frame
        if !done {
            if held == .zero { root.docked = false }
            window.setFrame(promptPulled(window.frame, held, by, docked: root.docked, on: screen), display: true)
            root.layoutSubtreeIfNeeded()
            return settle()
        }
        let end = held == .zero ? promptSettled(window.frame, PromptSpot.all) : (frame: window.frame, docked: root.docked)
        root.docked = end.docked
        window.setFrame(end.frame, display: true)
        (o.place, o.docked) = ([end.frame.midX, end.frame.maxY, end.frame.width, end.frame.height], end.docked)
        job?.say(["place": o.place!, "docked": o.docked])
    }

    // MARK: 走和停

    private func countdown(_ from: Int) {
        root.page.count = from
        listen() // 麦克风要准备一会儿，倒数的时候就开始
        counting = .scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] timer in
            guard let self, let now = self.root.page.count, now > 1 else { timer.invalidate(); self?.root.page.count = nil; self?.run(true); return }
            self.root.page.count = now - 1
        }
    }
    private func run(_ on: Bool) {
        let heard = link != nil && counting != nil
        counting?.invalidate()
        (counting, root.page.count, going) = (nil, nil, on)
        // 倒数时已经在听了，不用重新来
        if !(on && heard) { listen() }
        dress()
        wake()
    }
    func pause() { if counting != nil { run(true) } else { if Int(at) >= script.tokens.count, !going { jump(0) }; run(!going) } }
    func faster(_ by: Double) {
        o.pace = min(2.5, max(0.4, (o.pace * by * 100).rounded() / 100))
        job?.say(["pace": o.pace])
        dress()
    }
    func back() {
        let page = root.page, row = page.row(script.offset(Int(at)))
        // 从念的那行往上三行，落在那行的第一个字
        jump(script.token(from: page.offset(at: CGPoint(x: o.mirror ? root.bounds.width - PromptPage.edge : PromptPage.edge, y: root.bounds.height / 3 - page.y + row.y - page.line * 3)) ?? 0))
    }
    func toggle() {
        if o.mode == "follow", !fallen { o.mode = before } else { o.mode = "follow" }
        fallen = false
        job?.say(["mode": o.mode])
        listen()
        dress()
        wake()
    }
    private func jump(_ to: Int) {
        follower.jump(to)
        (at, hold) = (Double(follower.at), 0)
        dress()
        wake()
    }
    private func wheel(_ by: Double) {
        let page = root.page, high = page.row((script.text as NSString).length).y
        page.y = min(high, max(page.row(0).y, page.y - by))
        if let n = page.offset(at: CGPoint(x: o.mirror ? root.bounds.width - PromptPage.edge : PromptPage.edge, y: root.bounds.height / 3)) {
            follower.jump(script.token(from: n))
            (at, hold) = (Double(follower.at), 0)
            page.dim(script.offset(follower.at))
        }
        page.needsDisplay = true
        dress()
    }

    /// 现在该停在哪个高度。匀速时跟着字在行里走，一直在动；跟读时念完一行才动一行，字不晃。
    private var goal: Double {
        let row = root.page.row(script.offset(Int(at)))
        if mode == "follow" { return row.y }
        // 头一行和最后一行不用让出半行，不然小三角指着空的地方
        let (first, final) = (root.page.row(script.offset(0)).y, root.page.row((script.text as NSString).length).y)
        return min(max(first, final), max(first, row.y + (row.part - 0.5) * root.page.line))
    }
    private func settle() {
        root.page.dim(script.offset(Int(at)))
        root.page.y = goal
        root.page.needsDisplay = true
    }
    private func wake() { if link?.isPaused == true { last = 0; link?.isPaused = false } }
    @objc private func tick(_ link: CADisplayLink) {
        let gone = last > 0 ? min(0.1, link.timestamp - last) : 0
        last = link.timestamp
        step(gone)
        // 停着又不用动了，就别再一秒算六十次
        let walking = going && (mode == "even" || mode == "voice" && talking)
        if !walking, abs(goal - root.page.y) < 0.3 { link.isPaused = true }
    }
    func step(_ gone: Double) {
        if going, mode == "even" || mode == "voice" && talking {
            let was = Int(at)
            at = script.advance(at, gone, pace: o.pace, hold: &hold)
            if Int(at) != was { root.page.dim(script.offset(Int(at))); if hovered { dress() } }
            if Int(at) >= script.tokens.count { run(false) } // 念完停在最后，不自己关
        }
        let to = goal
        guard abs(to - root.page.y) > 0.05 else { return }
        root.page.y += (to - root.page.y) * (1 - exp(-gone * 7))
        root.page.needsDisplay = true
    }

    // MARK: 听

    private func listen() {
        root.notice.isHidden = true
        guard mode != "even", going || counting != nil else { ear.stop(); root.page.level = nil; return }
        talking = false
        guard mayListen else { job?.say(["ask": true]); return }
        ear.start(words: mode == "follow", language: o.language.isEmpty ? spoken(script.text) : o.language, mic: o.mic, hints: script.hints)
    }
    private func hear(_ text: String, _ sure: Bool) {
        guard going || counting != nil, mode == "follow" else { return }
        // 还在倒数就开口了，不用再等
        if counting != nil { run(true) }
        let was = follower.at
        follower.hear(text, sure: sure)
        guard follower.at != was else { return }
        at = Double(follower.at)
        root.page.dim(script.offset(follower.at))
        dress()
        wake()
        // 念完了就不用再开着麦克风，留几秒，免得最后一句还想重念
        if follower.at >= script.tokens.count { DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in if let self, self.going, self.mode == "follow", self.follower.at >= self.script.tokens.count { self.run(false) } } }
    }
    private func loud(_ db: Double) {
        guard ear.state == .listening else { return }
        root.page.level = min(1, max(0, (db + 55) / 40))
        if talking != ear.speaking { talking = ear.speaking; wake() }
    }
    private func heard(_ state: PromptEar.State) {
        switch state {
        case .starting, .listening: root.notice.isHidden = true
        case .loading(let part): ask(words("正在下载识别包，\(Int(part * 100))%", "Downloading speech recognition, \(Int(part * 100))%"), [PromptKey("", words("匀速滚动", "Scroll steadily"), titled: true) { [weak self] in self?.fall() }])
        case .missing(let name): ask(words("跟读需要先下载“\(name)”的识别包。系统不会提前显示大小，建议使用 Wi‑Fi 下载", "Following needs the speech files for \(name). macOS doesn’t say how big they are, so Wi‑Fi is best"), [
                PromptKey("", words("匀速滚动", "Scroll steadily"), titled: true) { [weak self] in self?.fall() },
                PromptKey("", words("下载", "Download"), titled: true, strong: true) { [weak self] in guard let self else { return }; self.ear.start(words: true, language: self.o.language.isEmpty ? spoken(self.script.text) : self.o.language, mic: self.o.mic, hints: self.script.hints, fetch: true) },
            ])
        case .failed(let why, let denied):
            fall()
            ask(denied ? words("没有麦克风权限，将匀速滚动", "No microphone access. Scrolling steadily") : reason(why) + words("。目前匀速滚动", ". Scrolling steadily for now"), (denied ? [PromptKey("", words("打开设置", "Open Settings"), titled: true, strong: true) { openMicSettings() }] : []) + [PromptKey("xmark", words("知道了", "Dismiss")) { [weak self] in self?.root.notice.isHidden = true }])
        }
        dress()
    }
    private func reason(_ code: String) -> String {
        let name = languageName(o.language.isEmpty ? spoken(script.text) : o.language, chinese)
        if code == "unsupported:speech.language" { return words("这台电脑的系统无法识别\(name)", "This Mac can’t recognize \(name)") }
        if code == "gone:microphone" { return words("没有找到麦克风", "No microphone found") }
        if code.hasPrefix("failed:microphone ") { return words("无法打开“\(code.dropFirst(18))”", "Couldn’t open “\(code.dropFirst(18))”") }
        if code.hasPrefix("failed:speech.download") { return words("识别包下载失败", "Couldn’t download the speech files") }
        if code == "system:speech" { return words("系统不允许 Atlas 识别语音", "macOS isn’t letting Atlas recognize speech") }
        return words("当前无法聆听", "Can’t listen right now")
    }
    /// 听不了就先匀速走，选的走法不变，下次还是它。
    private func fall() {
        ear.stop()
        (fallen, root.page.level, root.notice.isHidden) = (true, nil, true)
        dress()
        wake()
    }
    private func ask(_ text: String, _ keys: [PromptKey]) {
        (root.notice.text, root.notice.keys, root.notice.isHidden) = (text, keys, false)
        root.needsLayout = true
        root.layoutSubtreeIfNeeded()
    }

    /// 按钮和左下角那句话跟着现在的样子换。
    private func dress() {
        root.back = o.back
        play?.symbol = going || counting != nil ? "pause.fill" : "play.fill"
        follow?.on = mode == "follow"
        [slow, fast].forEach { $0?.isHidden = mode == "follow" }
        root.bar.needsLayout = true
        root.bar.isHidden = !hovered || !root.notice.isHidden
        let left = (script.left[min(Int(at), script.tokens.count)]) / o.pace
        let time = Int(at) >= script.tokens.count ? words("已读完", "The end") : words("剩余 \(Int(left) / 60):\(String(format: "%02d", Int(left) % 60))", "\(Int(left) / 60):\(String(format: "%02d", Int(left) % 60)) left")
        root.bar.text = mode == "follow" ? (going ? (ear.state == .listening ? words("正在聆听，", "Listening, ") : words("准备聆听，", "Getting ready, ")) : words("未在聆听，", "Not listening, ")) + time : mode == "voice" ? words("随声音滚动，", "Moves as you speak, ") + time : time
    }

    /// 自检用：摆成某个样子，不开窗口，不碰麦克风。
    func pose(_ message: [String: Any], at start: String, size: CGSize, docked: Bool, hover: Bool = false, count: Int? = nil, level: Double? = nil, state: PromptEar.State? = nil) -> NSView {
        o = PromptOptions()
        o.take(message)
        root.frame = CGRect(origin: .zero, size: size)
        root.layoutSubtreeIfNeeded()
        let text = message["text"] as? String ?? ""
        load(text, from: start.isEmpty ? 0 : (text as NSString).range(of: start).location)
        (root.docked, going, hovered, root.page.count, root.page.level) = (docked, count == nil, hover, count, level)
        dress()
        if let state { heard(state) }
        root.layoutSubtreeIfNeeded()
        return root
    }
}
private func openMicSettings() { NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")!) }
