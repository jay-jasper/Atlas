// 做图片、PDF、视频、去噪：编几个文件，每样做一遍，看像素、页数、时长、大小。不出声。
import AppKit
import AVFoundation
import ImageIO
import PDFKit

private func ask(_ work: (Job) throws -> Any?, _ data: [String: Any], in folder: URL) throws -> [String: Any]? {
    try work(Job(1, ["language": "zh", "data": data.merging(["roots": [folder.path], "held": folder.path + "/held"]) { $1 }])) as? [String: Any]
}
private func code(_ work: () throws -> Any?) -> String { do { _ = try work(); return "" } catch { return codeOf(error) } }
private func file(_ made: [String: Any]?) -> URL { URL(fileURLWithPath: made?["path"] as? String ?? "/nope") }
/// 一个空文件夹，路径是真实的位置。
private func room(_ folder: String, _ name: String) throws -> URL {
    let url = URL(fileURLWithPath: folder + "/" + name)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    guard let real = realpath(url.path, nil) else { throw Trouble("gone:") }
    defer { free(real) }
    return URL(fileURLWithPath: String(cString: real))
}
private func names(_ folder: URL) -> [String] { ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []).sorted() }

/// 花花绿绿的一张，压得动。
private func scene(_ w: Int, _ h: Int, _ seed: Int = 0) -> CGImage {
    let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    for n in seed..<seed + 2400 {
        context.setFillColor(CGColor(srgbRed: Double(n * 37 % 255) / 255, green: Double(n * 91 % 255) / 255, blue: Double(n * 53 % 255) / 255, alpha: 1))
        context.fill(CGRect(x: n * 131 % w, y: n * 71 % h, width: 60, height: 40))
    }
    return context.makeImage()!
}

