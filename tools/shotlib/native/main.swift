import AppKit
import AVFoundation

let pictures = Set(["png", "jpg", "jpeg", "heic", "tiff", "gif", "webp"]), videos = Set(["mp4", "mov", "m4v"])
func all() throws -> [URL] {
    guard FileManager.default.fileExists(atPath: shotFolder.path) else { return [] }
    return try FileManager.default.contentsOfDirectory(at: shotFolder, includingPropertiesForKeys: nil, options: .skipsHiddenFiles).filter { pictures.union(videos).contains($0.pathExtension.lowercased()) }
}
func about(_ url: URL) -> (made: Double, size: Int) {
    let info = try? FileManager.default.attributesOfItem(atPath: url.path)
    return (((info?[.creationDate] ?? info?[.modificationDate]) as? Date)?.timeIntervalSince1970 ?? 0, info?[.size] as? Int ?? 0)
}
once([
    "list": { _ in try all().map { url in
        let a = about(url)
        return ["path": url.path, "at": Int(a.made * 1000), "size": a.size, "video": videos.contains(url.pathExtension.lowercased()), "ours": isOurs(url)] as [String: Any]
    } },
    // 一张的小图和图上的字。视频取第一帧，不认字
    "read": { args in
        try args.map { path -> [String: Any] in
            let url = URL(fileURLWithPath: path)
            if videos.contains(url.pathExtension.lowercased()) {
                let maker = AVAssetImageGenerator(asset: AVURLAsset(url: url))
                (maker.appliesPreferredTrackTransform, maker.maximumSize) = (true, CGSize(width: 360, height: 360))
                let first = try? maker.copyCGImage(at: .zero, actualTime: nil)
                return ["path": path, "text": "", "image": first.flatMap(png).map { "data:image/png;base64," + $0.base64EncodedString() } ?? ""]
            }
            guard let picture = try? Picture(url), let small = try? picture.image(longest: 360) else { return ["path": path, "text": "", "image": ""] }
            let words = try see(picture.image(longest: 3000), codes: false).lines.map(\.text).joined(separator: "\n")
            return ["path": path, "text": words, "image": "data:image/png;base64," + (png(small) ?? Data()).base64EncodedString()]
        }
    },
    "copy": { args in
        let url = URL(fileURLWithPath: args[0])
        if videos.contains(url.pathExtension.lowercased()) {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.writeObjects([url as NSURL])
        } else { try copyShot(Picture(url).image(), scale: scaleOf(url)) }
        return true
    },
    // 进废纸篓，说出放到了哪，撤销时放回来
    "trash": { args in
        try args.map { path -> [String] in
            var place: NSURL?
            try FileManager.default.trashItem(at: URL(fileURLWithPath: path), resultingItemURL: &place)
            return [path, place?.path ?? ""]
        }
    },
    "back": { args in
        for n in stride(from: 0, to: args.count - 1, by: 2) { try FileManager.default.moveItem(atPath: args[n + 1], toPath: args[n]) }
        return true
    },
    // 只清我们自己存的，用户放进来的不动
    "old": { args in
        let (days, stars) = (Double(args[0]) ?? 30, Set(args.dropFirst()))
        let before = Date().timeIntervalSince1970 - days * 86400
        return try all().filter { isOurs($0) && !stars.contains($0.path) && about($0).made < before }.reduce(into: 0) { count, url in
            try FileManager.default.trashItem(at: url, resultingItemURL: nil)
            count += 1
        }
    },
    "reveal": { args in
        try FileManager.default.createDirectory(at: shotFolder, withIntermediateDirectories: true)
        NSWorkspace.shared.activateFileViewerSelecting([args.first.map { URL(fileURLWithPath: $0) } ?? shotFolder])
        return true
    },
    "open": { args in NSWorkspace.shared.open(URL(fileURLWithPath: args[0])) },
])
