// 读硬件信息，和用管理员身份做一件事。
import Foundation
import IOKit

struct Entry {
    let id: io_registry_entry_t
    private let hold: Hold
    private final class Hold { let id: io_registry_entry_t; init(_ id: io_registry_entry_t) { self.id = id }; deinit { IOObjectRelease(id) } }
    init(_ id: io_registry_entry_t) { (self.id, hold) = (id, Hold(id)) }
    static func all(_ kind: String) -> [Entry] {
        var list = io_iterator_t()
        guard IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching(kind), &list) == KERN_SUCCESS else { return [] }
        return walk(list)
    }
    private static func walk(_ list: io_iterator_t) -> [Entry] {
        defer { IOObjectRelease(list) }
        var out: [Entry] = []
        while case let next = IOIteratorNext(list), next != 0 { out.append(Entry(next)) }
        return out
    }
    subscript(_ name: String) -> Any? { IORegistryEntryCreateCFProperty(id, name as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue() }
    func int(_ name: String) -> Int? { (self[name] as? NSNumber)?.intValue }
    func text(_ name: String) -> String? { self[name] as? String }
    func bool(_ name: String) -> Bool { self[name] as? Bool ?? false }
    var kind: String { var name = [CChar](repeating: 0, count: 128); IOObjectGetClass(id, &name); return String(cString: name) }
    /// 下面的所有东西。
    var below: [Entry] {
        var list = io_iterator_t()
        guard IORegistryEntryCreateIterator(id, kIOServicePlane, IOOptionBits(kIORegistryIterateRecursively), &list) == KERN_SUCCESS else { return [] }
        return Entry.walk(list)
    }
    var place: String { var path = [CChar](repeating: 0, count: 1024); IORegistryEntryGetPath(id, kIOServicePlane, &path); return String(cString: path) }
}

/// 用管理员身份运行一段脚本。系统会弹窗要密码，`why` 写在弹窗里。
@discardableResult
func asAdmin(_ shell: String, why: String) throws -> String {
    let quote = { (s: String) in "\"" + s.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\"" }
    let done = try run("/usr/bin/osascript", ["-e", "do shell script \(quote(shell)) with prompt \(quote(why)) with administrator privileges"])
    guard done.code == 0 else { throw done.err.contains("-128") ? Problem("已取消，未作任何更改", "Canceled. Nothing was changed") : Problem(done.err.trimmingCharacters(in: .whitespacesAndNewlines)) }
    return done.out
}
/// 放进命令里不会被拆开、也不会被当成命令。
func quoted(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }
