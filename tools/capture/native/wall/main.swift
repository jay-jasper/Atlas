// 截图墙：截图文件夹里有什么，小图、图上的字，复制、删掉、清过期的。
import AppKit
import AVFoundation

let pictures = Set(["png", "jpg", "jpeg", "heic", "tiff", "gif", "webp"]), videos = Set(["mp4", "mov", "m4v"])
func all() throws -> [URL] { try library(pictures.union(videos)) }
func about(_ url: URL) -> (made: Double, size: Int) {
    let info = try? FileManager.default.attributesOfItem(atPath: url.path)
    return (((info?[.creationDate] ?? info?[.modificationDate]) as? Date)?.timeIntervalSince1970 ?? 0, info?[.size] as? Int ?? 0)
}
func isVideo(_ url: URL) -> Bool { videos.contains(url.pathExtension.lowercased()) }
/// 只读文件头，不解开整张图。
func shape(_ url: URL) -> (width: Int, height: Int) {
    if isVideo(url) {
        guard let track = AVURLAsset(url: url).tracks(withMediaType: .video).first else { return (0, 0) }
        let size = track.naturalSize.applying(track.preferredTransform)
        return (Int(abs(size.width)), Int(abs(size.height)))
    }
    guard let picture = try? Picture(url) else { return (0, 0) }
    // 5 到 8 是横过来存的
    return (picture.info[kCGImagePropertyOrientation] as? Int ?? 1) > 4 ? (picture.height, picture.width) : (picture.width, picture.height)
}
/// 几张一起做，顺序不变。
func each<T>(_ all: [URL], _ job: @escaping (URL) -> T) -> [T] {
    var out = [T?](repeating: nil, count: all.count)
    let lock = NSLock()
    DispatchQueue.concurrentPerform(iterations: all.count) { n in
        let made = autoreleasepool { job(all[n]) }
        lock.withLock { out[n] = made }
    }
    return out.map { $0! }
}
/// 给界面显示的图。有透明的才用 PNG，JPG 小得多。读不出来是空的。
func shown(_ url: URL, longest: Int) -> String {
    let image: CGImage?
    if isVideo(url) {
        let maker = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        (maker.appliesPreferredTrackTransform, maker.maximumSize) = (true, CGSize(width: longest, height: longest))
        image = try? maker.copyCGImage(at: .zero, actualTime: nil)
    } else { image = try? Picture(url).image(longest: longest) }
    guard let image else { return "" }
    if seeThrough(image) { return png(image).map { "data:image/png;base64," + $0.base64EncodedString() } ?? "" }
    let jpeg = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.8])
    return jpeg.map { "data:image/jpeg;base64," + $0.base64EncodedString() } ?? ""
}
/// 真有透明的点，例如带阴影的窗口截图。很多图只是写着有。
func seeThrough(_ image: CGImage) -> Bool {
    guard ![.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo) else { return false }
    let side = 64
    var alpha = [UInt8](repeating: 0, count: side * side)
    guard let context = CGContext(data: &alpha, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.alphaOnly.rawValue) else { return true }
    context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
    return alpha.contains { $0 < 250 }
}
/// 录屏旁边藏着的数据和编辑：里面有按过的键，录像删了它们也要走。
func beside(_ url: URL) -> [URL] {
    guard isVideo(url) else { return [] }
    let name = url.deletingPathExtension().lastPathComponent
    return ["atlas", "edit"].map { url.deletingLastPathComponent().appendingPathComponent(".\(name).\($0).json") }.filter { FileManager.default.fileExists(atPath: $0.path) }
}
/// 复制成图片，`plain` 是不带文件地址。
func copy(_ args: [String], plain: Bool) throws -> Bool {
    copyPlain = plain
    let files = args.map { URL(fileURLWithPath: $0) }
    if files.count == 1, !isVideo(files[0]) { try copyShot(Picture(files[0]).image(), scale: scaleOf(files[0])) } else {
        NSPasteboard.general.clearContents()
        guard NSPasteboard.general.writeObjects(files as [NSURL]) else { throw Problem("无法写入剪贴板", "Couldn’t write to the clipboard") }
    }
    return true
}
let jobs: [String: ([String]) throws -> Any] = [
    "list": { _ in
        each(try all()) { url in
            let (a, s) = (about(url), shape(url))
            return ["path": url.path, "at": Int(a.made * 1000), "size": a.size, "video": isVideo(url), "ours": isOurs(url), "width": s.width, "height": s.height] as [String: Any]
        }
    },
    "small": { args in each(args.map { URL(fileURLWithPath: $0) }) { ["path": $0.path, "image": shown($0, longest: 640)] } },
    "large": { args in shown(URL(fileURLWithPath: args[0]), longest: 2400) },
    // 图上的字。读不出来的当没有字，不耽误后面的
    "read": { args in
        args.map { path -> [String: Any] in
            let words = try? see(Picture(URL(fileURLWithPath: path)).image(longest: 3000), codes: false).lines.map(\.text).joined(separator: "\n")
            return ["path": path, "text": words ?? ""]
        }
    },
    // 一张图放图本身，几张或者录像放文件
    "copy": { args in try copy(args, plain: false) },
    "copy-plain": { args in try copy(args, plain: true) },
    // 文件在哪，一行一个
    "copy-path": { args in
        NSPasteboard.general.clearContents()
        guard NSPasteboard.general.setString(args.joined(separator: "\n"), forType: .string) else { throw Problem("无法写入剪贴板", "Couldn’t write to the clipboard") }
        return true
    },
    // 存到别处：第一个是文件夹，重名的加编号
    "export": { args in
        for path in args.dropFirst() {
            let file = URL(fileURLWithPath: path)
            try FileManager.default.copyItem(at: file, to: fresh(URL(fileURLWithPath: args[0]).appendingPathComponent(file.lastPathComponent)))
        }
        return true
    },
    // 进废纸篓，说出放到了哪，撤销时放回来。有的没成，成了的照样说，不然没法放回来
    "trash": { args in
        var (moved, failed): ([[String]], Error?) = ([], nil)
        for file in args.map({ URL(fileURLWithPath: $0) }).flatMap({ [$0] + beside($0) }) {
            var place: NSURL?
            do {
                try FileManager.default.trashItem(at: file, resultingItemURL: &place)
                moved.append([file.path, place?.path ?? ""])
            } catch { failed = error }
        }
        if moved.isEmpty, let failed { throw failed }
        return moved
    },
    "back": { args in
        for n in stride(from: 0, to: args.count - 1, by: 2) { try FileManager.default.moveItem(atPath: args[n + 1], toPath: args[n]) }
        return true
    },
    // 只清我们自己存的，用户放进来的不动。图没了，标注的底图也跟着清
    "old": { args in
        defer { Layers.sweep() }
        guard args[0] != "never" else { return 0 }
        let (days, stars) = (Double(args[0]) ?? 30, Set(args.dropFirst()))
        let before = Date().timeIntervalSince1970 - days * 86400
        return try all().filter { isOurs($0) && !stars.contains($0.path) && about($0).made < before }.reduce(into: 0) { count, url in
            for file in [url] + beside(url) { try FileManager.default.trashItem(at: file, resultingItemURL: nil) }
            count += 1
        }
    },
    "reveal": { args in
        NSWorkspace.shared.activateFileViewerSelecting(args.isEmpty ? [try readyFolder()] : args.map { URL(fileURLWithPath: $0) })
        return true
    },
    "open": { args in NSWorkspace.shared.open(URL(fileURLWithPath: args[0])) },
]
once(collaging.merging(jobs) { $1 })