/// 全是噪点，不压就很大。
private func noise(_ w: Int, _ h: Int) -> CGImage {
    let data = Data((0..<w * h * 4).map { UInt8(truncatingIfNeeded: ($0 &* 2654435761) >> 13) })
    return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: CGDataProvider(data: data as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
}

func checkMaking(_ folder: String) throws {
    let place = try room(folder, "images")
    let photo = place.appendingPathComponent("a.jpg")
    // 方向 6：存着是横的，看着是竖的
    try write(scene(1200, 800), to: photo, as: .jpeg, quality: 1, info: [kCGImagePropertyOrientation: 6, kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 30.5, kCGImagePropertyGPSLatitudeRef: "N"]])
    let before = try Data(contentsOf: photo)
    let make = { (data: [String: Any]) in try ask(Making.make, ["path": photo.path, "beside": photo.path].merging(data) { $1 }, in: place) }
    let size = { (made: [String: Any]?) -> [Int] in [made?["width"] as? Int ?? 0, made?["height"] as? Int ?? 0] }

    var made = try make(["as": "heic", "steps": [["do": "resize", "longest": 600.0], ["do": "strip"]]])
    expect("转换：长边 600，方向转正", try size(made) == [400, 600] && (Picture(file(made)).info[kCGImagePropertyOrientation] as? Int ?? 1) == 1)
    expect("转换：位置去掉了", try Picture(file(made)).info[kCGImagePropertyGPSDictionary] == nil)
    made = try make(["as": "png"])
    expect("转换：PNG，尺寸不变", try Picture(file(made)).type == "public.png" && size(made) == [800, 1200])

    made = try make(["smaller": true, "quality": 0.72, "under": 60_000.0, "add": " 小"])
    let small = file(made)
    expect("压小：60 KB 以内，另起名字", bytes(small) <= 60_000 && small.lastPathComponent == "a 小.jpg")
    expect("压小：拍摄信息留着", try Picture(small).info[kCGImagePropertyGPSDictionary] != nil)
    expect("压小：压过的不再动", try ask(Making.make, ["path": small.path, "beside": small.path, "smaller": true, "quality": 0.85], in: place) == nil)
    expect("压不到", code { try make(["smaller": true, "under": 10.0]) } == "failed:notSmallEnough")

    let mark: [String: Any] = ["do": "mark", "text": "样子", "color": "#FF0000", "size": 0.6, "alpha": 1.0, "place": "center"]
    made = try make(["steps": [mark, ["do": "strip"]], "quality": 0.93, "add": " 水印"])
    let (a, b) = (NSBitmapImageRep(cgImage: try Picture(photo).image()), NSBitmapImageRep(cgImage: try Picture(file(made)).image()))
    // JPG 边上有噪点，看一片的平均
    let mean = { (xs: Range<Int>, ys: Range<Int>) in stride(from: xs.lowerBound, to: xs.upperBound, by: 4).flatMap { x in stride(from: ys.lowerBound, to: ys.upperBound, by: 4).map { abs(a.colorAt(x: x, y: $0)!.redComponent - b.colorAt(x: x, y: $0)!.redComponent) } }.reduce(0, +) / Double(xs.count * ys.count / 16) }
    expect("水印：只画在正中", mean(200..<600, 500..<700) > 0.1 && mean(0..<800, 0..<200) < 0.03)
    expect("水印：没写字不做", code { try make(["steps": [["do": "mark", "text": " "]]]) } == "failed:markText")
    // 图在哪只听 Atlas 看过的那一栏
    expect("水印：步骤里的路径不算", code { try make(["steps": [["do": "mark", "image": photo.path]]]) }.hasPrefix("failed:"))

    let view = try ask(Making.view, ["path": photo.path, "part": ["x": 0.5, "y": 0.5, "width": 0.25, "height": 0.25]], in: place)
    expect("预览切得出来", size(view) == [200, 300] && file(view).deletingLastPathComponent().lastPathComponent == "held")
    let tried = try ask(Making.make, ["path": photo.path, "as": "jpg"], in: place)
    expect("只试试的放在 held", file(tried).deletingLastPathComponent().lastPathComponent == "held")
    expect("原图没动", try Data(contentsOf: photo) == before)
    expect("别的文件夹不给", code { try Making.make(Job(1, ["data": ["path": photo.path, "beside": photo.path, "roots": [folder + "/other"]]])) } == "denied:\(photo.path)")
    // 一起做也不会互相盖掉
    let lock = NSLock()
    var all = Set<String>()
    DispatchQueue.concurrentPerform(iterations: 6) { _ in if let one = try? make(["as": "tiff"]) { _ = lock.withLock { all.insert(file(one).path) } } }
    expect("名字撞了各加编号", all.count == 6)
    Draft.clean()
    expect("不留半成品", !names(place).contains { $0.hasPrefix(".") })
}

