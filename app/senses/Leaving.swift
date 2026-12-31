// 锁屏、睡眠、关显示器、屏保、注销、重启、关机，和清空废纸篓。
import AppKit

func lockScreen() throws {
    // 苹果没有公开的锁屏接口，登录窗口自己用的就是它
    guard let library = dlopen("/System/Library/PrivateFrameworks/login.framework/Versions/Current/login", RTLD_LAZY), let found = dlsym(library, "SACLockScreenImmediate") else { throw Trouble("failed:lock") }
    _ = unsafeBitCast(found, to: (@convention(c) () -> Int32).self)()
}
/// 请访达、System Events 做一件事。另开一个 `osascript`：清废纸篓可能要几分钟，AppleScript 又只能在主线程上跑，会让别的活都等着。
@discardableResult
func request(_ app: String, _ what: String) throws -> String {
    let done = try run("/usr/bin/osascript", ["-e", "with timeout of 3600 seconds\ntell application \"\(app)\" to \(what)\nend timeout"])
    guard done.code == 0 else { throw Trouble(refusal(done.err)) }
    return done.out.trimmingCharacters(in: .whitespacesAndNewlines)
}
/// `osascript` 的报错写成代号。
func refusal(_ said: String) -> String {
    said.contains("(-1743)") ? "denied:automation" : said.contains("(-128)") ? "failed:canceled" : "failed:\(said.trimmingCharacters(in: .whitespacesAndNewlines))"
}
func trashCount() throws -> Any { Int(try request("Finder", "count items of trash")) ?? 0 }
