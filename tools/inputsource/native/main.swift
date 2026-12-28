import AppKit
import Carbon

if CommandLine.arguments.dropFirst().first != "stay" {
    once(["apps": { _ in appList() }, "sources": { _ in Source.all.map { ["id": $0.id, "name": $0.name] } }])
}
var options: [String: Any] = [:]
var on: Bool { options["on"] as? Bool ?? false }
let hint = Hint(size: 15)
/// 我们最近换成的，和换了几次：别的程序一直换回去就停手。
var changedTo = (id: "", at: Date.distantPast)
var fights: [Date] = []
var quietUntil = Date.distantPast

func want(_ app: String) -> String? {
    if let rule = (options["rules"] as? [String: String])?[app] { return rule }
    guard options["remember"] as? Bool ?? true else { return options["other"] as? String }
    return (options["last"] as? [String: String])?[app] ?? options["other"] as? String
}
func use(_ id: String, _ app: NSRunningApplication?, _ tries: Int = 0) {
    guard Source.now.id != id, let source = Source.all.first(where: { $0.id == id }) else { return }
    changedTo = (id, Date())
    TISSelectInputSource(source.ref)
    // 系统说换了，不一定真换了：过一会儿读回来，不对再试一次
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
        guard front.app == app else { return }
        let now = Source.now
        if now.id == id {
            tell(["app": app?.bundleIdentifier ?? "", "name": app?.localizedName ?? "", "to": now.name, "ok": true])
            if options["hint"] as? Bool ?? true { hint.show(now.short) }
        } else if tries == 0 { use(id, app, 1) } else {
            tell(["app": app?.bundleIdentifier ?? "", "name": app?.localizedName ?? "", "to": source.name, "ok": false])
        }
    }
}
front.changed.append {
    guard on, Date() > quietUntil, let id = want(front.id), !id.isEmpty else { return }
    use(id, front.app)
}
DistributedNotificationCenter.default().addObserver(forName: .init(kTISNotifySelectedKeyboardInputSourceChanged as String), object: nil, queue: .main) { _ in
    guard on else { return }
    let now = Source.now
    guard now.id != changedTo.id || Date().timeIntervalSince(changedTo.at) > 0.6 else {
        return
    }
    // 刚换完就被换走，不是用户按的
    if Date().timeIntervalSince(changedTo.at) < 0.6 {
        fights = fights.filter { Date().timeIntervalSince($0) < 10 } + [Date()]
        if fights.count >= 3 {
            (fights, quietUntil) = ([], Date().addingTimeInterval(300))
            tell(["fight": NSWorkspace.shared.runningApplications.filter { ["Input Source Pro", "KeyboardHolder", "LockIME", "Karabiner-Elements", "SwitchKey", "ShowyEdge", "Kawa"].contains($0.localizedName ?? "") }.compactMap(\.localizedName)])
        }
        return
    }
    // 用户自己换的，记住这个应用用哪个
    if options["remember"] as? Bool ?? true, (options["rules"] as? [String: String])?[front.id] == nil, !front.id.isEmpty { tell(["learn": front.id, "source": now.id]) }
    if options["hint"] as? Bool ?? true { hint.show(now.short) }
}
listen { message in options = message }
stay()
