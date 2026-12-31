// 改大写锁定、指针速度以前先记下来：工具停了、程序被直接杀掉、断电了，都能照着记的还原。只还原我们改过的。
// 改的和还原的常常不是同一个程序（`works.rs` 的 `APART`），所以记着是谁改的，还拿一把锁排队。
import AppKit
import IOKit.hid
import IOKit.hidsystem

/// 一个工具改过的一样东西，记在 Atlas 自己的文件夹里。
struct ChangeNote {
    let file: URL
    init(_ file: URL) { self.file = file }
    init(_ job: Job) throws { file = URL(fileURLWithPath: try job.text("note")) }

    /// 设备编号、改键重启以后都重来，所以只认这次开机的。
    private static let boot: String = {
        var (text, size) = ([CChar](repeating: 0, count: 64), 64)
        return sysctlbyname("kern.bootsessionuuid", &text, &size, nil, 0) == 0 ? String(cString: text) : ""
    }()
    var kept: [String: Any]? {
        guard let data = try? Data(contentsOf: file), let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any], all["boot"] as? String == ChangeNote.boot else { return nil }
        return all
    }
    var was: [String: [String: Int]] { kept?["was"] as? [String: [String: Int]] ?? [:] }
    /// 真的落到硬盘上才算记下。记不下来就不要改。
    func write(_ was: [String: [String: Int]] = [:]) -> Bool {
        let (folder, draft) = (file.deletingLastPathComponent(), file.appendingPathExtension("new"))
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        guard let data = try? JSONSerialization.data(withJSONObject: ["boot": ChangeNote.boot, "pid": Int(getpid()), "was": was] as [String: Any]), (try? data.write(to: draft)) != nil else { return false }
        let sync = { (path: String) -> Bool in
            let open = Darwin.open(path, O_RDONLY)
            defer { close(open) }
            return open >= 0 && (fcntl(open, F_FULLFSYNC) == 0 || fsync(open) == 0)
        }
        return sync(draft.path) && rename(draft.path, file.path) == 0 && sync(folder.path)
    }
    func drop() { try? FileManager.default.removeItem(at: file) }
    /// 改和还原一个一个来：Atlas 刚打开时，还原上次的和工具重新改的会碰在一起。
    func alone<T>(_ work: () -> T) -> T {
        // 锁放在外面：那个文件夹空着，Atlas 打开时就不用为它启动能力程序
        let folder = file.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: folder.deletingLastPathComponent(), withIntermediateDirectories: true)
        let lock = open(folder.path + ".lock", O_CREAT | O_RDWR, 0o600)
        flock(lock, LOCK_EX)
        defer { close(lock) }
        return work()
    }
    /// 改它的那个程序还在，就不用别人来还原。编号会给别的程序重用，所以也看是不是能力程序。
    static var alive: (Int32) -> Bool = { path($0).hasSuffix("/atlas-senses") }
    /// 上次没来得及还原的。
    static func recover(_ folder: URL) {
        for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] {
            let note = ChangeNote(folder.appendingPathComponent(name))
            let back = name.hasSuffix(".caps") ? CapsKey.giveBack : name.hasSuffix(".pointer") ? PointerSpeed.giveBack : nil
            guard let back else { continue }
            back(note, true)
        }
    }
    var orphan: Bool { !((kept?["pid"] as? Int).map { ChangeNote.alive(Int32($0)) } ?? false) }
}

/// 大写锁定先变成 F18，系统自己的改键，不装驱动。别人设的改键留着。
enum CapsKey {
    /// 真的去改系统的几下。自检时换成假的。
    static var read: () -> [[String: Int]] = { IOHIDEventSystemClientCopyProperty(hidClient, name) as? [[String: Int]] ?? [] }
    static var write: ([[String: Int]]) -> Void = { IOHIDEventSystemClientSetProperty(hidClient, name, $0 as CFArray) }
    static let f18: Int64 = 79
    private static let name = "UserKeyMapping" as CFString
    private static let (caps, target) = (0x7_0000_0039, 0x7_0000_006D)
    private static let (from, to) = ("HIDKeyboardModifierMappingSrc", "HIDKeyboardModifierMappingDst")
    private static func ours(_ one: [String: Int]) -> Bool { one[from] == caps && one[to] == target }

