// 摄像头：屏幕上给自己看的小窗，和单独存下来的那一轨。
import AVFoundation
import AppKit

/// 录的时候的钟。屏幕和摄像头都照它算是录像里的第几秒，两轨才对得上。
struct TakeClock {
    private(set) var began: Double?
    private var rests: [(from: Double, to: Double)] = []
    mutating func begin(_ host: Double) { began = began ?? host }
    mutating func rest(_ yes: Bool, _ host: Double) {
        let resting = rests.last?.to == .infinity
        if yes, !resting { rests.append((host, .infinity)) } else if !yes, resting { rests[rests.count - 1].to = host }
    }
    /// 还没开始、正停着的时候没有。
    func at(_ host: Double) -> Double? {
        guard let began, host >= began, !rests.contains(where: { $0.from <= host && host < $0.to }) else { return nil }
        return host - began - rests.reduce(0) { $0 + ($1.to <= host ? $1.to - $1.from : 0) }
    }
    /// 在这时收尾，录像一共多长。
    func end(_ host: Double) -> Double {
        let host = rests.last.map { $0.to == .infinity ? $0.from : host } ?? host
        guard let began, host > began else { return 0 }
        return host - began - rests.reduce(0) { $0 + ($1.to <= host ? $1.to - $1.from : 0) }
    }
}
/// 小窗在画面的哪里：中心和宽，都按占画面的比例，左上角起。`inside` 是录的窗口占画面的哪一块。
func placed(_ window: CGRect, in area: CGRect, inside: CGRect = CGRect(x: 0, y: 0, width: 1, height: 1)) -> [Double] {
    [inside.minX + (window.midX - area.minX) / area.width * inside.width, inside.minY + (area.maxY - window.midY) / area.height * inside.height, window.width / area.width * inside.width].map { (Double($0) * 1000).rounded() / 1000 }
}

/// 摄像头那一轨。和录屏一样分段写盘，程序没了前面的也还在。
final class FaceTrack {
    let url: URL
    private let line = DispatchQueue(label: "face")
    private var clock = TakeClock()
    private var (writer, input): (AVAssetWriter?, AVAssetWriterInput?)
    private var held: CMSampleBuffer?
    private var last = -1.0
    private var failed = false
    /// 写不下去了，只说一次。
    var broke: (Error) -> Void = { _ in }
    init(_ url: URL) { self.url = url }

    func begin(_ host: Double) { line.async { self.clock.begin(host) } }
    func rest(_ yes: Bool, _ host: Double) { line.async { self.clock.rest(yes, host) } }
    func see(_ buffer: CMSampleBuffer, _ host: Double) {
        line.async { [self] in
            defer { held = buffer }
            guard !failed, let t = clock.at(host) else { return }
            if writer == nil {
                do { try open(buffer) } catch { failed = true; return tell(["problem": say("未能录制摄像头：", "Couldn’t record the camera: ") + explain(error)]) }
                // 开头到第一帧之间也要有画面
                put(held ?? buffer, 0)
            }
            put(buffer, t)
        }
    }
    private func open(_ buffer: CMSampleBuffer) throws {
        guard let format = CMSampleBufferGetFormatDescription(buffer) else { throw Problem("无法读取摄像头画面", "Couldn’t read the camera") }
        let real = CMVideoFormatDescriptionGetDimensions(format)
        let k = min(1, 1280 / Double(max(real.width, 1)))
        let (wide, high) = (Int(Double(real.width) * k / 2) * 2, Int(Double(real.height) * k / 2) * 2)
        let made = try AVAssetWriter(outputURL: url, fileType: .mp4)
        made.movieFragmentInterval = CMTime(seconds: 4, preferredTimescale: 600)
        let into = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: wide, AVVideoHeightKey: high,
            AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: max(1_000_000, wide * high * 5), AVVideoMaxKeyFrameIntervalDurationKey: 2, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel, AVVideoAllowFrameReorderingKey: false], // 不关会写到一半出错，见 Movie.swift
        ])
        into.expectsMediaDataInRealTime = true
        made.add(into)
        guard made.startWriting() else { throw made.error ?? Problem("无法写入视频", "Couldn’t write the video") }
        made.startSession(atSourceTime: .zero)
        (writer, input) = (made, into)
    }
    private func put(_ buffer: CMSampleBuffer, _ t: Double) {
        guard let input, t >= last + Movie.least.seconds, input.isReadyForMoreMediaData else { return }
        var info = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: CMTime(seconds: t, preferredTimescale: 90000), decodeTimeStamp: .invalid)
        var made: CMSampleBuffer?
        CMSampleBufferCreateCopyWithNewTiming(allocator: nil, sampleBuffer: buffer, sampleTimingEntryCount: 1, sampleTimingArray: &info, sampleBufferOut: &made)
        guard let made else { return }
        if input.append(made) { last = t } else { check() }
    }
    private func check() {
        guard !failed, writer?.status == .failed else { return }
        failed = true
        broke(writer?.error ?? Problem("无法写入视频", "Couldn’t write the video"))
    }
    /// 收尾。摄像头中途拔掉的，到拔掉为止；不然最后一帧留到结束。
    func finish(_ host: Double, _ done: @escaping () -> Void) {
        line.async { [self] in
            guard let writer, let input else { return done() }
            let end = clock.end(host)
            let gone = end - last > 1
            if !gone, let held { put(held, end - 1 / 60) }
            guard writer.status == .writing else { check(); return done() }
            writer.endSession(atSourceTime: CMTime(seconds: gone ? last + 1 / 30 : max(end, last), preferredTimescale: 90000))
            input.markAsFinished()
            writer.finishWriting { [self] in check(); done() }
        }
    }
}

