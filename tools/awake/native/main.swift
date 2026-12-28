import AppKit
import IOKit.ps
import IOKit.pwr_mgt

/// 一直开着：收到 `on` 就不让系统睡，收到 `off`、到时间、应用退出、电量低就放开。
/// 程序没了，系统会自己把它的请求撤掉，所以不会忘了关。
final class Awake {
    var holds: [IOPMAssertionID] = []
    var timer: Timer?
    var until: Date?
    var app: NSRunningApplication?
    var least = 0

    func on(_ wanted: [String: Any]) {
        release()
        var types = [kIOPMAssertionTypePreventUserIdleSystemSleep]
        if wanted["screen"] as? Bool == true { types.append(kIOPMAssertionTypePreventUserIdleDisplaySleep) }
        for type in types {
            var id = IOPMAssertionID(0)
            guard IOPMAssertionCreateWithName(type as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn), "Atlas" as CFString, &id) == kIOReturnSuccess else {
                release()
                return tell(["on": false, "why": "failed"])
            }
            holds.append(id)
        }
        until = (wanted["until"] as? Double).map { Date(timeIntervalSince1970: $0 / 1000) }
        least = wanted["least"] as? Int ?? 0
        if let pid = wanted["app"] as? Int32 {
            app = NSRunningApplication(processIdentifier: pid)
            if app == nil { return off("app") }
        }
        timer = .scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.check() }
        check()
    }
    func check() {
        guard !holds.isEmpty else { return }
        if let until, until <= Date() { return off("time") }
        if let app, app.isTerminated { return off("app") }
        if let left = battery(), left < least { return off("battery") }
    }
    func release() {
        holds.forEach { IOPMAssertionRelease($0) }
        holds = []
        timer?.invalidate()
        (timer, until, app) = (nil, nil, nil)
    }
    func off(_ why: String) {
        release()
        tell(["on": false, "why": why])
    }
    /// 用电池时还剩百分之几；插着电是空的。
    func battery() -> Int? {
        guard let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(), IOPSGetProvidingPowerSourceType(info)?.takeUnretainedValue() as String? == kIOPSBatteryPowerValue,
              let list = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef] else { return nil }
        return list.compactMap { (IOPSGetPowerSourceDescription(info, $0)?.takeUnretainedValue() as? [String: Any])?[kIOPSCurrentCapacityKey] as? Int }.first
    }
}

if CommandLine.arguments.dropFirst().first == "apps" {
    let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
    tell(apps.map { ["pid": $0.processIdentifier, "name": $0.localizedName ?? "", "icon": picture($0.icon, 32) ?? ""] as [String: Any] })
    exit(0)
}
let awake = Awake()
listen { message in
    if message["on"] as? Bool == true { awake.on(message) } else { awake.off("asked") }
}
stay()
