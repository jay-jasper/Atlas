// 正在输密码时，系统不把按键给监听的程序，⌥Tab 会没反应。向系统登记的热键那时照样来，用它兜底。
import AppKit
import Carbon.HIToolbox

/// 密码框占着键盘。
var secret: Bool { IsSecureEventInputEnabled() }

final class HotKeys {
    typealias Key = (code: Int, mods: Int, name: String)
    private var refs: [EventHotKeyRef] = []
    private var names: [UInt32: String] = [:]
    private static var next: UInt32 = 1
    private let run: (String) -> Void
    init(_ run: @escaping (String) -> Void) {
        self.run = run
        var kind = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, me in
            var id = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
            let keys = Unmanaged<HotKeys>.fromOpaque(me!).takeUnretainedValue()
            guard let name = keys.names[id.id] else { return OSStatus(eventNotHandledErr) }
            keys.run(name)
            return noErr
        }, 1, &kind, Unmanaged.passUnretained(self).toOpaque(), nil)
    }
    func hold(_ keys: [Key]) {
        release()
        for (code, mods, name) in keys {
            var ref: EventHotKeyRef?
            let id = HotKeys.next
            HotKeys.next += 1
            guard RegisterEventHotKey(UInt32(code), UInt32(mods), EventHotKeyID(signature: 0x4154_5357, id: id), GetApplicationEventTarget(), 0, &ref) == noErr, let ref else { continue }
            refs.append(ref)
            names[id] = name
        }
    }
    func release() {
        refs.forEach { UnregisterEventHotKey($0) }
        (refs, names) = ([], [:])
    }
}
