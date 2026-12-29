import AppKit
import Carbon

var (all, place) = (false, "bottom")
let hint = Hint(size: 26)
var (last, times, at) = ("", 0, Date.distantPast)
func show(_ text: String) {
    // 一样的连着按，写成 ×3；打字就接着写
    let soon = Date().timeIntervalSince(at) < 1.2
    let typed = text.count == 1 && last.count < 30 && !last.contains { "⌘⌃⌥".contains($0) } && all
    if soon, text == last, !typed { times += 1 } else { (last, times) = (soon && typed ? last + text : text, 1) }
    at = Date()
    let area = mouseScreen.visibleFrame
    hint.show(times > 1 ? "\(last)  ×\(times)" : last, center: NSPoint(x: area.midX, y: place == "top" ? area.maxY - 60 : area.minY + 70), seconds: 1.6)
}
let tap = Tap([.keyDown]) { _, event in
    // 在输密码时什么都不显示
    guard !IsSecureEventInputEnabled(), let key = NSEvent(cgEvent: event) else { return event }
    if let text = combo(key, all: all) { DispatchQueue.main.async { show(text) } }
    return event
}
listen { message in
    (all, place) = (message["all"] as? Bool ?? false, message["place"] as? String ?? "bottom")
    // 改设置也会再说一遍，已经开着就不用再报
    allowed { if !tap.on { tap.on = true; tell(["ready": true]) } }
}
stay()
