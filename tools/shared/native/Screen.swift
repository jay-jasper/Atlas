// 截屏、认字、认码。都在本机做。
import AppKit
import CoreImage.CIFilterBuiltins
import Vision

/// 让用户在屏幕上框一块，返回 PNG。按 Esc 是 `nil`。
func capture() throws -> Data? {
    guard CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() else {
        throw Problem("Atlas 没有录屏权限。请在“系统设置 › 隐私与安全性 › 录屏与系统录音”中打开，再重新打开 Atlas", "macOS isn’t letting Atlas record the screen. Turn it on in System Settings › Privacy & Security › Screen & System Audio Recording, then reopen Atlas")
    }
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-\(UUID().uuidString).png")
    defer { try? FileManager.default.removeItem(at: file) }
    try run("/usr/sbin/screencapture", ["-i", "-x", file.path])
    return try? Data(contentsOf: file)
}

struct Seen {
    var lines: [(text: String, box: CGRect)] = []
    var codes: [String] = []
}
/// `box` 用占图片的比例写，原点在左上角。
func see(_ image: CGImage, text: Bool = true, codes: Bool = true) throws -> Seen {
    let (words, bars) = (VNRecognizeTextRequest(), VNDetectBarcodesRequest())
    words.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US", "ja-JP", "ko-KR"]
    words.automaticallyDetectsLanguage = true
    words.usesLanguageCorrection = true
    try VNImageRequestHandler(cgImage: image).perform((text ? [words] : []) + (codes ? [bars] : []))
    var seen = Seen()
    for line in words.results ?? [] {
        guard let best = line.topCandidates(1).first else { continue }
        let box = line.boundingBox
        seen.lines.append((best.string, CGRect(x: box.minX, y: 1 - box.maxY, width: box.width, height: box.height)))
    }
    for code in bars.results ?? [] {
        guard let payload = code.payloadStringValue, !seen.codes.contains(payload) else { continue }
        seen.codes.append(payload)
    }
    return seen
}
func bitmap(_ data: Data) throws -> CGImage {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil), let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        throw Problem("无法打开此图片", "This image can’t be opened")
    }
    return image
}
func png(_ image: CGImage) -> Data? { NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) }
func copy(_ image: CGImage) throws {
    guard let data = png(image) else { throw Problem("无法保存为 PNG", "Couldn’t save as PNG") }
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setData(data, forType: .png)
}

/// 二维码。一格画成整数个像素，边上留四格空白，扫得最稳。
func qr(_ text: String, side: Int) throws -> CGImage {
    let filter = CIFilter.qrCodeGenerator()
    filter.message = Data(text.utf8)
    filter.correctionLevel = "M"
    guard let small = filter.outputImage else { throw Problem("内容过长，无法生成二维码", "Too long for a QR code") }
    let cells = Int(small.extent.width) + 8
    let scale = max(1, side / cells)
    let size = cells * scale
    guard let dots = CIContext().createCGImage(small, from: small.extent),
          let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw Problem("无法生成图片", "Couldn’t create the image") }
    context.setFillColor(.white)
    context.fill(CGRect(x: 0, y: 0, width: size, height: size))
    context.interpolationQuality = .none
    context.draw(dots, in: CGRect(x: 4 * scale, y: 4 * scale, width: (cells - 8) * scale, height: (cells - 8) * scale))
    guard let image = context.makeImage() else { throw Problem("无法生成图片", "Couldn’t create the image") }
    return image
}
