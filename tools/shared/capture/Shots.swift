// 截图存在哪。所有截图工具都存进同一个文件夹，带上记号，截图墙只管带记号的。
import AppKit
import ImageIO
import UniformTypeIdentifiers

private let mark = "dev.atlas.shot"
var usualFolder = FileManager.default.urls(for: .picturesDirectory, in: .userDomainMask)[0].appendingPathComponent("Atlas")
/// 用户在截图工具里换的文件夹。工具之间看不到彼此的设置，所以记在这里，录屏、打码、截图墙都跟着用。
private let shared = UserDefaults(suiteName: "dev.atlas.shots")
func shareFolder(_ path: String) {
    guard path != shared?.string(forKey: "folder") ?? "" else { return }
    if path.isEmpty { shared?.removeObject(forKey: "folder") } else { shared?.set(path, forKey: "folder") }
}
/// 存哪、什么格式、名字开头写什么。格式和名字只有截图工具照用户的设置换。
var shotFolder = shared?.string(forKey: "folder").map { URL(fileURLWithPath: $0) } ?? usualFolder
/// 库里的文件。用户另选的文件夹里可能有很多别的图，只算我们存的；平常那个里他自己放进去的也算。
func library(_ kinds: Set<String>) throws -> [URL] {
    try (shotFolder == usualFolder ? [usualFolder] : [shotFolder, usualFolder]).flatMap { folder -> [URL] in
        guard FileManager.default.fileExists(atPath: folder.path) else { return [] }
        return try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil, options: .skipsHiddenFiles).filter { kinds.contains($0.pathExtension.lowercased()) && (folder == usualFolder || isOurs($0)) }
    }
}
/// 现在能写的那个。选的文件夹写不进去（例如移动硬盘拔了），就用平常的。
func readyFolder() throws -> URL {
    if (try? FileManager.default.createDirectory(at: shotFolder, withIntermediateDirectories: true)) != nil, FileManager.default.isWritableFile(atPath: shotFolder.path) { return shotFolder }
    try FileManager.default.createDirectory(at: usualFolder, withIntermediateDirectories: true)
    return usualFolder
}
var shotType = "png"
var shotName = ""
/// 截的是哪个应用，写在名字最后。空的就不写。
var shotApp = ""
/// 复制时只给图片，不带文件地址。
var copyPlain = false

func isOurs(_ url: URL) -> Bool { getxattr(url.path, mark, nil, 0, 0, 0) >= 0 }
func markOurs(_ url: URL) { _ = Data("1".utf8).withUnsafeBytes { setxattr(url.path, mark, $0.baseAddress, 1, 0, 0) } }

/// 写成 PNG，记下倍率，别的应用打开时大小才对。
func writePNG(_ image: CGImage, _ url: URL, scale: CGFloat) throws {
    guard let out = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else { throw Problem("无法写入此位置：\(url.path)", "Can’t write to \(url.path)") }
    CGImageDestinationAddImage(out, image, [kCGImagePropertyDPIWidth: 72 * scale, kCGImagePropertyDPIHeight: 72 * scale] as CFDictionary)
    guard CGImageDestinationFinalize(out) else { throw Problem("无法保存图片，请检查磁盘空间是否充足", "Couldn’t save the image. Check that the disk isn’t full") }
}
/// 斜杠和冒号会被当成文件夹，点开头的看不见。
private func tidy(_ name: String) -> String { name.components(separatedBy: CharacterSet(charactersIn: "/:\n")).joined(separator: "-").trimmingCharacters(in: CharacterSet(charactersIn: ". ")) }
private func title(_ name: String?) -> String {
    let time = DateFormatter()
    time.locale = Locale(identifier: "en_US_POSIX")
    time.dateFormat = "yyyy-MM-dd HH.mm.ss"
    let own = tidy(shotName)
    return "\(name ?? (own.isEmpty ? say("截图", "Screenshot") : String(own.prefix(60)))) \(time.string(from: Date()))\(shotApp.isEmpty ? "" : " " + String(tidy(shotApp).prefix(40)))"
}
/// 另存为时先填好的名字。
func suggested() -> String { "\(title(nil)).\(shotType)" }
/// 用户自己挑的地方，格式看他写的后缀。
func saveShot(_ image: CGImage, scale: CGFloat, to url: URL) throws {
    try write(image, to: url, as: formats[url.pathExtension.lowercased()] ?? .png, quality: 0.92, info: [kCGImagePropertyDPIWidth: 72 * scale, kCGImagePropertyDPIHeight: 72 * scale])
}
/// 存进库，名字按时间，重名自动加编号。用户选的文件夹写不进去（例如移动硬盘拔了），就存到平常的地方，图不能丢。
@discardableResult
func keepShot(_ image: CGImage, scale: CGFloat, name: String? = nil) throws -> URL {
    let put = { (folder: URL) throws -> URL in
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = fresh(folder.appendingPathComponent("\(title(name)).\(shotType)"))
        try write(image, to: url, as: formats[shotType] ?? .png, quality: 0.92, info: [kCGImagePropertyDPIWidth: 72 * scale, kCGImagePropertyDPIHeight: 72 * scale])
        markOurs(url)
        return url
    }
    do { return try put(shotFolder) } catch {
        guard shotFolder != usualFolder else { throw error }
        return try put(usualFolder)
    }
}
private let passing = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-shots")
/// 临时图用完了。不在临时文件夹里的不动。
func dropPass(_ url: URL) {
    let folder = url.deletingLastPathComponent()
    if folder.deletingLastPathComponent().standardizedFileURL.path == passing.standardizedFileURL.path { try? FileManager.default.removeItem(at: folder) }
}
/// 不进库的，只为了交给别的工具。各放一个文件夹，拖出去、粘贴出去时名字才像样。
func passShot(_ image: CGImage, scale: CGFloat) throws -> URL {
    let all = passing
    // 昨天以前的没人要了
    for old in (try? FileManager.default.contentsOfDirectory(at: all, includingPropertiesForKeys: [.creationDateKey])) ?? [] {
        if let made = try? old.resourceValues(forKeys: [.creationDateKey]).creationDate, made < Date().addingTimeInterval(-86400) { try? FileManager.default.removeItem(at: old) }
    }
    let folder = all.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let url = folder.appendingPathComponent("\(title(nil)).png")
    try writePNG(image, url, scale: scale)
    return url
}
/// 图片一点对几个像素，从文件里的 DPI 读。
func scaleOf(_ url: URL) -> CGFloat {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any], let dpi = info[kCGImagePropertyDPIWidth] as? Double, dpi >= 143 else { return 1 }
    return CGFloat((dpi / 72).rounded())
}
/// 复制：同一件东西给两种，贴进聊天、文稿是图，贴进访达是文件。PNG 带着倍率。
func copyShot(_ image: CGImage, scale: CGFloat, file: URL? = nil, to board: NSPasteboard = .general) throws {
    let file = try file ?? passShot(image, scale: scale)
    let item = NSPasteboardItem()
    item.setData(try Data(contentsOf: file.pathExtension == "png" ? file : passShot(image, scale: scale)), forType: .png)
    if !copyPlain { item.setString(file.absoluteString, forType: .fileURL) }
    board.clearContents()
    guard board.writeObjects([item]) else { throw Problem("无法写入剪贴板", "Couldn’t write to the clipboard") }
}
