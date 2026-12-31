// 电池，和让电脑先别睡。
import AppKit
import IOKit.ps
import IOKit.pwr_mgt

/// 没有电池的电脑是空的。
func battery() -> Any? {
    guard let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(), let list = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef] else { return nil }
    let all = list.compactMap { IOPSGetPowerSourceDescription(info, $0)?.takeUnretainedValue() as? [String: Any] }
    guard let one = all.first(where: { $0[kIOPSTypeKey] as? String == kIOPSInternalBatteryType }), let now = one[kIOPSCurrentCapacityKey] as? Int else { return nil }
    var out: [String: Any] = ["percent": now, "plugged": one[kIOPSPowerSourceStateKey] as? String == kIOPSACPowerValue, "charging": one[kIOPSIsChargingKey] as? Bool ?? false]
    // 系统还没算好时是 -1
    if let left = one[kIOPSTimeToEmptyKey] as? Int, left > 0 { out["minutesLeft"] = left }
    if let left = one[kIOPSTimeToFullChargeKey] as? Int, left > 0 { out["minutesToFull"] = left }
    return out
}
let powerChanges = Source { source in
    let me = Unmanaged.passUnretained(source).toOpaque()
    guard let heard = IOPSNotificationCreateRunLoopSource({ me in
        guard let me else { return }
        Unmanaged<Source>.fromOpaque(me).takeUnretainedValue().say(battery() ?? NSNull())
    }, me)?.takeRetainedValue() else { throw Trouble("unsupported:") }
    CFRunLoopAddSource(CFRunLoopGetMain(), heard, .commonModes)
    DispatchQueue.main.async { source.say(battery() ?? NSNull()) }
    return { CFRunLoopSourceInvalidate(heard) }
}

/// 开着这件活就不睡。程序没了，系统会自己把请求撤掉，所以不会忘了放开。
func stayAwake(_ job: Job) throws {
    let kinds = [kIOPMAssertionTypePreventUserIdleSystemSleep] + (job.data["screen"] as? Bool == true ? [kIOPMAssertionTypePreventUserIdleDisplaySleep] : [])
    var holds: [IOPMAssertionID] = []
    job.onStop = { holds.forEach { IOPMAssertionRelease($0) } }
    for kind in kinds {
        var id = IOPMAssertionID(0)
        guard IOPMAssertionCreateWithName(kind as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn), "Atlas (\(job.tool))" as CFString, &id) == kIOReturnSuccess else { throw Trouble("failed:awake") }
        holds.append(id)
    }
    job.say(true)
}
