import AppKit
import IOKit.ps
import IOKit.pwr_mgt

/// 一直开着：收到 `on` 就不让系统睡，收到 `off`、到时间、应用退出、下载完、拔掉电源、电量低就放开。
/// 程序没了，系统会自己把它的请求撤掉，所以不会忘了关。
final class Awake {
    var holds: [IOPMAssertionID] = []
    var timer: Timer?
    var until: Date?
    var app: NSRunningApplication?
    var least = 0
    var waiting: Waiting?
    var plugged = false

    func on(_ wanted: [String: Any]) {
        release()
        guard hold(wanted) else { return off("failed") }
        until = (wanted["until"] as? Double).map { Date(timeIntervalSince1970: $0 / 1000) }
        plugged = wanted["plugged"] as? Bool ?? false
        if let pid = wanted["app"] as? Int32 {
            app = NSRunningApplication(processIdentifier: pid)
            if app == nil { return off("app") }
        }
        if wanted["downloads"] as? Bool == true {
            guard let found = look() else { return off("folder") }
            let first = Waiting(found, now: Date(), up: ProcessInfo.processInfo.systemUptime)
            guard !first.none else { return off("nothing") }
            waiting = first
        }
        timer = .scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.check() }
        check()
        if !holds.isEmpty { tell(["on": true]) }
    }
    /// 向系统要。开着时改了设置也走这里，别的不变。
    func hold(_ wanted: [String: Any]) -> Bool {
        let old = holds
        holds = []
        defer { old.forEach { IOPMAssertionRelease($0) } }
        least = wanted["least"] as? Int ?? 0
        var types = [kIOPMAssertionTypePreventUserIdleSystemSleep]
        if wanted["screen"] as? Bool == true { types.append(kIOPMAssertionTypePreventUserIdleDisplaySleep) }
        for type in types {
            var id = IOPMAssertionID(0)
            guard IOPMAssertionCreateWithName(type as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn), "Atlas" as CFString, &id) == kIOReturnSuccess else { return false }
            holds.append(id)
        }
        return true
    }
    private func look() -> [String: Mark]? { FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first.flatMap { try? unfinished(in: $0) } }
    func check() {
        guard !holds.isEmpty else { return }
        if let until, until <= Date() { return off("time") }
        if let app, app.isTerminated { return off("app") }
        let left = battery()
        if plugged, left != nil { return off("unplugged") }
        if let left, left < least { return off("battery") }
        if waiting != nil {
            guard let found = look() else { return off("folder") }
            if let why = waiting?.next(found, up: ProcessInfo.processInfo.systemUptime) { return off(why) }
        }
    }
    func release() {
        holds.forEach { IOPMAssertionRelease($0) }
        holds = []
        timer?.invalidate()
        (timer, until, app, waiting, plugged) = (nil, nil, nil, nil, false)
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
if CommandLine.arguments.dropFirst().first == "check" { tell(checkDownloads()); exit(0) }
let awake = Awake()
listen { message in
    switch message["on"] as? Bool {
    case true: awake.on(message)
    case false: awake.off("asked")
    default: if !awake.holds.isEmpty, !awake.hold(message) { awake.off("failed") }
    }
}
stay()
