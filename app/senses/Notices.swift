// 换窗口的面板、程序坞预览、快捷键单子共用的：听系统的通知、换下来的监听、登记系统快捷键。用完都收干净。
import AppKit
import Carbon.HIToolbox

/// 听着的系统通知，一起不听。都在主线程上。
final class Notices {
    private var all: [NSObjectProtocol] = []
    func on(_ name: NSNotification.Name, _ run: @escaping () -> Void) {
        all.append(NSWorkspace.shared.notificationCenter.addObserver(forName: name, object: nil, queue: .main) { _ in run() })
    }
    /// 换了最前面的应用。先碰一下 `front`，它登记在前，轮到这里时已经是新的。
    func onFront(_ run: @escaping () -> Void) {
        _ = front.app
        on(NSWorkspace.didActivateApplicationNotification, run)
    }
    func close() {
        all.forEach(NSWorkspace.shared.notificationCenter.removeObserver)
        all = []
    }
}

/// 换下来的监听：系统那边还拿着它的地址，放掉会崩，所以跟着程序一起没。
/// 权限收走又给过，旧的开不起来，要换新的。
enum OldTaps {
    private static var all: [Tap] = []
    static func keep(_ tap: Tap?) {
        guard let tap else { return }
        tap.on = false
        all.append(tap)
    }
}

/// 密码框占着键盘。
var typingSecret: Bool { IsSecureEventInputEnabled() }

/// 向系统登记的快捷键：不用听键盘，正在输密码时也来。
final class HotKeys {
    typealias Key = (code: Int, mods: Int, name: String)
    private var refs: [EventHotKeyRef] = []
    private var names: [UInt32: String] = [:]
    private var handler: EventHandlerRef?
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
        }, 1, &kind, Unmanaged.passUnretained(self).toOpaque(), &handler)
    }
    deinit {
        release()
        handler.map { _ = RemoveEventHandler($0) }
    }
    var held: Bool { !refs.isEmpty }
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
