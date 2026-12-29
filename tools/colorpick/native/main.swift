import AppKit

/// 告诉工具取到了什么，用 Display P3 写，不丢掉更鲜艳的颜色。
func say(_ color: NSColor) -> Never {
    guard let p3 = color.usingColorSpace(.displayP3) else { give(up: say("读不出这个颜色", "Couldn’t read that color")) }
    tell("color(display-p3 \(p3.redComponent) \(p3.greenComponent) \(p3.blueComponent))")
    exit(0)
}
final class Picker: Frozen {
    override func mouseUp(with event: NSEvent) { choose(at(event)) }
    override func choose(_ point: CGPoint) { say(shot.color(Int(point.x), Int(point.y))) }
    override func finish() {
        tell(NSNull())
        exit(0)
    }
    override func draw(_ rect: NSRect) {
        super.draw(rect)
        guard let mouse else { return }
        let (x, y) = (Int(mouse.x), Int(mouse.y))
        let point = CGPoint(x: (mouse.x + 0.5) / shot.scale, y: (mouse.y + 0.5) / shot.scale)
        let box = lens(shot, x, y, center: point)
        label(shot.hex(x, y), near: CGPoint(x: box.maxX - 12, y: box.maxY - 12), swatch: shot.color(x, y))
    }
}
NSApplication.shared.setActivationPolicy(.accessory)
if CGPreflightScreenCaptureAccess() {
    freeze { Picker($0, $1) }
} else {
    // 没有录屏权限，用系统自己的取样器，不用授权
    let sampler = NSColorSampler()
    sampler.show { color in
        guard let color else {
            tell(NSNull())
            exit(0)
        }
        say(color)
    }
    stay()
}
