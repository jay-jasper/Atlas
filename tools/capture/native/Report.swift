// 照用户的设置存，做完了告诉工具。截图和滚动截图都用。
import AppKit

/// 没存进用户选的文件夹。比路径，不比网址：文件夹的网址末尾有没有斜杠要看它在不在。
func isAstray(_ url: URL) -> Bool { url.deletingLastPathComponent().standardizedFileURL.path != shotFolder.standardizedFileURL.path }
/// 照用户的设置存。
func follow(_ options: [String: Any]) {
    if let folder = options["folder"] as? String {
        shareFolder(folder)
        shotFolder = folder.isEmpty ? usualFolder : URL(fileURLWithPath: folder)
    }
    if let type = options["type"] as? String, formats[type] != nil { shotType = type }
    if let name = options["name"] as? String { shotName = name }
    if let plain = options["plain"] as? Bool { copyPlain = plain }
}
/// 告诉工具做完了：去向，文件，在屏幕上原来的位置。
func report(_ to: String, _ made: (url: URL, kept: Bool)?, _ frame: CGRect, more: [String: Any] = [:]) -> Never {
    // 选的文件夹写不进去，存到了平常的地方，要说一声
    let astray = made.map { $0.kept && isAstray($0.url) } ?? false
    tell(["to": to, "file": made?.url.path ?? "", "kept": made?.kept ?? false, "astray": astray, "frame": [frame.minX, frame.minY, frame.width, frame.height].map(Double.init)].merging(more) { $1 })
    exit(0)
}