/// 摄像头小窗：能拖，滚轮改大小，双击换圆的方的。它不会录进屏幕，画面从 `watch` 交出去单独存。
/// 和 shared/film/Camera.swift 的 `CameraWindow` 是一样的手感，那个不交出画面。
final class FaceWindow: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    let window = Cover(CGRect(x: 0, y: 0, width: 200, height: 200), level: .statusBar)
    private(set) var round = true
    private let session = AVCaptureSession()
    private let layer: AVCaptureVideoPreviewLayer
    private let line = DispatchQueue(label: "camera")
    private var give: (CMSampleBuffer, Double) -> Void = { _, _ in }

    init(id: String, size: CGFloat = 180) throws {
        let all = cameras()
        guard let camera = all.first(where: { $0.uniqueID == id }) ?? AVCaptureDevice.default(for: .video) ?? all.first else { throw Problem("没有找到摄像头", "No camera found") }
        if camera.isInUseByAnotherApplication, camera.isSuspended { throw Problem("“\(camera.localizedName)”正被其他应用使用，或者电脑已合盖", "“\(camera.localizedName)” is in use by another app, or the lid is closed") }
        let input: AVCaptureDeviceInput
        do { input = try AVCaptureDeviceInput(device: camera) } catch { throw Problem("无法打开“\(camera.localizedName)”：\(error.localizedDescription)", "Couldn’t open “\(camera.localizedName)”: \(error.localizedDescription)") }
        let output = AVCaptureVideoDataOutput()
        guard session.canAddInput(input), session.canAddOutput(output) else { throw Problem("“\(camera.localizedName)”目前不可用", "“\(camera.localizedName)” isn’t available right now") }
        session.addInput(input)
        session.addOutput(output)
        output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange]
        layer = AVCaptureVideoPreviewLayer(session: session)
        super.init()
        output.setSampleBufferDelegate(self, queue: line)
        layer.videoGravity = .resizeAspectFill
        // 像照镜子一样，存下来的也是，看到什么就是什么
        for connection in [layer.connection, output.connection(with: .video)].compactMap({ $0 }) where connection.isVideoMirroringSupported { connection.automaticallyAdjustsVideoMirroring = false; connection.isVideoMirrored = true }
        let view = Handle()
        view.owner = self
        view.wantsLayer = true
        layer.backgroundColor = NSColor.black.cgColor
        view.layer?.addSublayer(layer)
        (window.contentView, window.hasShadow, window.isMovableByWindowBackground) = (view, true, true)
        let area = mouseScreen.visibleFrame
        resize(size)
        window.setFrameOrigin(CGPoint(x: area.maxX - window.frame.width - 24, y: area.minY + 24))
        window.orderFrontRegardless()
        DispatchQueue.global(qos: .userInitiated).async { [session] in session.startRunning() }
    }
    /// 每一帧，和它是主机时钟的第几秒。
    func watch(_ give: @escaping (CMSampleBuffer, Double) -> Void) { line.async { self.give = give } }
    func captureOutput(_: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from _: AVCaptureConnection) {
        let at = CMSampleBufferGetPresentationTimeStamp(buffer)
        give(buffer, (session.synchronizationClock.map { CMSyncConvertTime(at, from: $0, to: CMClockGetHostTimeClock()) } ?? at).seconds)
    }
    func resize(_ width: CGFloat) {
        let width = min(max(width, 100), 900)
        let size = CGSize(width: width, height: round ? width : width * 9 / 16)
        window.setFrame(CGRect(x: window.frame.midX - size.width / 2, y: window.frame.midY - size.height / 2, width: size.width, height: size.height), display: true)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.frame = CGRect(origin: .zero, size: size)
        layer.cornerRadius = round ? width / 2 : 14
        layer.masksToBounds = true
        CATransaction.commit()
        window.invalidateShadow()
    }
    func close() {
        window.orderOut(nil)
        DispatchQueue.global().async { [session] in session.stopRunning() }
    }
    private final class Handle: NSView {
        weak var owner: FaceWindow?
        override var acceptsFirstResponder: Bool { true }
        override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
        override func scrollWheel(with event: NSEvent) { if let owner { owner.resize(owner.window.frame.width + event.scrollingDeltaY * (event.hasPreciseScrollingDeltas ? 1 : 12)) } }
        override func magnify(with event: NSEvent) { if let owner { owner.resize(owner.window.frame.width * (1 + event.magnification)) } }
        override func mouseUp(with event: NSEvent) { if event.clickCount == 2, let owner { owner.round.toggle(); owner.resize(owner.window.frame.width) } }
        override func keyDown(with event: NSEvent) { if event.keyCode == 53 { owner?.close() } else { super.keyDown(with: event) } }
        override func rightMouseDown(with _: NSEvent) { owner?.close() }
    }
}

