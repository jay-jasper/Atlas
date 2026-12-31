// 温度、功率、风扇，都从 SMC 读，只读。
import Foundation
import IOKit

final class SMC {
    struct Key {
        var key: UInt32 = 0
        var version: (UInt8, UInt8, UInt8, UInt8, UInt16) = (0, 0, 0, 0, 0)
        var limit: (UInt16, UInt16, UInt32, UInt32, UInt32) = (0, 0, 0, 0, 0)
        var info: (size: UInt32, type: UInt32, attributes: UInt8) = (0, 0, 0)
        var padding: UInt16 = 0
        var result: UInt8 = 0
        var status: UInt8 = 0
        var command: UInt8 = 0
        var data32: UInt32 = 0
        var bytes: (UInt64, UInt64, UInt64, UInt64) = (0, 0, 0, 0)
    }
    private var port = io_connect_t()
    /// 每样多大、什么格式，问一次就记住，以后每次少问一半。
    private var known: [UInt32: (size: UInt32, type: String)] = [:]
    /// 处理器各处的传感器。每种芯片的编号都不一样，所以按开头找。
    private var heats: [UInt32] = []
    init?() {
        let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("AppleSMC"))
        guard service != 0, IOServiceOpen(service, mach_task_self_, 0, &port) == KERN_SUCCESS else { return nil }
        IOObjectRelease(service)
        #if arch(arm64)
        let starts = ["Tp", "Te"]
        #else
        let starts = ["TC"]
        #endif
        let count = read(SMC.code("#KEY"))?.bytes.reduce(UInt32(0)) { $0 << 8 | UInt32($1) } ?? 0
        heats = (0..<min(count, 10_000)).compactMap { n in
            var key = Key()
            (key.command, key.data32) = (8, n)
            return ask(key)?.key
        }.filter { starts.contains(String(SMC.text($0).prefix(2))) }
    }
    private static func code(_ name: String) -> UInt32 { name.utf8.reduce(0) { $0 << 8 | UInt32($1) } }
    private static func text(_ code: UInt32) -> String { String(decoding: withUnsafeBytes(of: code.bigEndian, Array.init), as: UTF8.self) }
    private func ask(_ input: Key) -> Key? {
        var (input, output, size) = (input, Key(), MemoryLayout<Key>.stride)
        guard size == 80, IOConnectCallStructMethod(port, 2, &input, size, &output, &size) == KERN_SUCCESS, output.result == 0 else { return nil }
        return output
    }
    private func read(_ code: UInt32) -> (type: String, bytes: [UInt8])? {
        var key = Key()
        key.key = code
        if known[code] == nil {
            key.command = 9
            guard let about = ask(key) else { return nil }
            known[code] = (about.info.size, SMC.text(about.info.type))
        }
        let (size, type) = known[code]!
        key.info.size = size
        key.command = 5
        guard let found = ask(key) else { return nil }
        return (type, Array(withUnsafeBytes(of: found.bytes, Array.init).prefix(Int(size))))
    }
    private func value(_ code: UInt32) -> Double? {
        guard let (type, bytes) = read(code) else { return nil }
        if type == "flt ", bytes.count == 4 { return Double(bytes.withUnsafeBytes { $0.loadUnaligned(as: Float.self) }) }
        guard bytes.count >= 2 else { return nil }
        let whole = Int(bytes[0]) << 8 | Int(bytes[1])
        return type == "sp78" ? Double(Int16(truncatingIfNeeded: whole)) / 256 : type == "fpe2" ? Double(whole >> 2) : nil
    }
    func fans() -> [Int] {
        guard let count = read(SMC.code("FNum"))?.bytes.first else { return [] }
        return (0..<Int(min(count, 8))).compactMap { value(SMC.code("F\($0)Ac")).map { Int($0) } }
    }
    /// 处理器最热的一处。没接上的传感器会报 0 或者负数，不算。
    func heat() -> Double? { heats.compactMap(value).filter { $0 > 10 && $0 < 130 }.max() }
    /// 整机现在用多少瓦。
    func power() -> Double? { value(SMC.code("PSTR")).flatMap { $0 > 0 && $0 < 2000 ? $0 : nil } }
}
let smc = SMC()
