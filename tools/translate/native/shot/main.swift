import AppKit

/// 挨着的行合成一段再翻，断开的句子才翻得通。
struct Block {
    var lines: [String]
    var box: CGRect
    var height: CGFloat
    var text: String {
        lines.dropFirst().reduce(lines[0]) { all, line in
            let wide = { (s: Unicode.Scalar?) in (s?.value ?? 0) >= 0x2E80 }
            return all + (wide(all.unicodeScalars.last) || wide(line.unicodeScalars.first) ? "" : " ") + line
        }
    }
}
func blocks(_ lines: [(text: String, box: CGRect)], _ size: CGSize) -> [Block] {
    var out: [Block] = []
    for line in lines where line.text.contains(where: \.isLetter) {
        let box = CGRect(x: line.box.minX * size.width, y: line.box.minY * size.height, width: line.box.width * size.width, height: line.box.height * size.height)
        // 左边对齐、字号差不多、行距不大，就是同一段
        if let n = out.lastIndex(where: { b in
            abs(b.box.minX - box.minX) < box.height * 1.2 && abs(b.height - box.height) < box.height * 0.3 && box.minY - b.box.maxY < box.height * 0.8 && box.minY > b.box.minY && b.box.width > box.height * 8
        }) {
            out[n].lines.append(line.text)
            out[n].box = out[n].box.union(box)
        } else { out.append(Block(lines: [line.text], box: box, height: box.height)) }
    }
    return out
}
/// 把译文写回原位。底色取周围的，字色取底色的反面。
func cover(_ image: CGImage, _ blocks: [Block], _ texts: [String]) throws -> CGImage {
    let shot = try Shot(image, scale: 1)
    return try paint(image) {
        for (block, text) in zip(blocks, texts) {
            let box = block.box.insetBy(dx: -block.height * 0.12, dy: -block.height * 0.08)
            // 四周取一圈，出现最多的就是底色
            var seen: [Int: (Int, NSColor)] = [:]
            for n in 0..<24 {
                let t = CGFloat(n % 12) / 12
                let p = n < 12 ? CGPoint(x: box.minX + box.width * t, y: box.minY - 1) : CGPoint(x: box.minX + box.width * t, y: box.maxY + 1)
                let c = shot.pixel(Int(p.x), Int(p.y))
                let key = c.r / 12 * 10000 + c.g / 12 * 100 + c.b / 12
                seen[key] = ((seen[key]?.0 ?? 0) + 1, shot.color(Int(p.x), Int(p.y)))
            }
            let back = seen.values.max { $0.0 < $1.0 }!.1.usingColorSpace(.sRGB) ?? .white
            back.setFill()
            box.fill()
            let dark = back.redComponent * 0.3 + back.greenComponent * 0.59 + back.blueComponent * 0.11 < 0.55
            // 字号从原来的开始往小试，直到放得下
            var size = block.height * 0.82
            var words = NSAttributedString()
            while size > 6 {
                words = NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: size), .foregroundColor: dark ? NSColor.white : .black])
                let need = words.boundingRect(with: CGSize(width: box.width, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin])
                if need.height <= box.height + 1 { break }
                size *= 0.93
            }
            words.draw(with: box, options: [.usesLineFragmentOrigin])
        }
    }
}
final class Shown: NSObject {
    let (before, after, viewer, texts, scale): (CGImage, CGImage, Viewer, [String], CGFloat)
    private let swap = NSButton(title: say("看原文", "Show original"), target: nil, action: nil)
    init(_ before: CGImage, _ after: CGImage, _ texts: [String], _ scale: CGFloat, _ at: CGRect?) {
        (self.before, self.after, self.texts, self.scale) = (before, after, texts, scale)
        viewer = Viewer(after, scale: scale, title: say("译文", "Translation"), at: at)
        super.init()
        (swap.target, swap.action) = (self, #selector(turn))
        viewer.show([swap, NSButton(title: say("复制译文", "Copy text"), target: self, action: #selector(copyText)), NSButton(title: say("复制图片", "Copy image"), target: self, action: #selector(copyPicture))])
    }
    @objc func turn() {
        let original = viewer.picture.image === before
        viewer.picture.image = original ? after : before
        swap.title = original ? say("看原文", "Show original") : say("看译文", "Show translation")
    }
    @objc func copyText() { tell(["copy": texts.joined(separator: "\n\n")]); exit(0) }
    @objc func copyPicture() {
        do { try copyShot(viewer.picture.image, scale: scale); tell(["copied": true]); exit(0) } catch { give(up: explain(error)) }
    }
}
var shown: Shown?
/// 一段一段翻。系统的一次给它；要联网的一次最多同时问四段，多了对方会拒绝。
func translate(_ texts: [String], _ d: [String: String], from: String?, to: String, _ done: @escaping (Result<[String], Error>) -> Void) {
    let engine = d["engine"] ?? "system"
    if engine == "system" { return translate(texts, from: from, to: to, done) }
    let wait = Hint()
    wait.show(say("正在翻译", "Translating"), seconds: 0)
    if engine == "ai" {
        // 交给工具去问 AI，等它把译文一段对一段送回来
        tell(["translate": texts, "to": to])
        return DispatchQueue.global().async {
            let back = readLine().flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
            DispatchQueue.main.async {
                wait.hide()
                if let made = back?["made"] as? [String], made.count == texts.count { done(.success(made)) } else { exit(0) } // 没翻成，工具那边已经说了
            }
        }
    }
    Task { @MainActor in
        defer { _ = wait } // 翻完以前提示要留着
        do {
            var made = texts
            try await withThrowingTaskGroup(of: (Int, String).self) { group in
                var next = 0
                func more() {
                    guard next < texts.count else { return }
                    let n = next
                    next += 1
                    group.addTask { (n, try await go(Ask(text: texts[n], to: to, key: d["key"] ?? ""))) }
                }
                for _ in 0..<4 { more() }
                while let (n, text) = try await group.next() {
                    made[n] = text
                    more()
                }
            }
            wait.hide()
            done(.success(made))
        } catch {
            wait.hide()
            done(.failure(error))
        }
    }
}
NSApplication.shared.setActivationPolicy(.accessory)
do {
    // 要什么从标准输入来，一行，里面有密钥，不放在参数里
    let d = (try? JSONSerialization.jsonObject(with: Data((readLine() ?? "").utf8)) as? [String: String]) ?? [:]
    guard let (image, scale) = try given(d["file"]) else { tell(NSNull()); exit(0) }
    let at = placeFrom(d["at"])
    let found = blocks(try see(image, codes: false).lines, CGSize(width: image.width, height: image.height))
    guard !found.isEmpty else { throw Problem("图上没有认出文字", "No text found in the image") }
    let way = directions(found.map(\.text).joined(separator: "\n"), mine: d["mine"] ?? "zh-Hans", other: d["other"] ?? "en")
    // 自检：不翻译，把原文倒过来写回去
    if let out = d["check"] {
        try writePNG(try cover(image, found, found.map { String($0.text.reversed()) }), URL(fileURLWithPath: out), scale: 1)
        tell(["blocks": found.count, "from": way.from ?? "", "to": way.to])
        exit(0)
    }
    DispatchQueue.main.async {
        translate(found.map(\.text), d, from: way.from, to: way.to) { result in
            do {
                let texts = try result.get()
                shown = Shown(image, try cover(image, found, texts), texts, scale, at)
            } catch { give(up: explain(error)) }
        }
    }
    stay()
} catch { give(up: explain(error)) }
