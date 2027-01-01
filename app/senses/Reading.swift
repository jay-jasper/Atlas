// 看别的应用的界面：把窗口里有什么收成一棵小树。要系统的“辅助功能”。动手的在 Handling.swift，只算数的在 ReadingRules.swift。
// 密码框只说有这么一个，里面的字从来不问。
import AppKit

enum Reading {
    static let looks = Looks<AXUIElement>()
    /// 每问一句最多等多久；整次最多多久。
    private static let (patience, whole): (Float, Double) = (1, 4)

    /// 没单独说的也最多等这么久，不然系统等六秒。
    private static let calm: Void = { AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), patience) }()
    static func need() throws { guard AXIsProcessTrusted() else { throw Trouble("system:accessibility") }; calm }

    // MARK: 碰不碰得

    /// Atlas、我们自己，和 Atlas 开的别的小程序。
    private static func ours(_ pid: pid_t) -> Bool {
        let parent = getppid()
        return pid == getpid() || parent > 1 && (pid == parent || info(pid).map { Int32($0.pbi_ppid) == parent } ?? false)
    }
    static func barred(_ pid: pid_t) -> Bool {
        if ours(pid) { return true }
        let place = path(pid)
        let around = Untouchable.homes(place).map { home in
            // 不用 `Bundle`：它会一直记着
            NSDictionary(contentsOf: URL(fileURLWithPath: home).appendingPathComponent("Contents/Info.plist"))?["CFBundleIdentifier"] as? String ?? ""
        }
        return Untouchable.holds([NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? ""] + around, place)
    }
    static func pid(of one: AXUIElement) -> pid_t {
        var pid: pid_t = 0
        return AXUIElementGetPid(one, &pid) == .success ? pid : 0
    }

    // MARK: 读一个

    private static let asked = [
        kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXPlaceholderValueAttribute, kAXHelpAttribute, kAXTitleUIElementAttribute,
        kAXEnabledAttribute, kAXFocusedAttribute, kAXPositionAttribute, kAXSizeAttribute, kAXSelectedAttribute, kAXMenuItemMarkCharAttribute, "AXContainsProtectedContent", kAXChildrenAttribute,
    ]
    /// 这几种才有值好读。
    private static let valued: Set<String> = ["button", "text", "field", "checkbox", "radio", "tab", "slider", "cell", "other"]
    /// 一个父级下面最多读几个；更多的只看露在外面的。
    private static let crowd = 300

    private static func box(_ at: Any?, _ size: Any?) -> CGRect? {
        guard let at = at.map({ $0 as CFTypeRef }), let size = size.map({ $0 as CFTypeRef }), CFGetTypeID(at) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
        var (point, big) = (CGPoint.zero, CGSize.zero)
        guard AXValueGetValue(at as! AXValue, .cgPoint, &point), AXValueGetValue(size as! AXValue, .cgSize, &big) else { return nil }
        // 有的应用给的数不像话，转成整数会崩
        let all = [point.x, point.y, big.width, big.height]
        return all.allSatisfy { $0.isFinite && abs($0) < 1_000_000 } ? CGRect(origin: point, size: big) : nil
    }
    private static func text(_ value: Any?) -> String {
        switch value {
        case let text as String: return text
        case let text as NSAttributedString: return text.string
        case let number as NSNumber: return number.stringValue
        default: return ""
        }
    }
    /// 里面的字。密码框不问，叫之前看过了这里也再看一次。
    static func value(of one: AXUIElement, most: Int? = nil) -> String {
        let kind = one.many([kAXRoleAttribute, kAXSubroleAttribute, "AXContainsProtectedContent"])
        guard kind[0] != nil, kind[1] as? String != kAXSecureTextFieldSubrole, kind[2] as? Bool != true else { return "" }
        return plain(one, kind[0] as? String ?? "", most)
    }
    private static func plain(_ one: AXUIElement, _ role: String, _ most: Int?) -> String {
        // 整篇文章只要前面一段，不让对方全给过来
        if let most, role == kAXTextAreaRole, let count: Int = one.read(kAXNumberOfCharactersAttribute), count > most {
            var (range, said) = (CFRange(location: 0, length: most), CFTypeRef?.none)
            if AXUIElementCopyParameterizedAttributeValue(one, kAXStringForRangeParameterizedAttribute as CFString, AXValueCreate(.cfRange, &range)!, &said) == .success, let text = said as? String { return text }
        }
        var value: CFTypeRef?
        return AXUIElementCopyAttributeValue(one, kAXValueAttribute as CFString, &value) == .success ? text(value) : ""
    }
    /// 读一个和它的孩子。已经没了、没反应的是空的。
    static func piece(_ one: AXUIElement) -> (piece: Piece, kids: [AXUIElement])? {
        AXUIElementSetMessagingTimeout(one, patience)
        let all = one.many(asked)
        guard let kind = all[0] as? String else { return nil }
        let sub = all[1] as? String ?? ""
        var (now, kids) = (Piece(), all[14] as? [AXUIElement] ?? [])
        now.role = Piece.role(kind, sub)
        now.secret = sub == kAXSecureTextFieldSubrole || all[13] as? Bool == true
        (now.on, now.focused, now.box) = (all[7] as? Bool ?? true, all[8] as? Bool ?? false, box(all[9], all[10]))
        now.name = [2, 3].lazy.map { text(all[$0]) }.first { !$0.isEmpty } ?? ""
        if now.name.isEmpty, let label = all[6].map({ $0 as CFTypeRef }), CFGetTypeID(label) == AXUIElementGetTypeID() {
            // 名字写在旁边的另一行字上
            let label = label as! AXUIElement
            AXUIElementSetMessagingTimeout(label, patience)
            now.name = value(of: label, most: Piece.long)
        }
        if now.name.isEmpty { now.name = [4, 5].lazy.map { text(all[$0]) }.first { !$0.isEmpty } ?? "" }
        if now.secret { kids = [] } else if valued.contains(now.role) {
            let value = plain(one, kind, Piece.long)
            switch now.role {
            case "text": now.name = value.isEmpty ? now.name : value
            case "checkbox", "radio", "tab": now.value = Int(value).map(Piece.ticked) ?? ""
            default: now.value = value
            }
        }
        if ["row", "cell", "item"].contains(now.role), now.value.isEmpty, all[11] as? Bool == true || !text(all[12]).isEmpty { now.value = "on" }
        (now.name, now.value) = (Piece.short(now.name.trimmingCharacters(in: .whitespacesAndNewlines)), Piece.short(now.value))
        // 表格的列里又是一遍同样的格子
        if now.role == "list", kids.count > 1 {
            let columns = [AXUIElement](one.read(kAXColumnsAttribute) ?? [])
            if !columns.isEmpty { kids.removeAll { kid in columns.contains { CFEqual($0, kid) } } }
        }
        if kids.count > crowd {
            let shown = [kAXVisibleRowsAttribute, kAXVisibleChildrenAttribute].lazy.compactMap { one.read($0, [AXUIElement].self) }.first { !$0.isEmpty }
            kids = Array((shown ?? kids).prefix(crowd))
            now.more = true
        }
        return (now, kids)
    }

    // MARK: 看一次

    /// 用户正在用的那个。Atlas 自己的窗口在前面时，是它下面那个。
    private static func front() throws -> NSRunningApplication {
        if let app = NSWorkspace.shared.frontmostApplication, !ours(app.processIdentifier) { return app }
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        for one in list where one[kCGWindowLayer as String] as? Int == 0 {
            guard let pid = one[kCGWindowOwnerPID as String] as? pid_t, !ours(pid), let app = NSRunningApplication(processIdentifier: pid), app.activationPolicy == .regular else { continue }
            return app
        }
        throw Trouble("gone:app")
    }
    /// 网页做的应用（Electron）平时不说窗口里有什么，要先告诉它有人要看。别的应用不认这一句，没有影响。
    private static func wake(_ app: AXUIElement, _ who: String) {
        enum Woken { static var (all, lock) = (Set<String>(), NSLock()) }
        guard Woken.lock.withLock({ Woken.all.insert(who).inserted }), app.set("AXManualAccessibility", kCFBooleanTrue) else { return }
        usleep(400_000)
    }
    static func look(_ job: Job) throws -> Any? {
        try need()
        let (id, from) = (Looks<AXUIElement>.fresh(), Date())
        let (pid, born, app, number, title, kids): (pid_t, String, String, String, String, [AXUIElement])
        if let ref = job.data["within"] as? String {
            let (page, _, one, _) = try again(ref, job)
            (pid, born, app, number) = (page.pid, page.born, page.app, NSRunningApplication(processIdentifier: page.pid)?.bundleIdentifier ?? "")
            title = text(one.element(kAXWindowAttribute)?.many([kAXTitleAttribute])[0])
            kids = piece(one)?.kids ?? []
        } else {
            let found: NSRunningApplication
            if let asked = job.data["pid"] as? Int {
                guard let one = Int32(exactly: asked).flatMap(NSRunningApplication.init(processIdentifier:)), !one.isTerminated else { throw Trouble("gone:app") }
                found = one
            } else { found = try front() }
            (pid, app, number) = (found.processIdentifier, found.localizedName ?? "", found.bundleIdentifier ?? "")
            born = started(pid)
            guard !barred(pid) else { throw Trouble("denied:guarded") }
            let top = AXUIElementCreateApplication(pid)
            AXUIElementSetMessagingTimeout(top, patience)
            // 先问一句它是什么：没反应的在这里就知道，Chrome 也是听到这一句才开始说网页里有什么
            var role: CFTypeRef?
            switch AXUIElementCopyAttributeValue(top, kAXRoleAttribute as CFString, &role) {
            case .apiDisabled: throw Trouble("system:accessibility")
            case .cannotComplete: throw Trouble("failed:quiet \(app)")
            default: break
            }
            wake(top, "\(pid) \(born)")
            guard let window = [kAXFocusedWindowAttribute, kAXMainWindowAttribute].lazy.compactMap({ top.element($0) }).first ?? top.read(kAXWindowsAttribute, [AXUIElement].self)?.first else { throw Trouble("gone:window") }
            guard let (shown, below) = piece(window) else { throw Trouble("failed:quiet \(app)") }
            (title, kids) = (shown.name, below)
        }
        var (stuck, known) = (false, [pid: false])
        let (end, own) = (from.addingTimeInterval(whole), pid)
        var climb = Climb<AXUIElement>(id, deep: job.data["deep"] as? Int ?? Climb<AXUIElement>.deepest, over: { stuck || job.stopped || Date() > end }) { one in
            // 窗口里可能嵌着别的程序画的一块，例如授权的小窗
            let owner = Self.pid(of: one)
            if owner != own {
                let bad = known[owner] ?? barred(owner)
                known[owner] = bad
                if bad { return nil }
            }
            let start = Date()
            let found = piece(one)
            // 等满了还没回答：后面的也不会答，不一个个等
            if found == nil, Date().timeIntervalSince(start) > Double(patience) * 0.8 { stuck = true }
            return found
        }
        let items = climb.items(kids)
        looks.keep(.init(id: id, tool: job.tool, pid: pid, born: born, app: app, all: climb.all.map { ($0.0, $0.1) }))
        return ["app": app, "pid": Int(pid), "id": number, "window": title, "items": items, "cut": climb.cut || stuck] as [String: Any]
    }

    // MARK: 再认一遍

    /// 动手之前叫。对不上就抛，不猜。
    static func again(_ ref: String, _ job: Job) throws -> (page: Looks<AXUIElement>.Page, n: Int, element: AXUIElement, now: Piece) {
        try need()
        let gone = Trouble("gone:element")
        guard let (page, n) = looks.find(ref, job.tool), started(page.pid) == page.born else { throw gone }
        let (one, was) = page.all[n]
        let owner = pid(of: one)
        guard !barred(page.pid), owner == page.pid || !barred(owner) else { throw Trouble("denied:guarded") }
        guard let now = piece(one)?.piece else { throw gone }
        // 刚变成密码框的也不行，先说清楚是因为这个
        if now.secret, !was.secret { throw Trouble("denied:secret") }
        guard was.same(now) else { throw gone }
        return (page, n, one, now)
    }
}