    /// 没成就返回代号。
    static func take(_ note: ChangeNote) -> String? {
        note.alone {
            let all = read()
            // 用户已经用别的办法改了大写锁定，就不抢
            if all.contains(where: { $0[from] == caps && !ours($0) }) { return "failed:capsTaken" }
            let there = all.contains(where: ours)
            // 别人也正好改成 F18：能用，但不是我们改的，走的时候不动它
            if there, note.kept == nil { return nil }
            guard note.write() else { return "failed:notNoted" }
            if !there { write(all + [[from: caps, to: target]]) }
            return nil
        }
    }
    static func giveBack(_ note: ChangeNote, onlyOrphan: Bool = false) {
        note.alone {
            guard FileManager.default.fileExists(atPath: note.file.path), !onlyOrphan || note.orphan else { return }
            if note.kept != nil {
                let all = read()
                if all.contains(where: ours) { write(all.filter { !ours($0) }) }
            }
            note.drop()
        }
    }
    static func toggle() {
        _ = withKeyboard { connect -> Bool? in
            var state = false
            IOHIDGetModifierLockState(connect, Int32(kIOHIDCapsLockState), &state)
            IOHIDSetModifierLockState(connect, Int32(kIOHIDCapsLockState), !state)
            return true
        }
    }
}

/// 指针：加速度和每只鼠标的速度。只改普通鼠标，走的时候改回来。
/// “分辨率越小越快、改完要把加速度再写一遍才生效”这两点来自 LinearMouse（MIT）的 PointerKit。
enum PointerSpeed {
    struct Mouse {
        let id: String, key: String
        let straight: Int?, size: Int?
        /// 加速度关没关，和分辨率。
        let set: (Int, Int?) -> Void
    }
    /// 自检时换成假的。
    static var plugged: () -> [Mouse] = {
        mice().map { mouse in
            let number = { (name: String) in (mouse.read(name) as? NSNumber)?.intValue }
            return Mouse(id: "\(mouse.id)", key: mouse.key, straight: number(linear), size: number(size)) { straight, fine in
                if number(linear) ?? 0 != straight { mouse.set(linear, straight as CFNumber) }
                guard let fine, number(size) != fine else { return }
                mouse.set(size, fine as CFNumber)
                let kind = mouse.read("HIDPointerAccelerationType") as? String ?? "HIDMouseAcceleration"
                if let same = mouse.read(kind) as? NSNumber { mouse.set(kind, same) }
            }
        }
    }
    private static let (linear, size) = ("HIDUseLinearScalingMouseAcceleration", "HIDPointerResolution")

    /// `speeds` 是每只鼠标快几倍，按它的型号。没成就返回代号。
    static func apply(_ note: ChangeNote, straight: Bool, speeds: [String: Double]) -> String? {
        note.alone {
            var was = note.was
            let all = plugged().map { ($0, speeds[$0.key] ?? 1) }
            let changing = all.filter { straight || $0.1 != 1 }
            let fresh = changing.filter { was[$0.0.id] == nil }
            for (mouse, _) in fresh { was[mouse.id] = ["linear": mouse.straight, "size": mouse.size].compactMapValues { $0 } }
            if !fresh.isEmpty || !changing.isEmpty && note.orphan, !note.write(was) { return "failed:notNoted" }
            for (mouse, times) in changing { mouse.set(straight ? 1 : was[mouse.id]?["linear"] ?? 0, was[mouse.id]?["size"].map { MouseRules.resolution($0, times: times) }) }
            let back = all.filter { !straight && $0.1 == 1 && was[$0.0.id] != nil }
            for (mouse, _) in back { mouse.set(was[mouse.id]?["linear"] ?? 0, was[mouse.id]?["size"]); was[mouse.id] = nil }
            if was.isEmpty { note.drop() } else if !back.isEmpty { _ = note.write(was) }
            return nil
        }
    }
    static func giveBack(_ note: ChangeNote, onlyOrphan: Bool = false) {
        note.alone {
            guard FileManager.default.fileExists(atPath: note.file.path), !onlyOrphan || note.orphan else { return }
            let was = note.was
            if !was.isEmpty { for mouse in plugged() { if let old = was[mouse.id] { mouse.set(old["linear"] ?? 0, old["size"]) } } }
            note.drop()
        }
    }
}
