import AppKit
import IOKit.hidsystem

/// 现在生效的，不是设置文件里写的。
func now() throws -> Bool {
    guard let value = withKeyboard({ connect -> NSNumber? in
        var found: Unmanaged<CFTypeRef>?
        return IOHIDCopyCFTypeParameter(connect, kIOHIDFKeyModeKey as CFString, &found) == KERN_SUCCESS ? found?.takeRetainedValue() as? NSNumber : nil
    }) else { throw Problem("读不到功能键的设置", "Couldn’t read the function key setting") }
    return value.boolValue
}
once([
    "read": { _ in try now() },
    "toggle": { _ in
        let next = try !now()
        // 马上生效，再写进设置，重启以后也一样
        _ = withKeyboard { IOHIDSetCFTypeParameter($0, kIOHIDFKeyModeKey as CFString, (next ? 1 : 0) as CFNumber) }
        guard try now() == next else { throw Problem("系统没有答应改", "macOS refused the change") }
        CFPreferencesSetValue("com.apple.keyboard.fnState" as CFString, next as CFBoolean, kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost)
        CFPreferencesSynchronize(kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost)
        DistributedNotificationCenter.default().postNotificationName(.init("com.apple.keyboard.fnstatedidchange"), object: nil, userInfo: ["state": next], deliverImmediately: true)
        return next
    },
])
