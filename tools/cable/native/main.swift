import Foundation
import IOKit

/// 线里的芯片自己报的上限。没有芯片就读不出来。
func cable(_ data: [Data]) -> (speed: String, slow: Bool, watts: Int)? {
    guard data.count >= 4, data[3].count == 4 else { return nil }
    let v = data[3].reversed().reduce(UInt32(0)) { $0 << 8 | UInt32($1) }
    let speeds = ["480 Mbps", "5 Gbps", "20 Gbps", "40 Gbps", "80 Gbps"]
    let (speed, amps, volts) = (Int(v & 7), Int(v >> 5 & 3), Int(v >> 9 & 3))
    guard speed < speeds.count, amps == 1 || amps == 2 else { return nil }
    // 5 安的线，超过 20 伏才到得了 240 瓦
    let watts = amps == 1 ? 60 : volts >= 3 ? 240 : 100
    return (speeds[speed], speed == 0, watts)
}
func watts(_ option: [String: Any]?) -> Int? { (option?["Max Power (mW)"] as? Int).map { Int((Double($0) / 1000).rounded()) } }

func ports() -> [[String: Any]] {
    let sources = Entry.all("IOPortFeaturePowerSource")
    return (Entry.all("AppleHPMInterfaceType10") + Entry.all("AppleHPMInterfaceType11")).map { port in
        let (type, number) = (port.text("PortTypeDescription") ?? "USB-C", port.int("PortNumber") ?? 0)
        let name = type.contains("MagSafe") ? "MagSafe" : say("\(type) 第 \(number) 个口", "\(type) port \(number)")
        guard port.bool("ConnectionActive") else { return ["name": name, "on": false, "lines": [say("没有插东西", "Nothing plugged in")]] }
        var (lines, warn): ([String], String) = ([], "")
        let kids = port.below
        // 充电
        let mine = sources.filter { $0.text("ParentPortTypeDescription") == type && $0.int("ParentPortNumber") == number }
        if let source = mine.first(where: { $0.text("PowerSourceName") == "USB-PD" }) ?? mine.first, let win = source["WinningPowerSourceOption"] as? [String: Any], let now = watts(win) {
            let most = (source["PowerSourceOptions"] as? [[String: Any]] ?? []).compactMap(watts).max() ?? now
            lines.append(say("这个口最多能给电脑供 \(now) 瓦的电", "This port can feed your Mac up to \(now) W"))
            if most > now + 5 { lines.append(say("充电器能给 \(most) 瓦，现在没用满", "The charger can give \(most) W, so there’s room left")) }
            if now < 30 { warn = say("充电会很慢。换一个 60 瓦以上的充电器试试", "Charging will be slow. Try a charger with 60 W or more") }
        }
        // 接的设备跑多快
        let usb3 = kids.first { $0.kind == "IOPortTransportStateUSB3" && ($0.int("DataRate") ?? 0) > 0 }?.text("DataRateDescription")
        let usb2 = kids.first { $0.kind == "IOPortTransportStateUSB2" && ($0.int("DataRate") ?? 0) > 0 }
        let active = port["TransportsActive"] as? [String] ?? []
        if active.contains("CIO") { lines.append(say("现在走的是雷雳或 USB4，最快的那种", "Running Thunderbolt or USB4, the fastest kind")) }
        else if let usb3 { lines.append(say("现在的速度是 \(usb3)", "Running at \(usb3)")) }
        else if let usb2, !kids.contains(where: { $0.kind == "IOPortTransportStateDisplayPort" && ($0.int("SinkCount") ?? 0) > 0 }) { lines.append(say("现在的速度只有 \(usb2.text("DataRateDescription") ?? "480 Mbps")，拷大文件会慢", "Only running at \(usb2.text("DataRateDescription") ?? "480 Mbps"). Large copies will be slow")) }
        if let screen = kids.first(where: { $0.kind == "IOPortTransportStateDisplayPort" && ($0.int("SinkCount") ?? 0) > 0 }) {
            lines.append(say("接着显示器", "Driving a display") + (screen.text("ProductName").map { say("“\($0)”", " “\($0)”") } ?? ""))
        }
        // 线
        let chip = kids.first { $0.kind == "IOPortTransportComponentCCUSBPDSOPp" }?["Metadata"] as? [String: Any]
        if type.contains("MagSafe") { /* 线是配套的，没什么好说 */ }
        else if let found = (chip?["VDOs"] as? [Data]).flatMap(cable) {
            lines.append(say("这根线最快 \(found.speed)，最多 \(found.watts) 瓦", "This cable tops out at \(found.speed) and \(found.watts) W"))
            if found.slow, warn.isEmpty { warn = say("这是充电线，传东西很慢。接硬盘或显示器要换一根", "This is a charging cable and moves data slowly. Use another one for drives and displays") }
        } else if active.contains("CC") { lines.append(say("线没有报自己的上限，读不出它最快多少", "The cable doesn’t report its limits, so its top speed can’t be read")) }
        if port.bool("LDCM_LiquidDetected") { warn = say("口里可能有水。先拔掉，晾干再用", "There may be liquid in this port. Unplug it and let it dry") }
        return ["name": name, "on": true, "lines": lines.isEmpty ? [say("插着东西，但读不出是什么", "Something is plugged in, but it can’t be identified")] : lines, "warn": warn]
    }.sorted { ($0["on"] as! Bool ? 0 : 1, $0["name"] as! String) < ($1["on"] as! Bool ? 0 : 1, $1["name"] as! String) }
}
once(["show": { _ in ports() }, "check": { _ in
    let le = { (v: UInt32) in withUnsafeBytes(of: v.littleEndian) { Data($0) } }
    return [UInt32(0x0000_0243), 0x0000_0020, 0x0000_0642].map { v in cable([Data(), Data(), Data(), le(v)]).map { "\($0.speed) \($0.watts)" } ?? "?" }
}])