func checkSheets(_ folder: String) throws {
    let place = try room(folder, "pdf")
    let page = { (n: Int) in place.appendingPathComponent("\(n).jpg") }
    for n in 1...3 { try write(scene(600, 800, n * 100), to: page(n), as: .jpeg, quality: 0.9) }
    let count = { (made: [String: Any]?) in PDFDocument(url: file(made))?.pageCount }
    let book = try ask(Sheets.fromImages, ["paths": (1...3).map { page($0).path }, "beside": page(1).path], in: place)
    expect("图片合成 PDF：三张三页", count(book) == 3 && PDFDocument(url: file(book))?.page(at: 0)?.bounds(for: .mediaBox).size == CGSize(width: 595, height: 793))
    let sizes = [Sheets.paper(width: 4032, height: 3024, dpi: 72), Sheets.paper(width: 2480, height: 3508, dpi: 300), Sheets.paper(width: 1050, height: 600, dpi: 300), Sheets.paper(width: 300, height: 200, dpi: nil), Sheets.paper(width: 1000, height: 9000, dpi: nil)]
    expect("页面多大：照片不超过 A4，扫描的照原样，小图不放大", sizes == [CGSize(width: 793, height: 595), CGSize(width: 595, height: 842), CGSize(width: 252, height: 144), CGSize(width: 300, height: 200), CGSize(width: 94, height: 842)])
    var inside = 0
    let kept = CGPDFDocument(file(book) as CFURL)
    if let page = kept?.page(at: 1)?.dictionary {
        var (own, all) = (CGPDFDictionaryRef?.none, CGPDFDictionaryRef?.none)
        if CGPDFDictionaryGetDictionary(page, "Resources", &own), let own, CGPDFDictionaryGetDictionary(own, "XObject", &all), let all {
            CGPDFDictionaryApplyBlock(all, { _, one, _ in
                var (stream, width) = (CGPDFStreamRef?.none, CGPDFInteger(0))
                if CGPDFObjectGetValue(one, .stream, &stream), let stream, let about = CGPDFStreamGetDictionary(stream), CGPDFDictionaryGetInteger(about, "Width", &width) { inside = Int(width) }
                return true
            }, nil)
        }
    }
    expect("像素一个没少", withExtendedLifetime(kept) { inside } == 600)
    let one = file(book).path
    let on = { (work: (Job) throws -> Any?, data: [String: Any]) in try ask(work, ["path": one, "beside": one].merging(data) { $1 }, in: place) }

    let merged = try ask(Sheets.merge, ["paths": [one, one], "beside": one, "add": " 合并"], in: place)
    expect("合并", count(merged) == 6 && merged?["starts"] as? [Int] == [1, 4])
    expect("拆开", names(file(try on(Sheets.split, [:]))) == ["1.pdf", "2.pdf", "3.pdf"])
    expect("挑页", count(try on(Sheets.pick, ["pages": "3, 1-2, 2-"])) == 5 && code { try on(Sheets.pick, ["pages": "2-9"]) } == "failed:pageNumbers 3")
    expect("转方向", PDFDocument(url: file(try on(Sheets.rotate, ["turn": 270, "pages": "2"]))).map { made in (0..<3).map { made.page(at: $0)!.rotation } } == [0, 270, 0])
    let shots = file(try on(Sheets.toImages, [:]))
    expect("变成图片：200 dpi", try names(shots) == ["1.png", "2.png", "3.png"] && Picture(shots.appendingPathComponent("1.png")).width == 1652)
    // 没压过的图：两页里一页是字，压完字还在
    let heavy = place.appendingPathComponent("heavy.pdf")
    var box = CGRect(x: 0, y: 0, width: 300, height: 400)
    let paper = CGContext(heavy as CFURL, mediaBox: &box, nil)!
    paper.beginPDFPage(nil); paper.draw(noise(1200, 1600), in: box); paper.endPDFPage()
    paper.beginPDFPage(nil)
    CTLineDraw(CTLineCreateWithAttributedString(NSAttributedString(string: "Atlas words", attributes: [.font: NSFont.systemFont(ofSize: 20)])), paper)
    paper.endPDFPage(); paper.closePDF()
    let press = { (path: String, password: String) in try ask(Sheets.shrink, ["path": path, "beside": path, "password": password, "add": " 小"], in: place) }
    let pressed = try press(heavy.path, "")
    expect("压小：图小了，字还是字", bytes(file(pressed)) < bytes(heavy) * 7 / 10 && PDFDocument(url: file(pressed))?.page(at: 1)?.string?.contains("Atlas words") == true)
    expect("压小：压过的不再动", try press(file(pressed).path, "") == nil)
    let safe = try ask(Sheets.lock, ["path": heavy.path, "beside": heavy.path, "new": "a1", "add": " 加密"], in: place)
    expect("压小：有密码的还有密码", PDFDocument(url: file(try press(file(safe).path, "a1")))?.isLocked == true)
    // 有别的字时系统不加密也不说，要拦住
    expect("密码不是英文的不收", code { try on(Sheets.lock, ["new": "密码"]) } == "failed:plainPassword")
    let locked = file(try on(Sheets.lock, ["new": "a b1", "add": " 加密"])).path
    let open = { (password: String) in try ask(Sheets.unlock, ["path": locked, "beside": locked, "password": password], in: place) }
    expect("加密", PDFDocument(url: URL(fileURLWithPath: locked))?.isLocked == true && code { try open("") } == "failed:locked" && code { try open("SECRET") } == "failed:password")
    let opened = try open("a b1")
    expect("去掉密码", PDFDocument(url: file(opened))?.isLocked == false && count(opened) == 3)
    Draft.clean()
    expect("PDF 不留半成品", !names(place).contains { $0.hasPrefix(".") })
}

