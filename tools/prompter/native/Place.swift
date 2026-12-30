// 提词窗放哪、怎么拖、怎么改大小。只算数，屏幕从外面给，`check` 能跑。
import AppKit

/// 一块屏幕上贴着摄像头的位置：刘海底下，或者屏幕上边、菜单栏下面。
struct Spot {
    let frame: CGRect
    let top: Double
    let notch: Bool
    static var all: [Spot] {
        NSScreen.screens.map { one in
            let notch = one.safeAreaInsets.top > 0
            return Spot(frame: one.frame, top: notch ? one.frame.maxY - one.safeAreaInsets.top : one.visibleFrame.maxY, notch: notch)
        }
    }
}
let least = CGSize(width: 300, height: 110)

/// 一开始放哪。没拖过就贴着带刘海的那块屏，没有就主屏；上次那块屏不在了也一样。
func home(_ o: Options, _ spots: [Spot]) -> (frame: CGRect, docked: Bool) {
    let usual = spots.first(where: \.notch) ?? spots[0]
    let size = o.place.map { CGSize(width: $0[2], height: $0[3]) } ?? CGSize(width: 560, height: o.size * o.gap * 4.6)
    let old = o.place.flatMap { p in spots.first { $0.frame.contains(CGPoint(x: p[0], y: p[1] - 1)) } }
    let on = old ?? usual
    let width = min(max(size.width, least.width), on.frame.width), height = min(max(size.height, least.height), on.frame.height * 0.8)
    if o.docked || old == nil { return (CGRect(x: on.frame.midX - width / 2, y: on.top - height, width: width, height: height), true) }
    return (CGRect(x: o.place![0] - width / 2, y: o.place![1] - height, width: width, height: height), false)
}
/// 按在哪条边上：左右 -1、1，底下 1；零是中间，拖着走。
struct Grip: Equatable { var x = 0, y = 0; static let zero = Grip() }
func grip(_ p: CGPoint, _ size: CGSize) -> Grip {
    let corner = p.y > size.height - 16
    let reach: Double = corner ? 16 : 7
    return Grip(x: p.x < reach ? -1 : p.x > size.width - reach ? 1 : 0, y: p.y > size.height - 7 || corner && (p.x < 16 || p.x > size.width - 16) ? 1 : 0)
}
/// 拖了这么多以后。`by` 往下是正的。贴着摄像头时左右一起变，保持在正中。
func pulled(_ frame: CGRect, _ grip: Grip, _ by: CGSize, docked: Bool, on screen: CGRect) -> CGRect {
    if grip == .zero { return frame.offsetBy(dx: by.width, dy: -by.height) }
    var next = frame
    if grip.x != 0 {
        next.size.width = min(screen.width, max(least.width, frame.width + by.width * Double(grip.x) * (docked ? 2 : 1)))
        next.origin.x = docked ? frame.midX - next.width / 2 : grip.x < 0 ? frame.maxX - next.width : frame.minX
    }
    if grip.y != 0 { next.size.height = min(screen.height * 0.8, max(least.height, frame.height + by.height)) }
    next.origin.y = frame.maxY - next.height
    return next
}
/// 松手时离摄像头很近，就贴上去。
func settled(_ frame: CGRect, _ spots: [Spot]) -> (frame: CGRect, docked: Bool) {
    for one in spots where one.frame.intersects(frame) && abs(frame.midX - one.frame.midX) < 40 && abs(frame.maxY - one.top) < 28 {
        return (CGRect(x: one.frame.midX - frame.width / 2, y: one.top - frame.height, width: frame.width, height: frame.height), true)
    }
    return (frame, false)
}
func places() -> [String] {
    var wrong: [String] = []
    func same<T: Equatable>(_ got: T, _ want: T, _ what: String) { if got != want { wrong.append("\(what)：是 \(got)，该是 \(want)") } }
    let out = Spot(frame: CGRect(x: 1512, y: 0, width: 1920, height: 1080), top: 1055, notch: false), mac = Spot(frame: CGRect(x: 0, y: 0, width: 1512, height: 982), top: 950, notch: true)
    var o = Options()
    (o.size, o.gap) = (30, 1)
    same(home(o, [out, mac]).frame, CGRect(x: 476, y: 812, width: 560, height: 138), "贴着刘海")
    same(home(o, [out]).frame.maxY, 1055, "外接屏贴着上边")
    o.place = [2000, 700, 500, 200]
    same(home(o, [mac, out]).frame, CGRect(x: 2222, y: 855, width: 500, height: 200), "贴在上次那块屏")
    o.docked = false
    same(home(o, [mac, out]).frame, CGRect(x: 1750, y: 500, width: 500, height: 200), "拖到别处的还在那里")
    same(home(o, [mac]).docked, true, "那块屏拔了就贴回去")
    let box = CGRect(x: 100, y: 100, width: 400, height: 200), size = box.size, screen = mac.frame
    same([grip(CGPoint(x: 200, y: 100), size), grip(CGPoint(x: 3, y: 90), size), grip(CGPoint(x: 390, y: 190), size), grip(CGPoint(x: 200, y: 197), size)], [.zero, Grip(x: -1, y: 0), Grip(x: 1, y: 1), Grip(x: 0, y: 1)], "按在哪")
    same(pulled(box, .zero, CGSize(width: 10, height: 20), docked: false, on: screen), CGRect(x: 110, y: 80, width: 400, height: 200), "拖着走")
    same(pulled(box, Grip(x: 1, y: 1), CGSize(width: 10, height: 20), docked: true, on: screen), CGRect(x: 90, y: 80, width: 420, height: 220), "贴着时两边一起变")
    same(pulled(box, Grip(x: -1, y: 0), CGSize(width: 900, height: 0), docked: false, on: screen), CGRect(x: 200, y: 100, width: 300, height: 200), "不小于最小")
    same(settled(CGRect(x: 580, y: 740, width: 400, height: 200), [mac]).frame, CGRect(x: 556, y: 750, width: 400, height: 200), "靠近就贴上")
    same(settled(box, [mac]).docked, false, "离得远不贴")
    return wrong
}
