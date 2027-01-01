// 自检用：不碰屏幕和摄像头，用画出来的帧照真的录法写两轨，中间停一次。每一帧左边亮多宽，就是主机时钟的第几秒，合成以后量得出两轨差多少。
import AVFoundation
import AppKit

/// 亮的那截占多宽：20 秒占满。
let fullTime = 20.0
func frame(_ wide: Int, _ high: Int, _ t: Double, _ color: CGColor, _ base: CGColor, at host: Double? = nil) throws -> CMSampleBuffer {
    var made: CVPixelBuffer?
    CVPixelBufferCreate(nil, wide, high, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &made)
    guard let made else { throw Problem("内存不够", "Not enough memory") }
    CVPixelBufferLockBaseAddress(made, [])
    let c = CGContext(data: CVPixelBufferGetBaseAddress(made), width: wide, height: high, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(made), space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
    c.setFillColor(base)
    c.fill(CGRect(x: 0, y: 0, width: wide, height: high))
    c.setFillColor(color)
    c.fill(CGRect(x: 0, y: 0, width: Double(wide) * t / fullTime, height: Double(high)))
    CVPixelBufferUnlockBaseAddress(made, [])
    var (format, buffer): (CMVideoFormatDescription?, CMSampleBuffer?)
    CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: made, formatDescriptionOut: &format)
    var info = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: CMTime(seconds: host ?? 100 + t, preferredTimescale: 90000), decodeTimeStamp: .invalid)
    CMSampleBufferCreateReadyWithImageBuffer(allocator: nil, imageBuffer: made, formatDescription: format!, sampleTiming: &info, sampleBufferOut: &buffer)
    return buffer!
}
/// 一段正弦音。
func tone(_ hertz: Double, _ channels: Int, from: Double, count: Int, at host: Double? = nil) throws -> CMSampleBuffer {
    let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 48000, channels: AVAudioChannelCount(channels), interleaved: true)!
    var samples = [Int16](repeating: 0, count: count * channels)
    for n in samples.indices { samples[n] = Int16(sin((from + Double(n / channels) / 48000) * hertz * 2 * .pi) * 6000) }
    var (block, buffer): (CMBlockBuffer?, CMSampleBuffer?)
    CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: samples.count * 2, blockAllocator: nil, customBlockSource: nil, offsetToData: 0, dataLength: samples.count * 2, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block)
    CMBlockBufferReplaceDataBytes(with: samples, blockBuffer: block!, offsetIntoDestination: 0, dataLength: samples.count * 2)
    CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: block!, formatDescription: format.formatDescription, sampleCount: count, presentationTimeStamp: CMTime(seconds: host ?? 100 + from, preferredTimescale: 48000), packetDescriptions: nil, sampleBufferOut: &buffer)
    guard let buffer else { throw Problem("无法生成声音", "Couldn’t make the tone") }
    return buffer
}
/// 屏幕每秒 60 帧，从 0.5 秒起；摄像头每秒 30 帧，早就开着。3 到 5 秒停着，14 秒收尾：一共 11.5 秒。`die` 是录到一半程序没了，`big` 是真屏幕那么大，`join` 接着把摄像头合进去。
func twins(_ out: String, die: Bool, big: Bool, join: Bool) throws {
    let url = URL(fileURLWithPath: out)
    let (wide, high) = big ? (2880, 1800) : (1280, 800)
    let movie = try Movie(url, size: CGSize(width: wide, height: high), fps: 60, sounds: ["system", "mic"])
    let face = FaceTrack(faceFile(url))
    let (blue, white, red, black) = (CGColor(red: 0.1, green: 0.2, blue: 0.5, alpha: 1), CGColor(red: 1, green: 1, blue: 1, alpha: 1), CGColor(red: 1, green: 0.2, blue: 0.1, alpha: 1), CGColor(red: 0, green: 0, blue: 0, alpha: 1))
    let host = { (t: Double) in CMTime(seconds: 100 + t, preferredTimescale: 90000) }
    let trace = Trace()
    trace.sounds = ["system", "mic"]
    trace.face(0, placed(CGRect(x: 900, y: 100, width: 200, height: 200), in: CGRect(x: 0, y: 0, width: 1280, height: 800)) + [1])
    trace.face(6, placed(CGRect(x: 100, y: 500, width: 320, height: 180), in: CGRect(x: 0, y: 0, width: 1280, height: 800)) + [0])
    try JSONSerialization.data(withJSONObject: trace.json(size: CGSize(width: 640, height: 400), scale: 2, chapters: [], drawn: true, fps: 60)).write(to: traceFile(url))
    let start = Date()
    for n in 0..<840 {
        let t = Double(n) / 60
        if n == 180 { movie.pause(true, at: host(3)); face.rest(true, 103) }
        if n == 300 { movie.pause(false, at: host(5)); face.rest(false, 105) }
        if n % 2 == 0 { face.see(try frame(640, 360, t + 0.004, red, black), 100 + t + 0.004) }
        if n >= 30 {
            movie.video(try frame(wide, high, t, white, blue))
            if !movie.paused { face.begin(100.5) }
            movie.sound("system", try tone(440, 2, from: t, count: 800))
            movie.sound("mic", try tone(1200, 1, from: t, count: 800))
        }
        // 照真的快慢给：给得太急，编码器跟不上，会丢帧
        Thread.sleep(until: start.addingTimeInterval(t))
    }
    if die { Thread.sleep(forTimeInterval: 0.5); kill(getpid(), SIGKILL) }
    let done = DispatchGroup()
    done.enter()
    face.finish(114, done.leave)
    done.enter()
    var wrong: Error?
    movie.finish(at: host(14)) { wrong = $0; done.leave() }
    done.wait()
    if let wrong { throw Problem(String(describing: wrong)) }
    if join {
        let began = Date()
        try joinFace(url) { _ in }
        tell(["joined": hasFace(url), "took": Date().timeIntervalSince(began)])
    }
    tell(["seconds": AVURLAsset(url: url).duration.seconds, "face": AVURLAsset(url: faceFile(url)).duration.seconds])
    exit(0)
}
