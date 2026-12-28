import AppKit
import CoreBluetooth
import IOKit

/// 苹果自己的键盘鼠标，和蓝牙里报了电量的耳机。
func listed() -> [[String: Any]] {
    var out: [String: [String: Any]] = [:]
    for one in Entry.all("AppleDeviceManagementHIDEventService") {
        guard let level = one.int("BatteryPercent"), let name = one.text("Product") else { continue }
        out[name] = ["name": name, "parts": [["": level]], "charging": (one.int("BatteryStatusFlags") ?? 0) & 2 != 0]
    }
    if let text = try? must("/usr/sbin/system_profiler", ["SPBluetoothDataType", "-json"]), let d = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
       let one = (d["SPBluetoothDataType"] as? [[String: Any]])?.first {
        for device in one["device_connected"] as? [[String: [String: Any]]] ?? [] {
            for (name, info) in device {
                let level = { (key: String) in (info[key] as? String).flatMap { Int($0.filter(\.isNumber)) } }
                var parts: [[String: Int]] = []
                for (key, title) in [("device_batteryLevelLeft", say("左", "L")), ("device_batteryLevelRight", say("右", "R")), ("device_batteryLevelCase", say("盒", "Case")), ("device_batteryLevelMain", "")] { if let n = level(key) { parts.append([title: n]) } }
                if !parts.isEmpty { out[name] = ["name": name, "parts": parts, "charging": false] }
            }
        }
    }
    return Array(out.values)
}
/// 其他牌子的低功耗蓝牙鼠标、键盘：用标准的电量服务问。
final class Others: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    private var central: CBCentralManager!
    private var (waiting, found): ([CBPeripheral], [[String: Any]]) = ([], [])
    private let (service, level) = (CBUUID(string: "180F"), CBUUID(string: "2A19"))
    private let done: ([[String: Any]]) -> Void
    private var over = false
    init(_ done: @escaping ([[String: Any]]) -> Void) {
        self.done = done
        super.init()
        central = CBCentralManager(delegate: self, queue: .main, options: [CBCentralManagerOptionShowPowerAlertKey: false])
        // 有的设备睡着了不理人，等六秒就算了
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { self.end() }
    }
    private func end() { if !over { over = true; done(found) } }
    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        guard central.state == .poweredOn else { return end() }
        waiting = central.retrieveConnectedPeripherals(withServices: [service])
        if waiting.isEmpty { return end() }
        for one in waiting { one.delegate = self; central.connect(one) }
    }
    func centralManager(_: CBCentralManager, didConnect one: CBPeripheral) { one.discoverServices([service]) }
    func centralManager(_: CBCentralManager, didFailToConnect one: CBPeripheral, error _: Error?) { drop(one) }
    func peripheral(_ one: CBPeripheral, didDiscoverServices _: Error?) { if let s = one.services?.first(where: { $0.uuid == service }) { one.discoverCharacteristics([level], for: s) } else { drop(one) } }
    func peripheral(_ one: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error _: Error?) { if let c = s.characteristics?.first(where: { $0.uuid == level }) { one.readValue(for: c) } else { drop(one) } }
    func peripheral(_ one: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error _: Error?) {
        if let n = c.value?.first, let name = one.name { found.append(["name": name, "parts": [["": Int(n)]], "charging": false]) }
        drop(one)
    }
    private func drop(_ one: CBPeripheral) {
        waiting.removeAll { $0 === one }
        if waiting.isEmpty { end() }
    }
}
let first = listed()
let others = Others { more in
    let names = Set(first.map { $0["name"] as! String })
    tell(first + more.filter { !names.contains($0["name"] as! String) })
    exit(0)
}
RunLoop.main.run()
