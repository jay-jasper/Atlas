// 提词窗放哪、怎么拖、怎么改大小。只算数，屏幕从外面给，自检能跑。
import AppKit

/// 一块屏幕上贴着摄像头的位置：刘海底下，或者屏幕上边、菜单栏下面。
struct PromptSpot {
    let frame: CGRect
    let top: Double
    let notch: Bool
    static var all: [PromptSpot] {
        NSScreen.screens.map { one in
            let notch = one.safeAreaInsets.top > 0
            return PromptSpot(frame: one.frame, top: notch ? one.frame.maxY - one.safeAreaInsets.top : one.visibleFrame.maxY, notch: notch)
        }
    }
}
let promptLeast = CGSize(width: 300, height: 110)

/// 一开始放哪。没拖过就贴着带刘海的那块屏，没有就主屏；上次那块屏不在了也一样。
func promptHome(_ o: PromptOptions, _ spots: [PromptSpot]) -> (frame: CGRect, docked: Bool) {
    let usual = spots.first(where: \.notch) ?? spots[0]
    let size = o.place.map { CGSize(width: $0[2], height: $0[3]) } ?? CGSize(width: 560, height: o.size * o.gap * 4.6)
    let old = o.place.flatMap { p in spots.first { $0.frame.contains(CGPoint(x: p[0], y: p[1] - 1)) } }
    let on = old ?? usual
    let width = min(max(size.width, promptLeast.width), on.frame.width), height = min(max(size.height, promptLeast.height), on.frame.height * 0.8)
    if o.docked || old == nil { return (CGRect(x: on.frame.midX - width / 2, y: on.top - height, width: width, height: height), true) }
    return (CGRect(x: o.place![0] - width / 2, y: o.place![1] - height, width: width, height: height), false)
}
/// 按在哪条边上：左右 -1、1，底下 1；零是中间，拖着走。
struct PromptGrip: Equatable { var x = 0, y = 0; static let zero = PromptGrip() }
func promptGrip(_ p: CGPoint, _ size: CGSize) -> PromptGrip {
    let corner = p.y > size.height - 16
    let reach: Double = corner ? 16 : 7
    return PromptGrip(x: p.x < reach ? -1 : p.x > size.width - reach ? 1 : 0, y: p.y > size.height - 7 || corner && (p.x < 16 || p.x > size.width - 16) ? 1 : 0)
}
/// 拖了这么多以后。`by` 往下是正的。贴着摄像头时左右一起变，保持在正中。
func promptPulled(_ frame: CGRect, _ grip: PromptGrip, _ by: CGSize, docked: Bool, on screen: CGRect) -> CGRect {
    if grip == .zero { return frame.offsetBy(dx: by.width, dy: -by.height) }
    var next = frame
    if grip.x != 0 {
        next.size.width = min(screen.width, max(promptLeast.width, frame.width + by.width * Double(grip.x) * (docked ? 2 : 1)))
        next.origin.x = docked ? frame.midX - next.width / 2 : grip.x < 0 ? frame.maxX - next.width : frame.minX
    }
    if grip.y != 0 { next.size.height = min(screen.height * 0.8, max(promptLeast.height, frame.height + by.height)) }
    next.origin.y = frame.maxY - next.height
    return next
}
/// 松手时离摄像头很近，就贴上去。
func promptSettled(_ frame: CGRect, _ spots: [PromptSpot]) -> (frame: CGRect, docked: Bool) {
    for one in spots where one.frame.intersects(frame) && abs(frame.midX - one.frame.midX) < 40 && abs(frame.maxY - one.top) < 28 {
        return (CGRect(x: one.frame.midX - frame.width / 2, y: one.top - frame.height, width: frame.width, height: frame.height), true)
    }
    return (frame, false)
}
