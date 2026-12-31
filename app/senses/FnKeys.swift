// 最上面一排是 F1 到 F12，还是调亮度和音量。和“系统设置 › 键盘”里的那一项是同一个。
import AppKit
import IOKit.hidsystem

enum FnKeys {
    /// 现在生效的，不是设置文件里写的。
    static func now() throws -> Bool {
        guard let value = withKeyboard({ connect -> NSNumber? in
            var found: Unmanaged<CFTypeRef>?
            return IOHIDCopyCFTypeParameter(connect, kIOHIDFKeyModeKey as CFString, &found) == KERN_SUCCESS ? found?.takeRetainedValue() as? NSNumber : nil
        }) else { throw Trouble("failed:fnUnread") }
        return value.boolValue
    }
    static func set(_ job: Job) throws -> Any {
        guard let next = job.data["on"] as? Bool else { throw Trouble("failed:on") }
        // 马上生效，再写进设置，重启以后也一样
        _ = withKeyboard { IOHIDSetCFTypeParameter($0, kIOHIDFKeyModeKey as CFString, (next ? 1 : 0) as CFNumber) }
        guard try now() == next else { throw Trouble("failed:fnRefused") }
        CFPreferencesSetValue("com.apple.keyboard.fnState" as CFString, next as CFBoolean, kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost)
        CFPreferencesSynchronize(kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost)
        DistributedNotificationCenter.default().postNotificationName(.init("com.apple.keyboard.fnstatedidchange"), object: nil, userInfo: ["state": next], deliverImmediately: true)
        return next
    }
}
