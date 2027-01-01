// 桌面空间里只管算的：系统给的清单怎么读、往哪边走几步、那一下轻扫里写什么。不切桌面。
import Foundation

enum SpaceRules {
    struct Space: Equatable {
        let id: Int, key: String, number: Int, app: String
        /// 全屏的应用占一个。
        let full: Bool
        var about: [String: Any] { ["id": id, "key": key, "number": number, "app": app, "full": full] }
    }
    /// 一块屏。“显示器具有单独的空间”关着时只有一行，叫 Main。
    struct Row { let display: String, now: Int, spaces: [Space] }

    /// 编号和调度中心里写的一样：几块屏连着数，全屏的不算。
    static func parse(_ displays: [[String: Any]], name: (Int32) -> String) -> [Row] {
        var number = 0
        return displays.map { one in
            let display = one["Display Identifier"] as? String ?? ""
            let spaces = (one["Spaces"] as? [[String: Any]] ?? []).compactMap { space -> Space? in
                guard let id = space["id64"] as? Int else { return nil }
                let full = space["type"] as? Int == 4
                if !full { number += 1 }
                let pid = space["pid"] as? Int ?? (space["pid"] as? [Int])?.first
                let uuid = space["uuid"] as? String ?? ""
                // 第一个桌面没有编号，每块屏各有一个
                return Space(id: id, key: uuid.isEmpty ? "first" + display : uuid, number: full ? 0 : number, app: full ? pid.map { name(Int32($0)) } ?? "" : "", full: full)
            }
            return Row(display: display, now: (one["Current Space"] as? [String: Any])?["id64"] as? Int ?? 0, spaces: spaces)
        }
    }
    /// 往哪边走几步；不在这块屏上就没有。
    static func way(_ row: Row, to id: Int) -> Int? {
        guard let from = row.spaces.firstIndex(where: { $0.id == row.now }), let to = row.spaces.firstIndex(where: { $0.id == id }) else { return nil }
        return to - from
    }
    /// 左边、右边那个。到头了就没有。
    static func beside(_ row: Row, right: Bool) -> Int? {
        guard let at = row.spaces.firstIndex(where: { $0.id == row.now }) else { return nil }
        let next = at + (right ? 1 : -1)
        return row.spaces.indices.contains(next) ? row.spaces[next].id : nil
    }

    /// 27 的程序坞只认带着触控板原始数据的轻扫，这是那一段。
    static func payload(time: UInt64, phase: Int64, progress: Double, speed: Double) -> Data {
        var out = Data()
        func add<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { out.append(contentsOf: $0) } }
        let last = phase == 4
        // 头：时间、来源、选项、附加长度、几个事件
        add(time); add(UInt64(0)); add(UInt32(0)); add(UInt32(0)); add(UInt32(last ? 2 : 1))
        // 轻扫：长度、种类、阶段、层级；位置；方向、哪种、走了多远
        add(UInt32(40)); add(UInt32(23)); add(UInt32(phase & 0xFF) << 24); add(UInt32(0))
        add(fixed(0.1)); add(Int32(0)); add(Int32(0)); add(UInt32(0)); add(UInt16(1)); add(UInt16(3)); add(fixed(progress))
        if last { add(UInt32(28)); add(UInt32(9)); add(UInt32(0)); add(UInt32(1)); add(fixed(speed)); add(Int32(0)); add(Int32(0)) }
        return out
    }
    private static func fixed(_ value: Double) -> Int32 {
        let whole = Int32(value * 65536)
        return whole == 0 && value != 0 ? (value > 0 ? 1 : -1) : whole
    }
}
