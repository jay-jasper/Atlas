// 刘海岛什么时候开合、谁排前面、每样东西放哪、要不要躲开。都是算出来的，不碰窗口，`check/CheckIsland.swift` 逐条试。
import Foundation

enum IslandRules {
    /// 开合。鼠标停一下才开，路过不开；移开等一会儿才收。快捷键打开的一直开着，再按才收。
    struct Door {
        enum State { case shut, hover, held }
        private(set) var state = State.shut
        /// 到这时候再看一眼鼠标还在不在。
        private(set) var due: Double?
        /// 停多久才开，秒。`nil` 是只有点了才开。
        var wait: Double? = 0.3
        static let linger = 0.45
        var open: Bool { state != .shut }

        mutating func enter(_ now: Double) { due = open ? nil : wait.map { now + $0 } }
        mutating func leave(_ now: Double) { due = state == .hover ? now + Door.linger : nil }
        /// `inside` 要现量：窗口变大变小时，进出的消息不一定准。
        mutating func look(_ now: Double, inside: Bool) {
            guard let at = due, now >= at - 0.005 else { return }
            due = nil
            if inside, state == .shut { state = .hover } else if !inside, state == .hover { state = .shut }
        }
        /// 点了合着的岛。
        mutating func tap() { (state, due) = (.hover, nil) }
        mutating func toggle() { (state, due) = (open ? .shut : .held, nil) }
        mutating func shut() { (state, due) = (.shut, nil) }
    }

    /// 已经在的不换位置，免得正要按就跳走；在等用户的排最前，不重要的排最后。
    static func arrange<T>(_ next: [T], after old: [T], key: (T) -> String, rank: (T) -> Int) -> [T] {
        let known = Dictionary(old.enumerated().map { (key($1), $0) }, uniquingKeysWith: { a, _ in a })
        return next.enumerated().sorted { a, b in
            let (x, y) = ((rank(a.element), known[key(a.element)] ?? Int.max, a.offset), (rank(b.element), known[key(b.element)] ?? Int.max, b.offset))
            return x < y
        }.map(\.element)
    }
    /// 合着时说哪一件：在等的，不然最新的，都没有才是不重要的。`ranks` 是排好的。
    static func lead(_ ranks: [Int]) -> Int? { ranks.first == 0 ? 0 : ranks.lastIndex(of: 1) ?? ranks.indices.last }

    /// 展开以后的一行。左上角是 0,0。
    struct Row: Equatable {
        var box = CGRect.zero, mark = CGRect.zero, words = CGRect.zero, side = CGRect.zero
        var buttons: [CGRect] = []
    }
    /// `buttons` 是每个按钮多宽；有图的行高一些，不写时间，地方留给歌名。
    static func place(_ items: [(picture: Bool, timed: Bool, buttons: [CGFloat])], width: CGFloat, top: CGFloat) -> [Row] {
        var y = top
        return items.map { item in
            let tall: CGFloat = item.picture ? 56 : 44
            var row = Row(box: CGRect(x: 8, y: y, width: width - 16, height: tall))
            let size: CGFloat = item.picture ? 40 : 14
            row.mark = CGRect(x: item.picture ? 16 : 17, y: y + (tall - size) / 2, width: size, height: size)
            var right = width - 16
            for wide in item.buttons.reversed() {
                row.buttons.insert(CGRect(x: right - wide, y: y + (tall - 28) / 2, width: wide, height: 28), at: 0)
                right -= wide + 4
            }
            // 按钮占得多就不写时间，名字总要看得见
            if item.timed, !item.picture, right - 70 - 42 >= 90 {
                row.side = CGRect(x: right - 66, y: y + (tall - 20) / 2, width: 62, height: 20)
                right -= 70
            }
            let left = row.mark.maxX + (item.picture ? 10 : 11)
            row.words = CGRect(x: left, y: y + (tall - 36) / 2, width: max(0, right - 6 - left), height: 36)
            y += tall
            return row
        }
    }

    /// 有应用全屏时躲开。有刘海的屏上，全屏的窗口从刘海下面开始，和“铺满但没全屏”的只差两点，量大小分不清，
    /// 所以先问系统这块屏现在是不是全屏的空间（分屏也算）；问不到、或者游戏自己盖满整块屏，才看窗口。
    static func covered(space: Int?, windows: [CGRect], screen: CGRect) -> Bool {
        space == 4 || windows.contains { abs($0.minX - screen.minX) < 1 && abs($0.minY - screen.minY) < 1 && abs($0.width - screen.width) < 1 && abs($0.height - screen.height) < 1 }
    }
    /// 这块屏现在的空间是哪种。“显示器具有单独的空间”关着时只有一行，管所有的屏。
    static func kind(_ displays: [[String: Any]], of screen: String?) -> Int? {
        let row = displays.first { $0["Display Identifier"] as? String == screen } ?? (displays.count == 1 ? displays[0] : nil)
        return (row?["Current Space"] as? [String: Any])?["type"] as? Int
    }
}
