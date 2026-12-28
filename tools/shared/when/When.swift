// 电脑现在是什么情形：接了什么、在哪个网络、多久没人动。自动化和场景共用。
import AppKit
import CoreAudio
import IOKit.ps
import Network
import SystemConfiguration

func externalDisplays() -> Int { NSScreen.screens.count { CGDisplayIsBuiltin(($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID) ?? 0) == 0 } }
/// 插着电没有，电量百分之几。没有电池的一直算插着。
func power() -> (plugged: Bool, percent: Int?) {
    let info = IOPSCopyPowerSourcesInfo().takeRetainedValue()
    let kind = IOPSGetProvidingPowerSourceType(info)?.takeUnretainedValue() as String?
    let sources = IOPSCopyPowerSourcesList(info).takeRetainedValue() as [CFTypeRef]
    let battery = sources.compactMap { IOPSGetPowerSourceDescription(info, $0)?.takeUnretainedValue() as? [String: Any] }.first { $0[kIOPSTypeKey] as? String == kIOPSInternalBatteryType }
    return (kind != kIOPSBatteryPowerValue, battery?[kIOPSCurrentCapacityKey] as? Int)
}
/// 现在的网络。Wi-Fi 的名字要定位权限；这里只拿系统算好的一段指纹，看不出是哪、是谁的，够认出"还是那个网络"。
func network() -> String? {
    guard let whole = SCDynamicStoreCopyValue(nil, "State:/Network/Global/IPv4" as CFString) as? [String: Any], let service = whole["PrimaryService"] as? String,
          let one = SCDynamicStoreCopyValue(nil, "State:/Network/Service/\(service)/IPv4" as CFString) as? [String: Any], let hash = one["NetworkSignatureHash"] as? Data else { return nil }
    return hash.map { String(format: "%02x", $0) }.joined()
}
func idleSeconds() -> Double { [CGEventType.mouseMoved, .keyDown, .leftMouseDown, .scrollWheel].map { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0) }.min() ?? 0 }
var screenLocked: Bool { (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool ?? false }

/// `07:30` 是一天里的第几分钟。
func minute(_ text: String) -> Int? {
    let parts = text.split(separator: ":").compactMap { Int($0) }
    guard parts.count == 2, (0..<24).contains(parts[0]), (0..<60).contains(parts[1]) else { return nil }
    return parts[0] * 60 + parts[1]
}
/// `days` 是 `all`、`work` 或 `rest`。
func fits(_ days: String, _ date: Date) -> Bool {
    let weekend = Calendar(identifier: .gregorian).isDateInWeekend(date)
    return days == "work" ? !weekend : days == "rest" ? weekend : true
}
func fits(_ days: String, from: String, to: String, _ date: Date) -> Bool {
    guard let a = minute(from), let b = minute(to) else { return false }
    let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
    let now = parts.hour! * 60 + parts.minute!
    if a <= b { return now >= a && now < b && fits(days, date) }
    // 过夜的：后半夜算前一天
    return now >= a ? fits(days, date) : now < b && fits(days, date.addingTimeInterval(-86400))
}
/// 情形可能变了，叫一声。`what` 是哪一类。
final class Watch {
    private let monitor = NWPathMonitor()
    private var source: CFRunLoopSource?
    private let changed: (String, NSRunningApplication?) -> Void
    init(_ changed: @escaping (String, NSRunningApplication?) -> Void) {
        self.changed = changed
        let work = NSWorkspace.shared.notificationCenter
        for (name, what) in [(NSWorkspace.didLaunchApplicationNotification, "launch"), (NSWorkspace.didTerminateApplicationNotification, "quit"), (NSWorkspace.didActivateApplicationNotification, "front"), (NSWorkspace.didWakeNotification, "wake")] {
            work.addObserver(forName: name, object: nil, queue: .main) { changed(what, $0.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication) }
        }
        DistributedNotificationCenter.default().addObserver(forName: Notification.Name("com.apple.screenIsUnlocked"), object: nil, queue: .main) { _ in changed("unlock", nil) }
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in changed("display", nil) }
        monitor.pathUpdateHandler = { _ in DispatchQueue.main.asyncAfter(deadline: .now() + 2) { changed("network", nil) } }
        monitor.start(queue: .main)
        source = IOPSNotificationCreateRunLoopSource({ me in Unmanaged<Watch>.fromOpaque(me!).takeUnretainedValue().changed("power", nil) }, Unmanaged.passUnretained(self).toOpaque())?.takeRetainedValue()
        if let source { CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes) }
    }
}
