// 标过的图能再改：底图和标注另存一份在工具的数据文件夹里。
import AppKit
import CryptoKit

/// 一张图能再改的那份：`layers/<路径的指纹>.png` 是盖好的底图，`.json` 是还能挪的标注。
/// shortcut: 认的是路径、大小和修改时间，在访达里改了名就只能当普通图片改；要跟着改名走，得换成认文件编号。
extension Layers {
    private struct Saved: Codable {
        struct One: Codable {
            var kind: Int, points: [CGPoint], color: [CGFloat], width: CGFloat, text: String, number: Int
            /// 一个单位画成几个像素。
            var unit: CGFloat
            var plate: Bool?
        }
        var file: String, size: Int, changed: Date, scale: CGFloat, marks: [One], dress: String?
    }
    static let folder = dataFolder.appendingPathComponent("layers")
    private static func place(_ url: URL) -> URL {
        folder.appendingPathComponent(SHA256.hash(data: Data(url.standardizedFileURL.path.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined())
    }
    private static func look(_ url: URL) -> (size: Int, changed: Date)? {
        guard let info = try? FileManager.default.attributesOfItem(atPath: url.path), let size = info[.size] as? Int, let changed = info[.modificationDate] as? Date else { return nil }
        return (size, changed)
    }
    /// 图还是我们存下时那样。别的应用改过的，再用旧底图会把那次修改丢掉，也可能把它盖住的露出来。
    private static func same(_ saved: Saved) -> Bool {
        guard let now = look(URL(fileURLWithPath: saved.file)) else { return false }
        return now.size == saved.size && abs(now.changed.timeIntervalSince(saved.changed)) < 0.001
    }

    func keep(for url: URL) throws {
        guard let now = Layers.look(url) else { return }
        try FileManager.default.createDirectory(at: Layers.folder, withIntermediateDirectories: true)
        let place = Layers.place(url)
        let marks = marks.map { one in
            let color = one.color.usingColorSpace(.sRGB) ?? .systemRed
            return Saved.One(kind: one.kind.rawValue, points: one.points.map { CGPoint(x: ($0.x - corner.x) * scale, y: ($0.y - corner.y) * scale) }, color: [color.redComponent, color.greenComponent, color.blueComponent], width: one.width, text: one.text, number: one.number, unit: scale * one.zoom, plate: one.plate ? true : nil)
        }
        try writePNG(base, place.appendingPathExtension("png"), scale: scale)
        try JSONEncoder().encode(Saved(file: url.standardizedFileURL.path, size: now.size, changed: now.changed, scale: scale, marks: marks, dress: dress)).write(to: place.appendingPathExtension("json"), options: .atomic)
    }
    static func drop(for url: URL) { for end in ["png", "json"] { try? FileManager.default.removeItem(at: place(url).appendingPathExtension(end)) } }

    /// 再打开时用：底图，和按 `scale`（一点几个像素）摆好的标注。没有、对不上都是空的。
    static func open(_ url: URL, scale: CGFloat) -> (base: CGImage, marks: [Mark], dress: String?)? {
        let place = Self.place(url)
        guard let data = try? Data(contentsOf: place.appendingPathExtension("json")), let saved = try? JSONDecoder().decode(Saved.self, from: data) else { return nil }
        guard same(saved), let bits = try? Data(contentsOf: place.appendingPathExtension("png")), let base = try? bitmap(bits) else { drop(for: url); return nil }
        let marks = saved.marks.compactMap { one -> Mark? in
            guard let kind = Kind(rawValue: one.kind), one.points.count > 1, one.color.count == 3 else { return nil }
            let mark = Mark(kind, .zero, NSColor(srgbRed: one.color[0], green: one.color[1], blue: one.color[2], alpha: 1), one.width)
            (mark.points, mark.text, mark.number, mark.zoom) = (one.points.map { CGPoint(x: $0.x / scale, y: $0.y / scale) }, one.text, one.number, one.unit / scale)
            mark.plate = one.plate ?? false
            return mark
        }
        return (base, marks, saved.dress)
    }
    /// 图删了、换了，这份也不留。
    static func sweep() {
        let all = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        for note in all where note.pathExtension == "json" {
            if let data = try? Data(contentsOf: note), let saved = try? JSONDecoder().decode(Saved.self, from: data), same(saved) { continue }
            for end in ["png", "json"] { try? FileManager.default.removeItem(at: note.deletingPathExtension().appendingPathExtension(end)) }
        }
        // 只写成了一半的
        for base in all where base.pathExtension == "png" && !FileManager.default.fileExists(atPath: base.deletingPathExtension().appendingPathExtension("json").path) { try? FileManager.default.removeItem(at: base) }
    }
}
