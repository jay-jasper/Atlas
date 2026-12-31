// 电脑上的接口：插着什么、跑多快、线行不行。
import Foundation

/// 线里的芯片自己报的上限。没有芯片就读不出来。
func cable(_ data: [Data]) -> [String: Any]? {
    guard data.count >= 4, data[3].count == 4 else { return nil }
    let v = data[3].reversed().reduce(UInt32(0)) { $0 << 8 | UInt32($1) }
    let speeds = [480, 5_000, 20_000, 40_000, 80_000]
    let (speed, amps, volts) = (Int(v & 7), Int(v >> 5 & 3), Int(v >> 9 & 3))
    guard speed < speeds.count, amps == 1 || amps == 2 else { return nil }
    // 5 安的线，超过 20 伏才到得了 240 瓦
    return ["mbps": speeds[speed], "watts": amps == 1 ? 60 : volts >= 3 ? 240 : 100]
}
private func watts(_ option: [String: Any]?) -> Int? { (option?["Max Power (mW)"] as? Int).map { Int((Double($0) / 1000).rounded()) } }

func ports() -> [[String: Any]] {
    let sources = Entry.all("IOPortFeaturePowerSource")
    return (Entry.all("AppleHPMInterfaceType10") + Entry.all("AppleHPMInterfaceType11")).map { port in
        let (type, number) = (port.text("PortTypeDescription") ?? "USB-C", port.int("PortNumber") ?? 0)
        var one: [String: Any] = ["type": type.contains("MagSafe") ? "MagSafe" : type, "number": number, "on": port.bool("ConnectionActive"), "wet": port.bool("LDCM_LiquidDetected")]
        guard port.bool("ConnectionActive") else { return one }
        let kids = port.below
        let mine = sources.filter { $0.text("ParentPortTypeDescription") == type && $0.int("ParentPortNumber") == number }
        if let source = mine.first(where: { $0.text("PowerSourceName") == "USB-PD" }) ?? mine.first, let win = source["WinningPowerSourceOption"] as? [String: Any], let now = watts(win) {
            one["charger"] = ["watts": now, "most": (source["PowerSourceOptions"] as? [[String: Any]] ?? []).compactMap(watts).max() ?? now]
        }
        let live = { (kind: String, key: String) in kids.first { $0.kind == kind && ($0.int(key) ?? 0) > 0 } }
        let active = port["TransportsActive"] as? [String] ?? []
        if active.contains("CIO") { one["link"] = ["kind": "thunderbolt"] }
        else if let usb = live("IOPortTransportStateUSB3", "DataRate") { one["link"] = ["kind": "usb3", "speed": usb.text("DataRateDescription") ?? ""] }
        else if let usb = live("IOPortTransportStateUSB2", "DataRate") { one["link"] = ["kind": "usb2", "speed": usb.text("DataRateDescription") ?? "480 Mbps"] }
        if let screen = live("IOPortTransportStateDisplayPort", "SinkCount") { one["display"] = screen.text("ProductName") ?? "" }
        let chip = kids.first { $0.kind == "IOPortTransportComponentCCUSBPDSOPp" }?["Metadata"] as? [String: Any]
        if let found = (chip?["VDOs"] as? [Data]).flatMap(cable) { one["cable"] = found } else if active.contains("CC") { one["silentCable"] = true }
        return one
    }.sorted { ($0["type"] as! String, $0["number"] as! Int) < ($1["type"] as! String, $1["number"] as! Int) }
}
let portChanges = polled(1.5, ports)
