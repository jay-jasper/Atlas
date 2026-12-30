// 指针：加速度和每只鼠标的速度。只改普通鼠标，走的时候改回来。
// “分辨率越小越快、改完要把加速度再写一遍才生效”这两点来自 LinearMouse（MIT）的 PointerKit。
import AppKit

enum Pointer {
    private static let (linear, size) = ("HIDUseLinearScalingMouseAcceleration", "HIDPointerResolution")
    /// 原来是什么，按设备的编号。写进文件：被强行结束时来不及改回去，下次不能把改过的当成原来的。
    private static var was: [String: [String: Int]] = load()
    private static let file = dataFolder.appendingPathComponent("pointer.json")
    /// 设备编号重启以后会重新排，所以只认这次开机的。
    private static let boot: String = {
        var (text, size) = ([CChar](repeating: 0, count: 64), 64)
        return sysctlbyname("kern.bootsessionuuid", &text, &size, nil, 0) == 0 ? String(cString: text) : ""
    }()
    private static func load() -> [String: [String: Int]] {
        guard let data = try? Data(contentsOf: file), let kept = try? JSONSerialization.jsonObject(with: data) as? [String: Any], kept["boot"] as? String == boot else { return [:] }
        return kept["was"] as? [String: [String: Int]] ?? [:]
    }
    private static func save() {
        try? FileManager.default.createDirectory(at: dataFolder, withIntermediateDirectories: true)
        try? JSONSerialization.data(withJSONObject: ["boot": boot, "was": was] as [String: Any]).write(to: file, options: .atomic)
    }
    private static func number(_ mouse: Device, _ name: String) -> Int? { (mouse.read(name) as? NSNumber)?.intValue }
    /// `speeds` 是每只鼠标快几倍，按它的型号。
    static func apply(straight: Bool, speeds: [String: Double]) {
        for mouse in mice() {
            let (id, times) = ("\(mouse.id)", speeds[mouse.key] ?? 1)
            guard straight || times != 1 else {
                if let old = was.removeValue(forKey: id) { write(mouse, old["linear"] ?? 0, old["size"]); save() }
                continue
            }
            if was[id] == nil {
                was[id] = ["linear": number(mouse, linear), "size": number(mouse, size)].compactMapValues { $0 }
                save()
            }
            write(mouse, straight ? 1 : was[id]?["linear"] ?? 0, was[id]?["size"].map { resolution($0, times: times) })
        }
    }
    private static func write(_ mouse: Device, _ straight: Int, _ fine: Int?) {
        if number(mouse, linear) ?? 0 != straight { mouse.set(linear, straight as CFNumber) }
        guard let fine, number(mouse, size) != fine else { return }
        mouse.set(size, fine as CFNumber)
        let kind = mouse.read("HIDPointerAccelerationType") as? String ?? "HIDMouseAcceleration"
        if let same = mouse.read(kind) as? NSNumber { mouse.set(kind, same) }
    }
}
