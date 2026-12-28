import AVFoundation
import AppKit
import IOKit.ps
import WebKit

if CommandLine.arguments.dropFirst().first != "stay" { once(["screens": { _ in NSScreen.screens.map { ["id": "\($0.id)", "name": $0.localizedName] } }]) }
/// 每块屏幕一张，在桌面图片上面、桌面图标下面。
final class Wall: NSObject, WKNavigationDelegate {
    let window: Cover
    let web: WKWebView?
    let player: AVQueuePlayer?
    var loop: AVPlayerLooper?
    var paused = false
    let screen: String

    init(_ screen: NSScreen, _ item: [String: Any]) {
        self.screen = "\(screen.id)"
        window = Cover(screen.frame, level: .init(Int(CGWindowLevelForKey(.desktopWindow)) + 1))
        window.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
        window.ignoresMouseEvents = true
        window.backgroundColor = .black
        let address = item["address"] as? String ?? ""
        if item["kind"] as? String == "video" {
            let queue = AVQueuePlayer()
            loop = AVPlayerLooper(player: queue, templateItem: AVPlayerItem(url: URL(fileURLWithPath: address)))
            (queue.isMuted, queue.preventsDisplaySleepDuringVideoPlayback) = (true, false)
            let layer = AVPlayerLayer(player: queue)
            layer.videoGravity = .resizeAspectFill
            let view = NSView()
            (view.wantsLayer, view.layer) = (true, layer)
            window.contentView = view
            (web, player) = (nil, queue)
            super.init()
            queue.play()
        } else {
            let options = WKWebViewConfiguration()
            options.websiteDataStore = .nonPersistent() // 只是看，不留登录和记录
            options.mediaTypesRequiringUserActionForPlayback = .all
            let view = WKWebView(frame: .zero, configuration: options)
            window.contentView = view
            (web, player) = (view, nil)
            super.init()
            view.navigationDelegate = self
            if let url = URL(string: address) { view.load(URLRequest(url: url)) }
        }
        window.orderFrontRegardless()
    }
    func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) {
        tell(["problem": say("网页打不开：\(error.localizedDescription)", "Couldn’t open the page: \(error.localizedDescription)")])
        // 断网时过一会儿再试
        DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self] in self?.web?.reload() }
    }
    /// 被盖住或用电池时停下来，不白费电。
    func pause(_ yes: Bool) {
        guard yes != paused else { return }
        paused = yes
        if yes { player?.pause() } else { player?.play() }
        // 网页看不见时，系统自己会停掉动画和计时器
        yes && web != nil ? window.orderOut(nil) : window.orderFrontRegardless()
    }
    func close() {
        web?.stopLoading()
        player?.pause()
        window.orderOut(nil)
    }
}
var options: [String: Any] = [:]
var walls: [Wall] = []
func build() {
    walls.forEach { $0.close() }
    walls = []
    guard options["on"] as? Bool ?? false else { return }
    let items = options["items"] as? [String: [String: Any]] ?? [:]
    for screen in NSScreen.screens {
        // 每块屏各设一个，没设的用"所有屏幕"那个
        guard let item = items["\(screen.id)"] ?? items["all"], !(item["address"] as? String ?? "").isEmpty else { continue }
        walls.append(Wall(screen, item))
    }
    look()
}
func onBattery() -> Bool {
    let info = IOPSCopyPowerSourcesInfo().takeRetainedValue()
    return IOPSGetProvidingPowerSourceType(info)?.takeUnretainedValue() as String? == kIOPSBatteryPowerValue
}
/// 有没有一个普通窗口把整块屏幕挡住了。
func covered(_ screen: CGRect, _ list: [[String: Any]]) -> Bool {
    list.contains { one in
        guard one[kCGWindowLayer as String] as? Int == 0, one[kCGWindowAlpha as String] as? Double ?? 1 > 0.95, let b = one[kCGWindowBounds as String] as? [String: CGFloat] else { return false }
        return CGRect(x: b["X"]!, y: b["Y"]!, width: b["Width"]!, height: b["Height"]! + 40).insetBy(dx: -4, dy: -4).contains(CGRect(x: screen.minX, y: screen.minY + 40, width: screen.width, height: screen.height - 40))
    }
}
func look() {
    guard !walls.isEmpty else { return }
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    let battery = options["battery"] as? Bool ?? true && onBattery()
    for wall in walls { wall.pause(battery || covered(flip(wall.window.frame), list)) }
}
NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in build() }
Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in look() }
listen { message in
    options = message
    build()
}
stay()
