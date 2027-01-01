// 这台电脑接着什么：显示器、网络、出声音的设备；睡醒和解锁；音量和墙纸。
import AppKit
import AudioToolbox
import CoreAudio
import Network
import SystemConfiguration

enum Around {
    /// 读不到的不写，不猜。要在主线程上，显示器只有那里读得准。
    static func now() -> [String: Any] {
        let displays = NSScreen.screens.compactMap { screen -> [String: Any]? in
            guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID, let uuid = CGDisplayCreateUUIDFromDisplayID(id)?.takeRetainedValue(), let key = CFUUIDCreateString(nil, uuid) as String? else { return nil }
            return ["id": key, "name": screen.localizedName, "inside": CGDisplayIsBuiltin(id) != 0]
        }
        var out: [String: Any] = ["speakers": speakers()]
        if !displays.isEmpty { out["displays"] = displays }
        if let network = Self.network() { out["network"] = network }
        return out
    }
    /// Wi-Fi 的名字要定位权限；这里只拿系统算好的一段指纹，看不出是哪、是谁的，够认出“还是那个网络”。
    private static func network() -> String? {
        guard let whole = SCDynamicStoreCopyValue(nil, "State:/Network/Global/IPv4" as CFString) as? [String: Any], let service = whole["PrimaryService"] as? String,
              let one = SCDynamicStoreCopyValue(nil, "State:/Network/Service/\(service)/IPv4" as CFString) as? [String: Any], let hash = one["NetworkSignatureHash"] as? Data else { return nil }
        return hash.map { String(format: "%02x", $0) }.joined()
    }
    /// 录音、调各应用音量时，Atlas 自己会临时建一个，不算。
    private static func speakers() -> [String] {
        Property(audioSystem, kAudioHardwarePropertyDevices).list(AudioObjectID(0)).filter { !Property($0, kAudioDevicePropertyStreams, kAudioObjectPropertyScopeOutput).list(AudioObjectID(0)).isEmpty }.compactMap { Property($0, kAudioObjectPropertyName).text }.filter { $0 != "Atlas" }
    }
    static let changes = Source { source in
        var last: NSDictionary?
        let look = {
            let now = Around.now()
            guard last != now as NSDictionary else { return }
            last = now as NSDictionary
            source.say(now)
        }
        DispatchQueue.main.async(execute: look)
        let screens = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in look() }
        let sounds = Property(audioSystem, kAudioHardwarePropertyDevices).watch(look)
        let paths = NWPathMonitor()
        // 刚连上时系统还没认出是哪个网络
        paths.pathUpdateHandler = { _ in DispatchQueue.main.asyncAfter(deadline: .now() + 2, execute: look) }
        paths.start(queue: .main)
        return { NotificationCenter.default.removeObserver(screens); sounds(); paths.cancel() }
    }
    /// 唤醒和解锁常常连着来；锁着的时候等解锁，只说一次。
    static let wakes = Source { source in
        var last = Date.distantPast
        let check = {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                let locked = (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool ?? false
                guard !locked, Date().timeIntervalSince(last) > 20 else { return }
                last = Date()
                source.say(true, fleeting: true)
            }
        }
        let (desk, all) = (NSWorkspace.shared.notificationCenter, DistributedNotificationCenter.default())
        let woke = desk.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { _ in check() }
        let opened = all.addObserver(forName: Notification.Name("com.apple.screenIsUnlocked"), object: nil, queue: .main) { _ in check() }
        return { desk.removeObserver(woke); all.removeObserver(opened) }
    }

    // MARK: 音量和墙纸
    private static func speaker() -> Property? {
        let device = Property(audioSystem, kAudioHardwarePropertyDefaultOutputDevice).read(AudioObjectID(0)) ?? 0
        let volume = Property(device, AudioObjectPropertySelector(kAudioHardwareServiceDeviceProperty_VirtualMainVolume), kAudioObjectPropertyScopeOutput)
        return volume.writable ? volume : nil
    }
    /// 百分之几。显示器的喇叭常常调不了，是空的。
    static func volume() -> Any? { speaker()?.read(Float32(0)).map { Int(($0 * 100).rounded()) } }
    static func setVolume(_ job: Job) throws -> Any? {
        guard let speaker = Self.speaker() else { throw Trouble("failed:volume") }
        speaker.write(Float32(min(max(job.data["percent"] as? Double ?? 50, 0), 100) / 100))
        return volume()
    }
    /// 每块屏幕一张。动态墙纸、每天换的，换掉以后就回不去了，当成读不到。
    static func wallpaper() -> Any? {
        let all = NSScreen.screens.compactMap { NSWorkspace.shared.desktopImageURL(for: $0)?.path }
        var folder: ObjCBool = false
        guard all.count == NSScreen.screens.count, all.allSatisfy({ FileManager.default.fileExists(atPath: $0, isDirectory: &folder) && !folder.boolValue && !$0.hasSuffix(".madesktop") && !$0.hasPrefix("/System/Library/CoreServices/") }) else { return nil }
        return all
    }
    static func setWallpaper(_ job: Job) throws {
        guard let all = job.data["paths"] as? [String], let first = all.first else { throw Trouble("failed:paths") }
        if let gone = all.first(where: { !FileManager.default.fileExists(atPath: $0) }) { throw Trouble("gone:\(gone)") }
        for (n, screen) in NSScreen.screens.enumerated() { try NSWorkspace.shared.setDesktopImageURL(URL(fileURLWithPath: all.indices.contains(n) ? all[n] : first), for: screen) }
    }
}
/// 藏起来。没开着就算了。
func hide(_ job: Job) throws -> Any {
    let all = NSRunningApplication.runningApplications(withBundleIdentifier: try job.text("id")).filter { $0.activationPolicy == .regular }
    all.forEach { $0.hide() }
    return !all.isEmpty
}
