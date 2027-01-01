// 摄像头和麦克风：有哪些、能不能用、画面小窗。
import AVFoundation
import AppKit

func cameras() -> [AVCaptureDevice] { AVCaptureDevice.DiscoverySession(deviceTypes: [.builtInWideAngleCamera, .external, .continuityCamera], mediaType: .video, position: .unspecified).devices }
func microphones() -> [AVCaptureDevice] { AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone, .external], mediaType: .audio, position: .unspecified).devices }

/// 先问系统要权限。没给就说去哪开。
func needDevice(_ kind: AVMediaType, _ then: @escaping (Problem?) -> Void) {
    AVCaptureDevice.requestAccess(for: kind) { yes in
        DispatchQueue.main.async {
            then(yes ? nil : kind == .video
                ? Problem("Atlas 没有摄像头权限。请在“系统设置 › 隐私与安全性 › 摄像头”中打开", "macOS isn’t letting Atlas use the camera. Turn it on in System Settings › Privacy & Security › Camera")
                : Problem("Atlas 没有麦克风权限。请在“系统设置 › 隐私与安全性 › 麦克风”中打开", "macOS isn’t letting Atlas use the microphone. Turn it on in System Settings › Privacy & Security › Microphone"))
        }
    }
}

/// 摄像头画面的小窗：能拖，滚轮改大小。
final class CameraWindow {
    let window = Cover(CGRect(x: 0, y: 0, width: 200, height: 200), level: .statusBar)
    private let session = AVCaptureSession()
    private let layer: AVCaptureVideoPreviewLayer
    private var round: Bool
    var closed: () -> Void = {}

    init(id: String?, round: Bool, size: CGFloat) throws {
        let all = cameras()
        guard let camera = all.first(where: { $0.uniqueID == id }) ?? AVCaptureDevice.default(for: .video) ?? all.first else { throw Problem("未找到摄像头", "No camera found") }
        if camera.isInUseByAnotherApplication, camera.isSuspended { throw Problem("“\(camera.localizedName)”正被其他应用使用，或 Mac 的上盖已合上", "“\(camera.localizedName)” is in use by another app, or the lid is closed") }
        let input: AVCaptureDeviceInput
        do { input = try AVCaptureDeviceInput(device: camera) } catch { throw Problem("无法打开“\(camera.localizedName)”：\(error.localizedDescription)", "Couldn’t open “\(camera.localizedName)”: \(error.localizedDescription)") }
        guard session.canAddInput(input) else { throw Problem("“\(camera.localizedName)”当前不可用", "“\(camera.localizedName)” isn’t available right now") }
        session.addInput(input)
        self.round = round
        layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspectFill
        // 像照镜子一样
        if let connection = layer.connection, connection.isVideoMirroringSupported { connection.automaticallyAdjustsVideoMirroring = false; connection.isVideoMirrored = true }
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
    func toggleShape() { round.toggle(); resize(window.frame.width) }
    func close() {
        window.orderOut(nil)
        DispatchQueue.global().async { [session] in session.stopRunning() }
        closed()
    }
    private final class Handle: NSView {
        weak var owner: CameraWindow?
        override var acceptsFirstResponder: Bool { true }
        override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
        override func scrollWheel(with event: NSEvent) { if let owner { owner.resize(owner.window.frame.width + event.scrollingDeltaY * (event.hasPreciseScrollingDeltas ? 1 : 12)) } }
        override func magnify(with event: NSEvent) { if let owner { owner.resize(owner.window.frame.width * (1 + event.magnification)) } }
        override func mouseUp(with event: NSEvent) { if event.clickCount == 2 { owner?.toggleShape() } }
        override func keyDown(with event: NSEvent) { if event.keyCode == 53 { owner?.close() } else { super.keyDown(with: event) } }
        override func rightMouseDown(with _: NSEvent) { owner?.close() }
    }
}
