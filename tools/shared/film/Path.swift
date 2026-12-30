// 镜头和光标怎么走：从点击算出哪里该放大，再把动作变平滑。只算数，不碰画面。
import Foundation

struct Zoom {
    var from: Double, to: Double, x: Double, y: Double, scale: Double
    var json: [String: Any] { ["from": from, "to": to, "x": x, "y": y, "scale": scale] }
    init(from: Double, to: Double, x: Double, y: Double, scale: Double) { (self.from, self.to, self.x, self.y, self.scale) = (from, to, x, y, scale) }
    init?(_ d: [String: Any]) {
        guard let from = d["from"] as? Double, let to = d["to"] as? Double, to > from else { return nil }
        self.init(from: from, to: to, x: d["x"] as? Double ?? 0.5, y: d["y"] as? Double ?? 0.5, scale: min(max(d["scale"] as? Double ?? 1.8, 1), 5))
    }
}
/// 留下哪几段、各放几倍速。片子里的时间和录像里的时间在这里换。
struct Cuts {
    struct Part { var from: Double, to: Double, speed: Double }
    let parts: [Part]
    /// 每段在片子里从哪开始。
    let starts: [Double]
    let total: Double
    /// 没写、写错的就是整段。
    init(_ given: Any?, length: Double) {
        var end = 0.0
        let good = (given as? [[String: Any]] ?? []).compactMap { d -> Part? in
            guard let from = d["from"] as? Double, let to = d["to"] as? Double else { return nil }
            let part = Part(from: max(from, end), to: min(to, length), speed: min(max(d["speed"] as? Double ?? 1, 0.25), 16))
            guard part.to - part.from > 0.01 else { return nil }
            end = part.to
            return part
        }
        parts = good.isEmpty ? [Part(from: 0, to: length, speed: 1)] : good
        var at = 0.0
        starts = parts.map { part in defer { at += (part.to - part.from) / part.speed }; return at }
        total = at
    }
    /// 片子第几秒，是录像里的第几秒。
    func source(_ out: Double) -> Double {
        let n = max(0, (starts.firstIndex { $0 > out } ?? starts.count) - 1)
        return min(parts[n].from + max(0, out - starts[n]) * parts[n].speed, parts[n].to)
    }
    /// 录像里的第几秒，在片子里是第几秒。剪掉的地方算到下一段开头。
    func out(_ source: Double) -> Double {
        guard let n = parts.firstIndex(where: { source < $0.to }) else { return total }
        return starts[n] + max(0, source - parts[n].from) / parts[n].speed
    }
    func has(_ source: Double) -> Bool { parts.contains { $0.from <= source && source < $0.to } }
}
/// 点击离得近的合成一段：第一下前半秒推近，最后一下过一秒半拉远。几秒里满屏都在点的不放大，不然镜头乱晃。
func autoZooms(_ clicks: [[Double]], length: Double, scale: Double = 1.8) -> [Zoom] {
    var out: [Zoom] = []
    var group: [[Double]] = []
    let close = {
        guard let first = group.first, let last = group.last else { return }
        let n = Double(group.count)
        defer { group = [] }
        let spread = { (at: Int) in group.map { $0[at] }.max()! - group.map { $0[at] }.min()! }
        guard max(spread(1), spread(2)) < 1 / scale else { return }
        out.append(Zoom(from: max(0, first[0] - 0.5), to: min(length, last[0] + 1.5), x: group.reduce(0) { $0 + $1[1] } / n, y: group.reduce(0) { $0 + $1[2] } / n, scale: scale))
    }
    for click in clicks where click.count >= 3 && (0...1).contains(click[1]) && (0...1).contains(click[2]) && click[0] <= length {
        if let last = group.last, click[0] - last[0] > 2.5 { close() }
        group.append(click)
    }
    close()
    return out
}
/// 每一格的镜头：中心和倍数。像弹簧一样过去，不越过头。
struct Camera {
    static let rate = 60.0
    var frames: [(x: Double, y: Double, scale: Double)] = []
    init(_ zooms: [Zoom], cursor: Track, length: Double, follow: Bool) {
        let count = Int(length * Camera.rate) + 2
        var (now, speed) = ((x: 0.5, y: 0.5, scale: 1.0), (x: 0.0, y: 0.0, scale: 0.0))
        let (pull, dt) = (6.5, 1 / Camera.rate)
        let step = { (at: inout Double, v: inout Double, to: Double) in
            let a = pull * pull * (to - at) - 2 * pull * v
            v += a * dt
            at += v * dt
        }
        for n in 0..<count {
            let t = Double(n) * dt
            var to = (x: 0.5, y: 0.5, scale: 1.0)
            if let zoom = zooms.first(where: { $0.from <= t && t < $0.to }) {
                to = (zoom.x, zoom.y, zoom.scale)
                if follow, let p = cursor.at(t) {
                    // 光标快出画面了才跟过去，不然镜头一直晃
                    let reach = 0.5 / zoom.scale * 0.7
                    to.x = min(max(now.x, p.x - reach), p.x + reach)
                    to.y = min(max(now.y, p.y - reach), p.y + reach)
                    if t - zoom.from < 0.6 { (to.x, to.y) = (zoom.x, zoom.y) }
                }
            }
            step(&now.x, &speed.x, to.x)
            step(&now.y, &speed.y, to.y)
            step(&now.scale, &speed.scale, to.scale)
            // 不露出画面外面
            let half = 0.5 / max(now.scale, 1)
            frames.append((min(max(now.x, half), 1 - half), min(max(now.y, half), 1 - half), max(now.scale, 1)))
        }
    }
    func at(_ t: Double) -> (x: Double, y: Double, scale: Double) { frames[min(max(Int((t * Camera.rate).rounded()), 0), frames.count - 1)] }
}
/// 光标走的路。先正着再倒着抹一遍，平滑但不拖后。
struct Track {
    private var points: [(t: Double, x: Double, y: Double)]
    init(_ moves: [[Double]], smooth: Double) {
        points = moves.filter { $0.count >= 3 }.map { ($0[0], $0[1], $0[2]) }
        guard smooth > 0, points.count > 2 else { return }
        for order in [Array(points.indices.dropFirst()), points.indices.dropLast().reversed()] {
            for n in order {
                let before = points[order.first! == 1 ? n - 1 : n + 1]
                let k = 1 - exp(-abs(points[n].t - before.t) / smooth)
                points[n].x = before.x + (points[n].x - before.x) * k
                points[n].y = before.y + (points[n].y - before.y) * k
            }
        }
    }
    func at(_ t: Double) -> (x: Double, y: Double)? {
        guard let first = points.first, let last = points.last else { return nil }
        if t <= first.t { return (first.x, first.y) }
        if t >= last.t { return (last.x, last.y) }
        var (low, high) = (0, points.count - 1)
        while high - low > 1 { let mid = (low + high) / 2; if points[mid].t <= t { low = mid } else { high = mid } }
        let (a, b) = (points[low], points[high])
        let k = (t - a.t) / max(b.t - a.t, 0.0001)
        return (a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k)
    }
}
