import AppKit
import IOKit
import IOKit.ps

/// 系统设置里显示的那个百分比和状态，只能问它自己。
func official() -> (health: Int?, condition: String?) {
    guard let text = try? must("/usr/sbin/system_profiler", ["SPPowerDataType", "-json"]), let d = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
          let parts = d["SPPowerDataType"] as? [[String: Any]], let info = parts.compactMap({ $0["sppower_battery_health_info"] as? [String: Any] }).first else { return (nil, nil) }
    let health = (info["sppower_battery_health_maximum_capacity"] as? String).flatMap { Int($0.filter(\.isNumber)) }
    return (health, info["sppower_battery_health"] as? String)
}
once([
    "show": { _ in
        guard let b = Entry.all("AppleSmartBattery").first, b.bool("BatteryInstalled") || b.int("DesignCapacity") != nil else { throw Problem("这台电脑没有电池", "This Mac has no battery") }
        let inside = b["BatteryData"] as? [String: Any] ?? [:]
        let number = { (key: String) in b.int(key) ?? (inside[key] as? NSNumber)?.intValue }
        let (volts, amps) = (Double(number("Voltage") ?? 0) / 1000, Double(number("InstantAmperage") ?? number("Amperage") ?? 0) / 1000)
        let (health, condition) = official()
        let adapter = IOPSCopyExternalPowerAdapterDetails()?.takeRetainedValue() as? [String: Any]
        let words = ["Good": say("正常", "Normal"), "Normal": say("正常", "Normal"), "Fair": say("建议维修", "Service recommended"), "Poor": say("建议维修", "Service recommended"), "Check Battery": say("建议维修", "Service recommended")]
        var out: [String: Any] = ["cycles": number("CycleCount") ?? 0, "watts": volts * amps, "plugged": b.bool("ExternalConnected"), "charging": b.bool("IsCharging")]
        if let health { out["health"] = health }
        if let condition { out["condition"] = words[condition] ?? condition }
        if let t = number("Temperature") { out["heat"] = Double(t) / 100 }
        if let full = number("NominalChargeCapacity") ?? number("AppleRawMaxCapacity"), let first = number("DesignCapacity") { (out["full"], out["first"]) = (full, first) }
        if let most = number("DesignCycleCount9C") { out["most"] = most }
        if let w = adapter?[kIOPSPowerAdapterWattsKey] as? Int { out["adapter"] = w }
        if let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(), let list = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef], let one = list.compactMap({ IOPSGetPowerSourceDescription(info, $0)?.takeUnretainedValue() as? [String: Any] }).first {
            out["level"] = one[kIOPSCurrentCapacityKey] as? Int ?? 0
            let left = one[b.bool("IsCharging") ? kIOPSTimeToFullChargeKey : kIOPSTimeToEmptyKey] as? Int ?? -1
            if left > 0 { out["left"] = left }
        }
        return out
    },
    "settings": { _ in NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.Battery-Settings.extension")!) },
])
