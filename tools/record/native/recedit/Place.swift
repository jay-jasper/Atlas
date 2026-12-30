// 摄像头和遮住的地方在哪、什么时候有、每路声音多大：只算数，不碰画面。
// 时间都是录像里的第几秒，剪中间、变速都不用管。比例从左上角起，像素从左下角起。
import Foundation

/// 遮住的一块。跟着录像走，放大时一起放大。
struct Mask {
    var from: Double, to: Double, x: Double, y: Double, w: Double, h: Double
    /// `blur` 或者 `#…`。
    var fill: String
    /// 前后各多遮一帧，时间差一点点时宁可多遮。
    static let slack = 1.0 / 30
    init?(_ d: [String: Any]) {
        guard let from = d["from"] as? Double, let to = d["to"] as? Double, to > from, let x = d["x"] as? Double, let y = d["y"] as? Double, let w = d["w"] as? Double, let h = d["h"] as? Double, w > 0, h > 0 else { return nil }
        (self.from, self.to, self.x, self.y, self.w, self.h, fill) = (from, to, x, y, w, h, d["fill"] as? String ?? "blur")
    }
    func covers(_ t: Double) -> Bool { from - Mask.slack <= t && t < to + Mask.slack }
    /// 录像里的哪些像素。往外多算两个，边上的颜色也不漏。
    func box(_ size: CGSize) -> CGRect {
        CGRect(x: x * size.width, y: (1 - y - h) * size.height, width: w * size.width, height: h * size.height).insetBy(dx: -2, dy: -2).integral.intersection(CGRect(origin: .zero, size: size))
    }
}
/// 模糊用几个色块，最多 4×4。真的把里面的内容扔掉：小小的几个平均色算不回原来的字。
func blots(_ box: CGSize) -> (across: Int, down: Int) {
    let most = max(box.width, box.height, 1)
    return (max(1, Int((4 * box.width / most).rounded())), max(1, Int((4 * box.height / most).rounded())))
}

/// 摄像头怎么放。空的、0 都是跟录的时候一样。
struct FaceLook {
    var show = true
    /// `tl` `tr` `bl` `br` 四个角，`own` 是自己拖的。
    var spot = ""
    var x = 0.5, y = 0.5
    /// 占画布短边多少。
    var size = 0.0
    /// `circle` `square` `wide`。
    var shape = ""
    var hides: [(from: Double, to: Double)] = []
    init(_ d: [String: Any] = [:]) {
        show = d["show"] as? Bool ?? show
        spot = d["spot"] as? String ?? spot
        (x, y, size) = (d["x"] as? Double ?? x, d["y"] as? Double ?? y, min(max(d["size"] as? Double ?? 0, 0), 0.9))
        shape = d["shape"] as? String ?? shape
        hides = (d["hides"] as? [[String: Any]] ?? []).compactMap { one in (one["from"] as? Double).flatMap { from in (one["to"] as? Double).map { (from, $0) } } }
    }
    /// 这一刻有多清楚，0 是藏着。藏的那段里一点都没有，前后各用 0.2 秒淡进淡出。
    func seen(_ t: Double) -> Double {
        show ? hides.reduce(1) { min($0, $1.from <= t && t < $1.to ? 0 : t < $1.from ? ($1.from - t) / 0.2 : (t - $1.to) / 0.2) } : 0
    }
}
/// 录的时候小窗在哪，挪过就多记一条。
struct FacePath {
    private let steps: [(t: Double, x: Double, y: Double, wide: Double, round: Bool)]
    init(_ given: [[Double]]) { steps = given.filter { $0.count >= 5 }.map { ($0[0], $0[1], $0[2], $0[3], $0[4] > 0) } }
    func at(_ t: Double) -> (x: Double, y: Double, wide: Double, round: Bool)? { (steps.last { $0.t <= t } ?? steps.first).map { ($0.x, $0.y, $0.wide, $0.round) } }
}
/// 摄像头在画布上占哪块。`place` 是录像在画布上的位置。总在里面，不露出去半个。
func faceBox(_ look: FaceLook, _ was: (x: Double, y: Double, wide: Double, round: Bool)?, canvas: CGSize, place: CGRect) -> (box: CGRect, shape: String) {
    let short = min(canvas.width, canvas.height)
    let shape = !look.shape.isEmpty ? look.shape : was.map { $0.round ? "circle" : "wide" } ?? "circle"
    let whole = CGRect(origin: .zero, size: canvas)
    // 没记下在哪的（录到一半程序没了）放右下角
    let spot = look.spot.isEmpty && was == nil ? "br" : look.spot
    let room = spot.isEmpty ? place : spot == "own" ? whole : whole.insetBy(dx: short * 0.035, dy: short * 0.035)
    var wide = look.size > 0 ? look.size * short * (shape == "wide" ? 1.4 : 1) : was.map { $0.wide * place.width } ?? short * 0.22
    let flat: CGFloat = shape == "wide" ? 9 / 16 : 1
    wide = min(wide, room.width, room.height / flat)
    let size = CGSize(width: wide, height: wide * flat)
    let middle = switch spot {
    case "": CGPoint(x: place.minX + was!.x * place.width, y: place.maxY - was!.y * place.height)
    case "own": CGPoint(x: look.x * canvas.width, y: (1 - look.y) * canvas.height)
    default: CGPoint(x: spot.hasSuffix("l") ? 0 : canvas.width, y: spot.hasPrefix("t") ? canvas.height : 0)
    }
    return (CGRect(x: min(max(middle.x - size.width / 2, room.minX), room.maxX - size.width), y: min(max(middle.y - size.height / 2, room.minY), room.maxY - size.height), width: size.width, height: size.height), shape)
}

/// 每条声音是什么：`system` 电脑的，`mic` 说话的，`both` 分不开的。旧录像没记，照条数和声道猜。
func soundKinds(_ given: [String]?, channels: [Int]) -> [String] {
    if let given, given.count == channels.count { return given }
    return channels.count == 2 ? ["system", "mic"] : channels.count == 1 ? ["both"] : channels.indices.map { "\($0)" }
}
/// 每路多大声，1 是原来的，最大 2。
struct Loud {
    private var levels: [String: Float] = [:]
    init(_ given: Any?) {
        for (kind, one) in given as? [String: [String: Any]] ?? [:] { levels[kind] = one["off"] as? Bool == true ? 0 : Float(min(max(one["loud"] as? Double ?? 1, 0), 2)) }
    }
    func of(_ kind: String) -> Float { levels[kind] ?? 1 }
}
