// 蓝牙的耳机、键盘、鼠标还剩多少电。
import CoreBluetooth
import IOKit

/// 苹果自己的键盘鼠标，和蓝牙里报了电量的耳机。
private func listed() -> [String: [String: Any]] {
    var out: [String: [String: Any]] = [:]
    for one in Entry.all("AppleDeviceManagementHIDEventService") {
        guard let level = one.int("BatteryPercent"), let name = one.text("Product") else { continue }
        out[name] = ["name": name, "parts": [["part": "", "level": level]], "charging": (one.int("BatteryStatusFlags") ?? 0) & 2 != 0]
    }
    if let text = try? must("/usr/sbin/system_profiler", ["SPBluetoothDataType", "-json"]), let d = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
       let one = (d["SPBluetoothDataType"] as? [[String: Any]])?.first {
        for device in one["device_connected"] as? [[String: [String: Any]]] ?? [] {
            for (name, info) in device {
                let parts = partsOf(info)
                if !parts.isEmpty { out[name] = ["name": name, "parts": parts, "charging": false] }
            }
        }
    }
    return out
}
func partsOf(_ info: [String: Any]) -> [[String: Any]] {
    [("device_batteryLevelLeft", "left"), ("device_batteryLevelRight", "right"), ("device_batteryLevelCase", "case"), ("device_batteryLevelMain", "")].compactMap { key, part in
        (info[key] as? String).flatMap { Int($0.filter(\.isNumber)) }.map { ["part": part, "level": $0] }
    }
}
/// 其他牌子的低功耗蓝牙鼠标、键盘：用标准的电量服务问。第一次用时系统会问能不能用蓝牙。
private final class Others: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    private var central: CBCentralManager!
    private var (waiting, found): ([CBPeripheral], [String: Int]) = ([], [:])
    private let (service, level) = (CBUUID(string: "180F"), CBUUID(string: "2A19"))
    private let done: ([String: Int]) -> Void
    private var over = false
    init(_ done: @escaping ([String: Int]) -> Void) {
        self.done = done
        super.init()
        central = CBCentralManager(delegate: self, queue: .main, options: [CBCentralManagerOptionShowPowerAlertKey: false])
        // 有的设备睡着了不理人，等六秒就算了
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in self?.end() }
    }
    private func end() {
        guard !over else { return }
        over = true
        waiting.forEach(central.cancelPeripheralConnection)
        done(found)
    }
    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        // 刚建好时会先说一次“还不知道”
        guard central.state != .unknown, central.state != .resetting else { return }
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
        if let n = c.value?.first, let name = one.name { found[name] = Int(n) }
        drop(one)
    }
    private func drop(_ one: CBPeripheral) {
        waiting.removeAll { $0 === one }
        central.cancelPeripheralConnection(one)
        if waiting.isEmpty { end() }
    }
}
func gadgets() -> Any {
    var all = listed()
    let answered = DispatchSemaphore(value: 0)
    var (more, asking): ([String: Int], Others?) = ([:], nil)
    DispatchQueue.main.async { asking = Others { more = $0; answered.signal() } }
    answered.wait()
    DispatchQueue.main.async { withExtendedLifetime(asking) { asking = nil } }
    for (name, level) in more where all[name] == nil { all[name] = ["name": name, "parts": [["part": "", "level": level]], "charging": false] }
    return Array(all.values)
}
