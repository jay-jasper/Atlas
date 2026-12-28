// 系统的开关：深色、静音、Wi-Fi、桌面图标……读真实的状态，再改。
import AppKit
import CoreAudio
import CoreWLAN
import IOBluetooth

struct Switch {
    let id: String
    let zh: String
    let en: String
    /// 读真实的状态；读不到是空的，就不列出来。
    let read: () -> Bool?
    let set: (Bool) throws -> Void
}

// MARK: 系统的私有开关。没有公开的办法，取不到就当没有这一项。
func function<T>(_ library: String, _ name: String, _: T.Type) -> T? {
    guard let handle = dlopen(library, RTLD_LAZY), let found = dlsym(handle, name) else { return nil }
    return unsafeBitCast(found, to: T.self)
}
let brightness = "/System/Library/PrivateFrameworks/CoreBrightness.framework/CoreBrightness"
func client(_ name: String) -> NSObject? {
    _ = dlopen(brightness, RTLD_LAZY)
    return (NSClassFromString(name) as? NSObject.Type)?.init()
}
/// 夜览的状态，是系统填好的一块内存：第二个字节是开没开。
func nightShift() -> Bool? {
    guard let client = client("CBBlueLightClient") else { return nil }
    let ask = NSSelectorFromString("getBlueLightStatus:")
    guard client.responds(to: ask), let method = class_getInstanceMethod(type(of: client), ask) else { return nil }
    let status = UnsafeMutablePointer<UInt8>.allocate(capacity: 128)
    defer { status.deallocate() }
    status.initialize(repeating: 0, count: 128)
    typealias Ask = @convention(c) (NSObject, Selector, UnsafeMutablePointer<UInt8>) -> Bool
    guard unsafeBitCast(method_getImplementation(method), to: Ask.self)(client, ask, status) else { return nil }
    return status[1] != 0
}
func turn(_ object: NSObject?, _ name: String, _ on: Bool) throws {
    let set = NSSelectorFromString(name)
    guard let object, object.responds(to: set), let method = class_getInstanceMethod(type(of: object), set) else { throw Problem("这台电脑没有这个开关", "This Mac doesn’t have that switch") }
    typealias Set = @convention(c) (NSObject, Selector, Bool) -> Bool
    _ = unsafeBitCast(method_getImplementation(method), to: Set.self)(object, set, on)
}
func trueTone() -> Bool? {
    guard let client = client("CBTrueToneClient"), client.responds(to: NSSelectorFromString("available")), client.value(forKey: "available") as? Bool == true else { return nil }
    return client.value(forKey: "enabled") as? Bool
}

// MARK: 声音
func device(input: Bool) -> AudioDeviceID? {
    var address = AudioObjectPropertyAddress(mSelector: input ? kAudioHardwarePropertyDefaultInputDevice : kAudioHardwarePropertyDefaultOutputDevice, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var (id, size) = (AudioDeviceID(0), UInt32(MemoryLayout<AudioDeviceID>.size))
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &id) == noErr, id != 0 else { return nil }
    return id
}
func muteAddress(_ input: Bool) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyMute, mScope: input ? kAudioDevicePropertyScopeInput : kAudioDevicePropertyScopeOutput, mElement: kAudioObjectPropertyElementMain)
}
func muted(input: Bool) -> Bool? {
    guard let id = device(input: input) else { return nil }
    var (address, value, size) = (muteAddress(input), UInt32(0), UInt32(4))
    var settable = DarwinBoolean(false)
    guard AudioObjectIsPropertySettable(id, &address, &settable) == noErr, settable.boolValue,
          AudioObjectGetPropertyData(id, &address, 0, nil, &size, &value) == noErr else { return nil }
    return value != 0
}
func mute(input: Bool, _ on: Bool) throws {
    guard let id = device(input: input) else { throw Problem("没有找到设备", "No device found") }
    var (address, value) = (muteAddress(input), UInt32(on ? 1 : 0))
    guard AudioObjectSetPropertyData(id, &address, 0, nil, 4, &value) == noErr else { throw Problem("这个设备不能静音", "This device can’t be muted") }
}

