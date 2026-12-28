import AppKit
import CoreImage
import Vision

/// 主体留下，背景透明，裁到刚好。
func cut(_ image: CGImage) throws -> CGImage {
    let request = VNGenerateForegroundInstanceMaskRequest()
    let handler = VNImageRequestHandler(cgImage: image)
    try handler.perform([request])
    guard let found = request.results?.first, !found.allInstances.isEmpty else { throw Problem("图上没有找到主体", "No subject found in the image") }
    let buffer = try found.generateMaskedImage(ofInstances: found.allInstances, from: handler, croppedToInstancesExtent: true)
    let made = CIImage(cvPixelBuffer: buffer)
    guard let out = CIContext().createCGImage(made, from: made.extent, format: .RGBA8, colorSpace: image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!) else { throw Problem("抠不出来", "Couldn’t cut it out") }
    return out
}
filesTool([
    "area": { _ in
        guard let (image, scale) = try given(nil) else { return NSNull() }
        try copyShot(try cut(image), scale: scale)
        return true
    },
]) { files, input in
    each(files, { url, _, _ in
        let made = try cut(try Picture(url).image())
        let out = fresh(url.deletingLastPathComponent().appendingPathComponent(url.deletingPathExtension().lastPathComponent + say(" 抠图", " cutout") + ".png"))
        try writePNG(made, out, scale: scaleOf(url))
        if files.count == 1 { try copyShot(made, scale: scaleOf(url)) }
        return Made(out: out, note: files.count == 1 ? say("也复制了", "Also copied") : "")
    }, input)
}
