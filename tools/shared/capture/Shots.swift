// 截图存在哪。所有截图工具都存进"图片/Atlas"，带上记号，截图库只管带记号的。
import AppKit
import ImageIO
import UniformTypeIdentifiers

private let mark = "dev.atlas.shot"
let shotFolder = FileManager.default.urls(for: .picturesDirectory, in: .userDomainMask)[0].appendingPathComponent("Atlas")

func isOurs(_ url: URL) -> Bool { getxattr(url.path, mark, nil, 0, 0, 0) >= 0 }
func markOurs(_ url: URL) { _ = Data("1".utf8).withUnsafeBytes { setxattr(url.path, mark, $0.baseAddress, 1, 0, 0) } }

/// 写成 PNG，记下倍率，别的应用打开时大小才对。
func writePNG(_ image: CGImage, _ url: URL, scale: CGFloat) throws {
    guard let out = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else { throw Problem("写不了这个位置：\(url.path)", "Can’t write to \(url.path)") }
    CGImageDestinationAddImage(out, image, [kCGImagePropertyDPIWidth: 72 * scale, kCGImagePropertyDPIHeight: 72 * scale] as CFDictionary)
    guard CGImageDestinationFinalize(out) else { throw Problem("图片没有写成，看看磁盘是不是满了", "Couldn’t write the image. Check that the disk isn’t full") }
}
/// 存进库，名字按时间，重名自动加编号。
@discardableResult
func keepShot(_ image: CGImage, scale: CGFloat, name: String? = nil) throws -> URL {
    try FileManager.default.createDirectory(at: shotFolder, withIntermediateDirectories: true)
    let time = DateFormatter()
    time.locale = Locale(identifier: "en_US_POSIX")
    time.dateFormat = "yyyy-MM-dd HH.mm.ss"
    let url = fresh(shotFolder.appendingPathComponent("\(name ?? say("截图", "Screenshot")) \(time.string(from: Date())).png"))
    try writePNG(image, url, scale: scale)
    markOurs(url)
    return url
}
/// 不进库的，只为了交给别的工具。
func passShot(_ image: CGImage, scale: CGFloat) throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-shots")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    // 昨天以前的没人要了
    for old in (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.creationDateKey])) ?? [] {
        if let made = try? old.resourceValues(forKeys: [.creationDateKey]).creationDate, made < Date().addingTimeInterval(-86400) { try? FileManager.default.removeItem(at: old) }
    }
    let url = folder.appendingPathComponent("\(UUID().uuidString).png")
    try writePNG(image, url, scale: scale)
    return url
}
/// 图片一点对几个像素，从文件里的 DPI 读。
func scaleOf(_ url: URL) -> CGFloat {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any], let dpi = info[kCGImagePropertyDPIWidth] as? Double, dpi >= 143 else { return 1 }
    return CGFloat((dpi / 72).rounded())
}
/// 复制：PNG 带着倍率。
func copyShot(_ image: CGImage, scale: CGFloat) throws {
    let file = try passShot(image, scale: scale)
    let data = try Data(contentsOf: file)
    NSPasteboard.general.clearContents()
    guard NSPasteboard.general.setData(data, forType: .png) else { throw Problem("没能写进剪贴板", "Couldn’t write to the clipboard") }
}
