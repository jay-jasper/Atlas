// 按下的键写成 ⌘⇧K 这样。
import AppKit

private let named: [UInt16: String] = [36: "↩", 48: "⇥", 49: "␣", 51: "⌫", 53: "⎋", 76: "⌤", 115: "↖", 116: "⇞", 117: "⌦", 119: "↘", 121: "⇟", 123: "←", 124: "→", 125: "↓", 126: "↑", 122: "F1", 120: "F2", 99: "F3", 118: "F4", 96: "F5", 97: "F6", 98: "F7", 100: "F8", 101: "F9", 109: "F10", 103: "F11", 111: "F12"]
/// 平常只认带 ⌘⌃⌥ 的组合，打的字不算。`all` 才连打字也算。
func combo(_ event: NSEvent, all: Bool = false) -> String? {
    let f = event.modifierFlags
    let plain = f.intersection([.command, .control, .option]).isEmpty
    guard all || !plain else { return nil }
    // 打字时照打出来的写，⇧ 不用再标
    if plain, named[event.keyCode] == nil { return event.characters.flatMap { $0.isEmpty ? nil : $0 } }
    guard let key = named[event.keyCode] ?? event.charactersIgnoringModifiers?.uppercased(), !key.isEmpty else { return nil }
    return (f.contains(.control) ? "⌃" : "") + (f.contains(.option) ? "⌥" : "") + (f.contains(.shift) ? "⇧" : "") + (f.contains(.command) ? "⌘" : "") + key
}
