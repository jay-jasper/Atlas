// 转换：换格式、改尺寸、去掉位置和拍摄信息、合成 PDF。
import AppKit
import ImageIO
import PDFKit
import UniformTypeIdentifiers

/// 要去掉的：位置、相机、软件、谁拍的。颜色配置和分辨率留着。
private let personal: [CFString] = [kCGImagePropertyGPSDictionary, kCGImagePropertyExifDictionary, kCGImagePropertyExifAuxDictionary, kCGImagePropertyTIFFDictionary, kCGImagePropertyIPTCDictionary, kCGImagePropertyMakerAppleDictionary, "{MakerCanon}" as CFString, "{MakerNikon}" as CFString]

/// 长边最多多少像素，`nil` 是不改。
private func longest(_ picture: Picture, _ input: [String: Any]) -> Int? {
    let amount = input["amount"] as? Double ?? 0
    return switch input["resize"] as? String ?? "none" {
    case "longest": Int(amount)
    case "percent": max(1, Int(Double(max(picture.width, picture.height)) * amount / 100))
    default: nil
    }
}
/// 换格式、改尺寸、去掉拍摄信息。
func convert(_ url: URL, _ input: [String: Any], beside: URL, _: (Double) -> Void) throws -> Done {
    // PDF 里的一页就是一张 JPG，预览时照它算
    let to = input["to"] as? String == "pdf" ? "jpg" : input["to"] as? String ?? "jpg"
    guard let type = formats[to] else { throw Problem("写不了这种格式", "Can’t write this format") }
    let picture = try Picture(url)
    let image = try picture.image(longest: longest(picture, input))
    var info = picture.info
    for key in input["strip"] as? Bool ?? true ? personal : [] { info[key] = nil }
    // 图已经转正了，方向也要跟着改，不然又被转一次
    info[kCGImagePropertyOrientation] = 1
    if var tiff = info[kCGImagePropertyTIFFDictionary] as? [CFString: Any] {
        tiff[kCGImagePropertyTIFFOrientation] = 1
        info[kCGImagePropertyTIFFDictionary] = tiff
    }
    let file = temporary(beside: beside, to)
    try write(image, to: file, as: type, quality: input["quality"] as? Double ?? 0.85, info: info)
    return Done(file: file, name: url.deletingPathExtension().lastPathComponent, ext: to, note: "\(image.width) × \(image.height)  \(sizeText(size(file)))")
}
/// 几张图合成一个 PDF，一张一页。
func book(_ files: [URL], _ input: [String: Any]) throws -> [(URL, Result<Made, Error>)] {
    let quality = input["quality"] as? Double ?? 0.85
    let document = PDFDocument()
    for (n, url) in files.enumerated() {
        try autoreleasepool {
            let picture = try Picture(url)
            let file = temporary(beside: url, "jpg")
            let image = try picture.image(longest: longest(picture, input))
            try write(image, to: file, as: .jpeg, quality: quality)
            // 按 144 点每英寸放，手机拍的照片一页不会大得离谱
            let page = NSImage(size: NSSize(width: image.width / 2, height: image.height / 2))
            if let small = NSImageRep(contentsOf: file) { page.addRepresentation(small) }
            guard let page = PDFPage(image: page, options: [.compressionQuality: quality]) else { throw Problem("\(url.lastPathComponent) 放不进 PDF", "Couldn’t add \(url.lastPathComponent)") }
            document.insert(page, at: document.pageCount)
        }
        progress(Double(n + 1) / Double(files.count), url.lastPathComponent)
    }
    let file = temporary(beside: files[0], "pdf")
    guard document.write(to: file) else { throw Problem("PDF 没有写成", "Couldn’t write the PDF") }
    let place = try keep(file, as: files[0].deletingPathExtension().appendingPathExtension("pdf"))
    return files.enumerated().map { n, url in (url, .success(Made(out: n == 0 ? place : nil, note: say("第 \(n + 1) 页", "Page \(n + 1)")))) }
}
