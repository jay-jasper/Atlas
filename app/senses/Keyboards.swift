// 输入法：有哪些、现在是哪个、换。系统的这些函数只能在主线程上叫。
import AppKit
import Carbon

struct Keyboard {
    let ref: TISInputSource
    private func text(_ key: CFString) -> String? { TISGetInputSourceProperty(ref, key).map { Unmanaged<CFString>.fromOpaque($0).takeUnretainedValue() as String } }
    var id: String { text(kTISPropertyInputSourceID) ?? "" }
    var name: String { text(kTISPropertyLocalizedName) ?? id }
    /// 提示里写的短名字。
    var short: String {
        let all = TISGetInputSourceProperty(ref, kTISPropertyInputSourceLanguages).map { Unmanaged<CFArray>.fromOpaque($0).takeUnretainedValue() as? [String] ?? [] }
        let language = all?.first ?? ""
        switch language.prefix(2) {
        case "zh": return "中"
        case "ja": return "あ"
        case "ko": return "한"
        default: return language.isEmpty ? name : language.prefix(2).uppercased()
        }
    }
    var about: [String: Any] { ["id": id, "name": name, "short": short] }
    static var now: Keyboard { Keyboard(ref: TISCopyCurrentKeyboardInputSource().takeRetainedValue()) }
    /// 能选的，不含表情、手写那些。
    static var all: [Keyboard] {
        let want = [kTISPropertyInputSourceCategory: kTISCategoryKeyboardInputSource as Any, kTISPropertyInputSourceIsSelectCapable: true] as CFDictionary
        return (TISCreateInputSourceList(want, false)?.takeRetainedValue() as? [TISInputSource] ?? []).map(Keyboard.init)
    }
}
func keyboards() -> Any { DispatchQueue.main.sync { Keyboard.all.map(\.about) } }
/// 换成这个。`in` 是只在这个应用还在最前面时才换，已经走开了就不管，答 `null`。
func useKeyboard(_ job: Job) throws -> Any? {
    let (id, app) = (try job.text("id"), job.data["in"] as? String)
    let away = { app != nil && NSWorkspace.shared.frontmostApplication?.bundleIdentifier != app }
    // 系统说换了，不一定真换了：过一会儿读回来，不对再试一次
    for _ in 0..<2 {
        let was: Keyboard? = try DispatchQueue.main.sync {
            if away() { return nil }
            let now = Keyboard.now
            if now.id == id { return now }
            guard let wanted = Keyboard.all.first(where: { $0.id == id }) else { throw Trouble("gone:\(id)") }
            TISSelectInputSource(wanted.ref)
            return now
        }
        guard let was else { return nil }
        if was.id == id { return was.about.merging(["changed": false, "ok": true]) { $1 } }
        usleep(120_000)
        let now: [String: Any]? = DispatchQueue.main.sync { away() ? nil : Keyboard.now.about }
        guard let now else { return nil }
        if now["id"] as? String == id { return now.merging(["changed": true, "ok": true]) { $1 } }
    }
    return DispatchQueue.main.sync { Keyboard.all.first { $0.id == id }?.about.merging(["changed": false, "ok": false]) { $1 } }
}
let keyboardChanges = Source { source in
    let center = DistributedNotificationCenter.default()
    let one = center.addObserver(forName: .init(kTISNotifySelectedKeyboardInputSourceChanged as String), object: nil, queue: .main) { _ in source.say(Keyboard.now.about) }
    source.say(Keyboard.now.about)
    return { center.removeObserver(one) }
}
