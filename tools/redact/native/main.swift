import AppKit
import Vision

/// 找到的一处：在哪，是什么。
struct Found { var box: CGRect; var kind: String; var on = true }

private let patterns: [(String, String)] = [
    ("email", #"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"#),
    ("phone", #"(?<!\d)(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)|(?<!\d)\+\d{1,3}[ -]?\(?\d{2,4}\)?(?:[ -]?\d{3,4}){2,3}(?!\d)|\(\d{3}\) ?\d{3}-\d{4}"#),
    ("id", #"(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)"#),
    ("ip", #"(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])"#),
    ("key", #"(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[abps]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----"#),
    ("secret", #"(?i)(?:password|passwd|secret|token|api[_ -]?key|密码|口令)\s*[:=：]\s*\S+"#),
]
private let cards = #"(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)"#
/// 银行卡号最后一位是校验位，对得上才算。
func isCard(_ text: String) -> Bool {
    let digits = text.compactMap(\.wholeNumberValue)
    guard (13...19).contains(digits.count), Set(digits).count > 1 else { return false }
    let sum = digits.reversed().enumerated().reduce(0) { all, one in
        let d = one.offset % 2 == 1 ? one.element * 2 : one.element
        return all + (d > 9 ? d - 9 : d)
    }
    return sum % 10 == 0
}
func kinds(_ text: String) -> [(String, Range<String.Index>)] {
    let whole = NSRange(text.startIndex..., in: text)
    var out: [(String, Range<String.Index>)] = []
    for (kind, pattern) in patterns + [("card", cards)] {
        for match in try! NSRegularExpression(pattern: pattern).matches(in: text, range: whole) {
            guard let range = Range(match.range, in: text), kind != "card" || isCard(String(text[range])) else { continue }
            out.append((kind, range))
        }
    }
    return out
}
/// 出错就抛，不当成"没有发现"。
func find(_ image: CGImage, faces: Bool) throws -> [Found] {
    let (words, bars, people) = (VNRecognizeTextRequest(), VNDetectBarcodesRequest(), VNDetectFaceRectanglesRequest())
    words.recognitionLanguages = ["zh-Hans", "en-US"]
    words.usesLanguageCorrection = false // 纠错会把号码改掉
    try VNImageRequestHandler(cgImage: image).perform([words, bars] + (faces ? [people] : []))
    let size = CGSize(width: image.width, height: image.height)
    let real = { (b: CGRect) in CGRect(x: b.minX * size.width, y: (1 - b.maxY) * size.height, width: b.width * size.width, height: b.height * size.height) }
    var out: [Found] = []
    for line in words.results ?? [] {
        guard let best = line.topCandidates(1).first else { continue }
        for (kind, range) in kinds(best.string) {
            let box = (try? best.boundingBox(for: range))?.boundingBox ?? line.boundingBox
            out.append(Found(box: real(box).insetBy(dx: -4, dy: -3), kind: kind))
        }
    }
    for bar in bars.results ?? [] { out.append(Found(box: real(bar.boundingBox).insetBy(dx: -4, dy: -4), kind: "code")) }
    for face in people.results ?? [] { out.append(Found(box: real(face.boundingBox).insetBy(dx: -6, dy: -10), kind: "face")) }
    // 重叠的合成一块
    var merged: [Found] = []
    for one in out { if let n = merged.firstIndex(where: { $0.box.intersects(one.box) }) { merged[n].box = merged[n].box.union(one.box) } else { merged.append(one) } }
    return merged
}
/// 实心盖住，原来的像素不在新图里了。
func covered(_ image: CGImage, _ found: [Found]) throws -> CGImage {
    try paint(image) {
        NSColor.black.setFill()
        for one in found where one.on { one.box.fill() }
    }
}
final class Shown: NSObject {
    let viewer: Viewer
    let image: CGImage
    let scale: CGFloat
    var found: [Found]
    var new: CGRect?
    init(_ image: CGImage, _ found: [Found], _ scale: CGFloat, _ at: CGRect?) {
        (self.image, self.found, self.scale) = (image, found, scale)
        viewer = Viewer(image, scale: scale, title: "", at: at)
        super.init()
        title()
        viewer.picture.over = { [unowned self] in
            for one in self.found {
                if one.on { NSColor.black.setFill(); one.box.fill() } else {
                    NSColor.systemOrange.setStroke()
                    let ring = NSBezierPath(rect: one.box)
                    ring.lineWidth = 2 * scale
                    ring.setLineDash([6 * scale, 4 * scale], count: 2, phase: 0)
                    ring.stroke()
                }
            }
            if let new = self.new { NSColor.black.withAlphaComponent(0.6).setFill(); new.fill() }
        }
        viewer.picture.click = { [unowned self] p in
            guard let n = self.found.lastIndex(where: { $0.box.contains(p) }) else { return }
            if self.found[n].kind == "mine" { self.found.remove(at: n) } else { self.found[n].on.toggle() }
            self.title()
        }
        viewer.picture.drag = { [unowned self] box, done in
            self.new = done ? nil : box
            if done { self.found.append(Found(box: box, kind: "mine")) }
            self.title()
        }
        viewer.show([NSButton(title: say("保存", "Save"), target: self, action: #selector(save)), NSButton(title: say("复制", "Copy"), target: self, action: #selector(copyIt))])
    }
    private func title() {
        let count = found.count { $0.on }
        viewer.window.title = count == 0 ? say("没有找到要遮的。拖一下，自己遮", "Nothing sensitive found. Drag to cover something yourself") : say("遮住 \(count) 处。点一下取消，拖一下加一处", "\(count) covered. Click to uncover, drag to add")
        viewer.picture.needsDisplay = true
    }
    @objc func copyIt() { finish { try copyShot($0, scale: scale); return "copy" } }
    @objc func save() { finish { try keepShot($0, scale: scale, name: say("已打码", "Redacted")); return "save" } }
    private func finish(_ use: (CGImage) throws -> String) {
        do { tell(["done": try use(try covered(image, found))]); exit(0) } catch { give(up: explain(error)) }
    }
}
var shown: Shown?
let arguments = Array(CommandLine.arguments.dropFirst())
NSApplication.shared.setActivationPolicy(.accessory)
switch arguments.first {
case "text": once(["text": { _ in let text = String(decoding: given(), as: UTF8.self); return kinds(text).map { [$0.0, String(text[$0.1])] } }])
default:
    do {
        // show 要不要遮脸 [图片] [位置]
        guard arguments.count >= 2 else { give(up: "arguments") }
        guard let (image, scale) = try given(arguments.count > 2 ? arguments[2] : nil) else { tell(NSNull()); exit(0) }
        shown = Shown(image, try find(image, faces: arguments[1] == "faces"), scale, placeFrom(arguments.last))
        stay()
    } catch { give(up: say("没能检查这张图：", "Couldn’t check this image: ") + explain(error)) }
}