// MARK: 写在系统偏好里的
func preference(_ domain: String, _ key: String, _ fallback: Bool) -> Bool {
    CFPreferencesAppSynchronize(domain as CFString)
    return CFPreferencesCopyAppValue(key as CFString, domain as CFString) as? Bool ?? fallback
}
func keep(_ domain: String, _ key: String, _ on: Bool, restart: String? = nil) throws {
    CFPreferencesSetAppValue(key as CFString, on as CFBoolean, domain as CFString)
    guard CFPreferencesAppSynchronize(domain as CFString) else { throw Problem("写不进系统设置", "Couldn’t change the system setting") }
    if let restart { try run("/usr/bin/killall", [restart]) }
}
let anyApp = kCFPreferencesAnyApplication as String

let switches: [Switch] = [
    Switch(id: "dark", zh: "深色模式", en: "Dark mode",
           read: { function("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", "SLSGetAppearanceThemeLegacy", (@convention(c) () -> Bool).self)?() },
           set: { on in
               guard let set = function("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", "SLSSetAppearanceThemeLegacy", (@convention(c) (Bool) -> Void).self) else { throw Problem("换不了", "Couldn’t switch") }
               set(on)
           }),
    Switch(id: "mic", zh: "静音麦克风", en: "Mute microphone", read: { muted(input: true) }, set: { try mute(input: true, $0) }),
    Switch(id: "sound", zh: "静音扬声器", en: "Mute speakers", read: { muted(input: false) }, set: { try mute(input: false, $0) }),
    Switch(id: "wifi", zh: "Wi-Fi", en: "Wi-Fi", read: { CWWiFiClient.shared().interface()?.powerOn() }, set: { try CWWiFiClient.shared().interface()?.setPower($0) }),
    Switch(id: "bluetooth", zh: "蓝牙", en: "Bluetooth",
           read: { function("/System/Library/Frameworks/IOBluetooth.framework/IOBluetooth", "IOBluetoothPreferenceGetControllerPowerState", (@convention(c) () -> Int32).self).map { $0() != 0 } },
           set: { function("/System/Library/Frameworks/IOBluetooth.framework/IOBluetooth", "IOBluetoothPreferenceSetControllerPowerState", (@convention(c) (Int32) -> Void).self)?($0 ? 1 : 0) }),
    Switch(id: "night", zh: "夜览", en: "Night Shift", read: nightShift, set: { try turn(client("CBBlueLightClient"), "setEnabled:", $0) }),
    Switch(id: "truetone", zh: "原彩显示", en: "True Tone", read: trueTone, set: { try turn(client("CBTrueToneClient"), "setEnabled:", $0) }),
    Switch(id: "desktop", zh: "隐藏桌面图标", en: "Hide desktop icons", read: { !preference("com.apple.finder", "CreateDesktop", true) }, set: { try keep("com.apple.finder", "CreateDesktop", !$0, restart: "Finder") }),
    Switch(id: "hidden", zh: "显示隐藏的文件", en: "Show hidden files", read: { preference("com.apple.finder", "AppleShowAllFiles", false) }, set: { try keep("com.apple.finder", "AppleShowAllFiles", $0, restart: "Finder") }),
    Switch(id: "extensions", zh: "显示文件扩展名", en: "Show file extensions", read: { preference(anyApp, "AppleShowAllExtensions", false) }, set: { try keep(anyApp, "AppleShowAllExtensions", $0, restart: "Finder") }),
    Switch(id: "dock", zh: "自动隐藏程序坞", en: "Hide the Dock automatically", read: { preference("com.apple.dock", "autohide", false) }, set: { try keep("com.apple.dock", "autohide", $0, restart: "Dock") }),
    Switch(id: "stage", zh: "台前调度", en: "Stage Manager", read: { preference("com.apple.WindowManager", "GloballyEnabled", false) }, set: { try keep("com.apple.WindowManager", "GloballyEnabled", $0) }),
]
func one(_ id: String?) throws -> Switch {
    guard let found = switches.first(where: { $0.id == id }) else { throw Problem("没有这个开关", "No such switch") }
    return found
}
/// 改完再读一遍，返回真实的状态。
@discardableResult func change(_ found: Switch, to wanted: Bool) throws -> Bool {
    try found.set(wanted)
    for _ in 0..<20 where found.read() != wanted { usleep(50_000) }
    guard let after = found.read(), after == wanted else { throw Problem("“\(found.zh)”没有变", "\(found.en) didn’t change") }
    return after
}
