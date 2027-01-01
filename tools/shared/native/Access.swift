// 控制别的应用：等权限、听键盘鼠标、读写界面元素。
import AppKit

/// 有权限了再做。没有就告诉工具，每两秒看一次，用户在设置里打开以后马上能用。
func allowed(_ then: @escaping () -> Void) {
    if AXIsProcessTrusted() { return then() }
    tell(["access": false])
    Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { timer in
        guard AXIsProcessTrusted() else { return }
        timer.invalidate()
        tell(["access": true])
        then()
    }
}
func needAccess() throws { guard AXIsProcessTrusted() else { throw Problem("access") } }

/// 我们自己发的事件都带这个记号，不再处理第二遍。
let ours: Int64 = 0x4174_6C61
func post(_ event: CGEvent?) {
    event?.setIntegerValueField(.eventSourceUserData, value: ours)
    event?.post(tap: .cgSessionEventTap)
}
func press(_ key: CGKeyCode, _ flags: CGEventFlags = []) {
    let source = CGEventSource(stateID: .privateState)
    for down in [true, false] {
        let event = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: down)
        event?.flags = flags
        post(event)
    }
}

/// 听键盘鼠标。返回 `nil` 就是吃掉这个事件。系统嫌慢把它关掉时自己再开。
///
/// 用户关掉“辅助功能”以后，系统还把事件交过来，却不收还回去的，整台电脑的按键和点击就都没反应了。
/// 所以权限一有变动就先松手，确认还准才接着听。
final class Tap {
    private var port: CFMachPort?
    private var wanted = false
    private let handle: (CGEventType, CGEvent) -> CGEvent?
    private let kinds: [CGEventType]
    init(_ kinds: [CGEventType], _ handle: @escaping (CGEventType, CGEvent) -> CGEvent?) {
        (self.kinds, self.handle) = (kinds, handle)
    }
    var on: Bool {
        get { port.map { CGEvent.tapIsEnabled(tap: $0) } ?? false }
        set {
            wanted = newValue
            Watch.all.removeAll { $0 === self }
            if newValue { Watch.all.append(self); Watch.start() }
            if newValue, port == nil { open() }
            if let port { CGEvent.tapEnable(tap: port, enable: newValue) }
        }
    }
    private static func make(_ mask: CGEventMask, _ me: UnsafeMutableRawPointer?) -> CFMachPort? {
        CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: mask, callback: { _, type, event, me in
            guard let me else { return Unmanaged.passUnretained(event) }
            let tap = Unmanaged<Tap>.fromOpaque(me).takeUnretainedValue()
            if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                if Tap.allowed { tap.port.map { CGEvent.tapEnable(tap: $0, enable: true) } }
                return Unmanaged.passUnretained(event)
            }
            if event.getIntegerValueField(.eventSourceUserData) == ours { return Unmanaged.passUnretained(event) }
            guard let next = tap.handle(type, event) else { return nil }
            return next === event ? Unmanaged.passUnretained(event) : Unmanaged.passRetained(next)
        }, userInfo: me)
    }
    /// `AXIsProcessTrusted` 关掉以后可能还说准，试着建一个什么都不听的才准，一次不到 0.1 毫秒。
    static var allowed: Bool {
        guard let probe = make(0, nil) else { return false }
        CFMachPortInvalidate(probe)
        return true
    }
    private func open() {
        port = Tap.make(kinds.reduce(CGEventMask(0)) { $0 | 1 << $1.rawValue }, Unmanaged.passUnretained(self).toOpaque())
        guard let port else { return }
        CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, port, 0), .commonModes)
    }
    private func letGo() { port.map { CGEvent.tapEnable(tap: $0, enable: false) } }
    private func drop() { port.map { CFMachPortInvalidate($0) }; port = nil }

    /// 一直开着的那几个，隔一秒看一次；权限有变动时系统会说一声，马上看。
    private final class Watch: NSObject {
        static var all: [Tap] = []
        static var had = true
        private static let one = Watch()
        static func start() { _ = one }
        override init() {
            super.init()
            DistributedNotificationCenter.default().addObserver(self, selector: #selector(changed), name: .init("com.apple.tcc.access.changed"), object: nil, suspensionBehavior: .deliverImmediately)
            let timer = Timer(timeInterval: 1, repeats: true) { _ in Watch.look() }
            timer.tolerance = 0.3
            RunLoop.main.add(timer, forMode: .common)
        }
        @objc private func changed() {
            Watch.all.forEach { $0.letGo() }
            // 刚变的时候系统自己也还没定下来
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { Watch.look() }
        }
        static func look() {
            guard !all.isEmpty else { return }
            let may = Tap.allowed
            for tap in all where !may { tap.letGo(); tap.drop() }
            for tap in all where may && tap.wanted && !tap.on { tap.drop(); tap.open() }
            if may != had { had = may; tell(["access": may]) }
        }
    }
}

/// 现在用的应用，切换时更新。
let front = Front()
final class Front {
    private(set) var app = NSWorkspace.shared.frontmostApplication
    var id: String { app?.bundleIdentifier ?? "" }
    var changed: [() -> Void] = []
    init() {
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            self?.app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            self?.changed.forEach { $0() }
        }
    }
}

