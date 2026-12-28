import AppKit

/// 告诉工具取到了什么，用 Display P3 写，不丢掉更鲜艳的颜色。
func say(_ color: NSColor) -> Never {
    guard let p3 = color.usingColorSpace(.displayP3) else { give(up: say("读不出这个颜色", "Couldn’t read that color")) }
    tell("color(display-p3 \(p3.redComponent) \(p3.greenComponent) \(p3.blueComponent))")
    exit(0)
}
final class Picker: Frozen {
    static let cells = 15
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
        // 放大镜：一格一个像素，中间那格就是要取的
        let (cell, count) = (CGFloat(9), Picker.cells)
        let side = cell * CGFloat(count)
        let box = CGRect(x: point.x - side / 2, y: point.y - side / 2, width: side, height: side)
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(ovalIn: box).addClip()
        for row in 0..<count {
            for column in 0..<count {
                let (px, py) = (x + column - count / 2, y + row - count / 2)
                let inside = px >= 0 && py >= 0 && px < shot.width && py < shot.height
                (inside ? shot.color(px, py) : .black).setFill()
                CGRect(x: box.minX + CGFloat(column) * cell, y: box.minY + CGFloat(row) * cell, width: cell, height: cell).fill()
            }
        }
        NSGraphicsContext.restoreGraphicsState()
        for (color, width) in [(NSColor.black.withAlphaComponent(0.5), CGFloat(4)), (.white, 2)] {
            color.setStroke()
            let ring = NSBezierPath(ovalIn: box)
            ring.lineWidth = width
            ring.stroke()
            let middle = NSBezierPath(rect: CGRect(x: point.x - cell / 2, y: point.y - cell / 2, width: cell, height: cell))
            middle.lineWidth = width / 2
            middle.stroke()
        }
        let color = shot.color(x, y)
        let rgb = color.usingColorSpace(.sRGB) ?? color
        let hex = String(format: "#%02X%02X%02X", Int((rgb.redComponent * 255).rounded()), Int((rgb.greenComponent * 255).rounded()), Int((rgb.blueComponent * 255).rounded()))
        label(hex, near: CGPoint(x: point.x + side / 2 - 12, y: point.y + side / 2 - 12), swatch: color)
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