/// 请旁边的 recedit 把摄像头合进看得见的那个文件。做不成就说为什么，原来的录像还在。
func joinFace(_ url: URL, _ step: @escaping (Double) -> Void) throws {
    let process = Process()
    process.executableURL = Bundle.main.executableURL?.deletingLastPathComponent().appendingPathComponent("recedit")
    process.arguments = ["work"]
    let (into, out, err) = (Pipe(), Pipe(), Pipe())
    (process.standardInput, process.standardOutput, process.standardError) = (into, out, err)
    try process.run()
    // 开着不关：这边没了，那边也会停下并收拾干净
    into.fileHandleForWriting.write(try JSONSerialization.data(withJSONObject: ["files": [url.path], "join": true]) + Data("\n".utf8))
    var (rest, failed, done) = (Data(), "", false)
    while true {
        let more = out.fileHandleForReading.availableData
        if more.isEmpty { break }
        rest += more
        while let end = rest.firstIndex(of: 10) {
            let line = try? JSONSerialization.jsonObject(with: rest[rest.startIndex..<end]) as? [String: Any]
            rest = Data(rest[(end + 1)...])
            if let at = line?["at"] as? Double { step(at) }
            if let all = line?["done"] as? [[String: Any]] { (done, failed) = (true, all.first?["failed"] as? String ?? "") }
        }
    }
    process.waitUntilExit()
    if !done { failed = String(decoding: err.fileHandleForReading.availableData, as: UTF8.self) }
    if !done || !failed.isEmpty { throw Problem(failed.isEmpty ? say("未能完成", "Couldn’t finish") : failed) }
}