/// 两秒 320×180 的视频，和两秒带底噪的声音。
private func film(_ url: URL) throws {
    let writer = try AVAssetWriter(url: url, fileType: .mov)
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 320, AVVideoHeightKey: 180, AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 6_000_000]])
    let into = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB, kCVPixelBufferWidthKey as String: 320, kCVPixelBufferHeightKey as String: 180])
    writer.add(input)
    guard writer.startWriting() else { throw writer.error ?? Trouble("failed:write") }
    writer.startSession(atSourceTime: .zero)
    for n in 0..<60 {
        while !input.isReadyForMoreMediaData { usleep(1000) }
        var buffer: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, into.pixelBufferPool!, &buffer)
        CVPixelBufferLockBaseAddress(buffer!, [])
        CGContext(data: CVPixelBufferGetBaseAddress(buffer!), width: 320, height: 180, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer!), space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)?.draw(scene(320, 180, n * 7), in: CGRect(x: 0, y: 0, width: 320, height: 180))
        CVPixelBufferUnlockBaseAddress(buffer!, [])
        into.append(buffer!, withPresentationTime: CMTime(value: Int64(n), timescale: 30))
    }
    input.markAsFinished()
    try wait { await writer.finishWriting() }
}
private func sound(_ url: URL) throws {
    let out = try AVAudioFile(forWriting: url, settings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16])
    let buffer = AVAudioPCMBuffer(pcmFormat: out.processingFormat, frameCapacity: 88200)!
    buffer.frameLength = 88200
    for n in 0..<88200 { buffer.floatChannelData![0][n] = Float(sin(Double(n) * 0.06) * 0.2) + Float((n &* 7919) % 1000) / 1000 * 0.05 }
    try out.write(from: buffer)
}
func checkFilms(_ folder: String) throws {
    let place = try room(folder, "films")
    let (movie, voice) = (place.appendingPathComponent("a.mov"), place.appendingPathComponent("b.wav"))
    try film(movie)
    try sound(voice)
    let info = { (url: URL) in try ask(Films.info, ["path": url.path], in: place) }
    let about = try info(movie)
    expect("视频多长多大", abs((about?["seconds"] as? Double ?? 0) - 2) < 0.05 && about?["width"] as? Double == 320 && about?["sound"] as? Bool == false)
    let convert = { (data: [String: Any]) in try ask(Films.convert, ["path": movie.path, "beside": movie.path].merging(data) { $1 }, in: place) }
    let small = try convert(["as": "mp4", "level": 0.03, "height": 90])
    let now = try info(file(small))
    expect("压小：短边 90，时长不变，更小", now?["height"] as? Double == 90 && abs((now?["seconds"] as? Double ?? 0) - 2) < 0.1 && bytes(file(small)) < bytes(movie))
    expect("压不到", code { try convert(["as": "mp4", "under": 1000.0]) } == "failed:tooLong 2")
    let gif = file(try convert(["as": "gif", "from": 0.5, "to": 1.5, "fps": 10.0, "width": 160, "crop": ["x": 0.0, "y": 0.0, "width": 0.5, "height": 1.0]]))
    expect("动图：一秒十帧，裁过，不放大", try Picture(gif).count == 10 && Picture(gif).width == 160)
    let limited = file(try convert(["as": "gif", "fps": 10.0, "width": 320, "under": Double(bytes(gif)), "add": " 小"]))
    expect("动图：限了大小", bytes(limited) <= bytes(gif))
    expect("没有声音", code { try convert(["as": "m4a"]) } == "failed:noSound")

    let clean = try ask(Cleaning.clean, ["path": voice.path, "beside": voice.path, "amount": 100, "add": "（去噪）"], in: place)
    expect("去噪：还是 WAV，长短不变", try file(clean).lastPathComponent == "b（去噪）.wav" && abs((info(file(clean))?["seconds"] as? Double ?? 0) - 2) < 0.01)
    Draft.clean()
    expect("视频不留半成品", !names(place).contains { $0.hasPrefix(".") })
}
