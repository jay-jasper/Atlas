// 交给工具的大东西放在 Atlas 说的文件夹里，工具只拿到路径。写法和 `app/work/src/held.rs` 一样。
import AppKit
import ImageIO
import UniformTypeIdentifiers

func heldFile(_ job: Job, _ end: String) throws -> URL {
    let folder = URL(fileURLWithPath: try job.text("held"))
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder.appendingPathComponent("\(UUID().uuidString.lowercased()).\(end)")
}
func about(_ file: URL, _ width: Int, _ height: Int) -> [String: Any] {
    ["path": file.path, "kind": "image", "size": (try? file.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0, "width": width, "height": height]
}
/// 存成 PNG。`dpi` 记着它在屏幕上该显示多大。
func hold(_ image: CGImage, _ job: Job, dpi: Double = 72) throws -> [String: Any] {
    let file = try heldFile(job, "png")
    guard let out = CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil) else { throw Trouble("failed:write") }
    CGImageDestinationAddImage(out, image, [kCGImagePropertyDPIWidth: dpi, kCGImagePropertyDPIHeight: dpi] as CFDictionary)
    guard CGImageDestinationFinalize(out) else { throw Trouble("failed:write") }
    return about(file, image.width, image.height)
}

/// 工具给的图片，已经转正。
struct Given {
    let image: CGImage
    let dpi: Double
    /// `longest` 是长边最多多少像素：认颜色、画小图用不着整张。
    init(_ job: Job, longest: Int? = nil) throws {
        let path = try job.text("path")
        guard FileManager.default.fileExists(atPath: path) else { throw Trouble("gone:\(path)") }
        guard let picture = try? Picture(URL(fileURLWithPath: path)), picture.width > 0, let image = try? picture.image(longest: longest) else { throw Trouble("failed:notImage") }
        (self.image, dpi) = (image, picture.info[kCGImagePropertyDPIWidth] as? Double ?? 72)
    }
}
