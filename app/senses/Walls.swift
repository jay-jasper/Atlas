// 桌面最底层放网页或视频。每个工具单独一个进程（`works.rs` 的 `APART`），关掉就把内存全还给系统。
import AVFoundation
import AppKit
import IOKit.ps
import WebKit

/// 一块屏幕上的一张，在桌面图片上面、桌面图标下面。
private final class Wall: NSObject, WKNavigationDelegate {
    let window: Cover
    private let say: (String?) -> Void
    private var web: WKWebView?
    private var player: AVQueuePlayer?
    private var loop: AVPlayerLooper?
    private var paused = false
    private var retry: DispatchWorkItem?

    init(_ screen: NSScreen, _ item: [String: Any], say: @escaping (String?) -> Void) {
        self.say = say
        window = Cover(screen.frame, level: .init(Int(CGWindowLevelForKey(.desktopWindow)) + 1))
        super.init()
        window.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
        (window.ignoresMouseEvents, window.backgroundColor, window.alphaValue) = (true, .black, 0)
        if let path = item["path"] as? String {
            let queue = AVQueuePlayer()
            loop = AVPlayerLooper(player: queue, templateItem: AVPlayerItem(url: URL(fileURLWithPath: path)))
            (queue.isMuted, queue.preventsDisplaySleepDuringVideoPlayback) = (true, false)
            let layer = AVPlayerLayer(player: queue)
            layer.videoGravity = .resizeAspectFill
            let view = NSView()
            (view.wantsLayer, view.layer) = (true, layer)
            window.contentView = view
            player = queue
            queue.play()
        } else if let url = URL(string: item["url"] as? String ?? "") {
            let options = WKWebViewConfiguration()
            options.websiteDataStore = .nonPersistent() // 只是看，不留登录和记录
            options.mediaTypesRequiringUserActionForPlayback = .all
            let view = WKWebView(frame: .zero, configuration: options)
            view.navigationDelegate = self
            window.contentView = view
            web = view
            view.load(URLRequest(url: url))
        }
        window.orderFrontRegardless()
        appear()
    }
    private func appear() {
        NSAnimationContext.runAnimationGroup { $0.duration = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0 : 0.4; window.animator().alphaValue = 1 }
    }
    func webView(_: WKWebView, didFinish _: WKNavigation!) { say(nil) }
    func webView(_: WKWebView, didFail _: WKNavigation!, withError error: Error) { failed(error) }
    func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) { failed(error) }
    /// 网页自己的进程崩了，重新打开。
    func webViewWebContentProcessDidTerminate(_: WKWebView) { again(after: 5) }
    private func failed(_ error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        say(error.localizedDescription)
        again(after: 60)
    }
    /// 断网时过一会儿再试。
    private func again(after seconds: Double) {
        retry?.cancel()
        let job = DispatchWorkItem { [weak self] in self?.web?.reload() }
        retry = job
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: job)
    }
    /// 被盖住或用电池时停下来，不白费电。停着的时候留着最后一幅画面。
    func pause(_ yes: Bool) {
        guard yes != paused else { return }
        paused = yes
        if let player { yes ? player.pause() : player.play() }
        guard let web else { return }
        if !yes { window.contentView = web; return }
        web.takeSnapshot(with: nil) { [weak self] picture, _ in
            guard let self, self.paused else { return }
            let still = NSView()
            still.wantsLayer = true
            still.layer?.contents = picture
            // 不在窗口里了，系统会停掉它的动画和计时器
            self.window.contentView = still
        }
    }
    func close() {
        retry?.cancel()
        web?.stopLoading()
        player?.pause()
        loop?.disableLooping()
        window.orderOut(nil)
        (web, player, loop) = (nil, nil, nil)
    }
}

private func onBattery() -> Bool {
    let info = IOPSCopyPowerSourcesInfo().takeRetainedValue()
    return IOPSGetProvidingPowerSourceType(info)?.takeUnretainedValue() as String? == kIOPSBatteryPowerValue
}
/// 有没有一个普通窗口把整块屏幕挡住了。
private func covered(_ screen: CGRect, _ list: [[String: Any]]) -> Bool {
    list.contains { one in
        guard one[kCGWindowLayer as String] as? Int == 0, one[kCGWindowAlpha as String] as? Double ?? 1 > 0.95, let box = (one[kCGWindowBounds as String] as? NSDictionary).flatMap({ CGRect(dictionaryRepresentation: $0) }) else { return false }
        return CGRect(x: box.minX, y: box.minY, width: box.width, height: box.height + 40).insetBy(dx: -4, dy: -4).contains(CGRect(x: screen.minX, y: screen.minY + 40, width: screen.width, height: screen.height - 40))
    }
}

/// `walls` 一项一块屏：`{x, y}` 是那块屏的左上角，加上 `path`（视频）或 `url`（网页）。
func showWalls(_ job: Job) {
    let walls = (job.data["walls"] as? [[String: Any]] ?? []).compactMap { item -> Wall? in
        guard let screen = NSScreen.screens.first(where: { let at = flip($0.frame).origin; return abs(at.x - (item["x"] as? Double ?? 0)) < 2 && abs(at.y - (item["y"] as? Double ?? 0)) < 2 }) else { return nil }
        return Wall(screen, item) { job.say(["problem": $0 as Any? ?? NSNull()]) }
    }
    let saving = job.data["battery"] as? Bool ?? true
    let look = {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        let battery = saving && onBattery()
        for wall in walls { wall.pause(battery || covered(flip(wall.window.frame), list)) }
    }
    let timer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in look() }
    timer.tolerance = 0.5
    job.onStop = {
        timer.invalidate()
        walls.forEach { $0.close() }
    }
    job.say(["shown": walls.count])
}