extension AXUIElement {
    static func of(_ app: NSRunningApplication) -> AXUIElement {
        let element = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(element, 1) // 应用没反应时不跟着卡住
        return element
    }
    func read<T>(_ name: String, _: T.Type = T.self) -> T? {
        var value: CFTypeRef?
        return AXUIElementCopyAttributeValue(self, name as CFString, &value) == .success ? value as? T : nil
    }
    func element(_ name: String) -> AXUIElement? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(self, name as CFString, &value) == .success, let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }
    func many(_ names: [String]) -> [Any?] {
        var values: CFArray?
        guard AXUIElementCopyMultipleAttributeValues(self, names as CFArray, [], &values) == .success, let all = values as? [Any], all.count == names.count else { return names.map { _ in nil } }
        return all.map { one in
            let ref = one as CFTypeRef
            return CFGetTypeID(ref) == AXValueGetTypeID() && AXValueGetType(ref as! AXValue) == .axError || ref is NSNull ? nil : one
        }
    }
    @discardableResult func set(_ name: String, _ value: CFTypeRef) -> Bool { AXUIElementSetAttributeValue(self, name as CFString, value) == .success }
    @discardableResult func act(_ name: String) -> Bool { AXUIElementPerformAction(self, name as CFString) == .success }
    var kids: [AXUIElement] { self.read(kAXChildrenAttribute) ?? [] }
    /// 左上角是主屏的 0,0。
    var frame: CGRect? {
        get {
            guard let at: AXValue = read(kAXPositionAttribute), let big: AXValue = read(kAXSizeAttribute) else { return nil }
            var (point, size) = (CGPoint.zero, CGSize.zero)
            return AXValueGetValue(at, .cgPoint, &point) && AXValueGetValue(big, .cgSize, &size) ? CGRect(origin: point, size: size) : nil
        }
        set {
            guard let newValue else { return }
            var (point, size) = (newValue.origin, newValue.size)
            // 先改大小再挪再改一次：从小屏挪到大屏时，第一次会被夹住
            let big = AXValueCreate(.cgSize, &size)!
            set(kAXSizeAttribute, big)
            set(kAXPositionAttribute, AXValueCreate(.cgPoint, &point)!)
            set(kAXSizeAttribute, big)
        }
    }
}
/// 从左上角往下算的坐标，换成 AppKit 从左下角往上算的。
func flip(_ rect: CGRect) -> CGRect { CGRect(x: rect.minX, y: (NSScreen.screens.first?.frame.maxY ?? 0) - rect.maxY, width: rect.width, height: rect.height) }
var mouseScreen: NSScreen { NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main ?? NSScreen.screens[0] }

/// 收拾好再走：标准输入关了、被停掉、正常退出，都走这里。
private var leaving: [() -> Void] = []
private var sources: [DispatchSourceSignal] = []
func onLeave(_ job: @escaping () -> Void) {
    if leaving.isEmpty {
        atexit { leaving.forEach { $0() }; leaving = [] }
        for number in [SIGTERM, SIGINT, SIGHUP] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler { exit(0) }
            source.resume()
            sources.append(source)
        }
    }
    leaving.append(job)
}

/// 一小条提示，浮在所有窗口上面，不收点击。
final class Hint {
    private let window = Cover(.zero, level: .statusBar)
    private let words = NSTextField(labelWithString: "")
    private var timer: Timer?
    init(size: CGFloat = 13) {
        window.title = "Atlas Hint" // 录屏认这个名字，不录进去
        let glass = NSVisualEffectView()
        (glass.material, glass.state, glass.blendingMode) = (.hudWindow, .active, .behindWindow)
        glass.wantsLayer = true
        glass.layer?.cornerRadius = size * 0.6
        glass.layer?.masksToBounds = true
        words.font = .systemFont(ofSize: size, weight: .medium)
        words.maximumNumberOfLines = 4
        words.translatesAutoresizingMaskIntoConstraints = false
        glass.addSubview(words)
        let pad = size * 0.75
        NSLayoutConstraint.activate([words.leadingAnchor.constraint(equalTo: glass.leadingAnchor, constant: pad), words.trailingAnchor.constraint(equalTo: glass.trailingAnchor, constant: -pad), words.topAnchor.constraint(equalTo: glass.topAnchor, constant: pad * 0.6), words.bottomAnchor.constraint(equalTo: glass.bottomAnchor, constant: -pad * 0.6)])
        (window.contentView, window.ignoresMouseEvents) = (glass, true)
    }
    /// `center` 是中心点；不写就在鼠标右下边。`seconds` 是 0 就一直在。
    func show(_ text: String, center: NSPoint? = nil, seconds: Double = 1) {
        words.stringValue = text
        let size = window.contentView!.fittingSize
        let mouse = NSEvent.mouseLocation
        let at = center.map { NSPoint(x: $0.x - size.width / 2, y: $0.y - size.height / 2) } ?? NSPoint(x: mouse.x + 14, y: mouse.y - size.height - 14)
        window.setFrame(NSRect(origin: at, size: size), display: true)
        window.orderFrontRegardless()
        timer?.invalidate()
        if seconds > 0 { timer = .scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in self?.hide() } }
    }
    func hide() { window.orderOut(nil) }
}
