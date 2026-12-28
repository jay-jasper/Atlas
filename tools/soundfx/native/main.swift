import AppKit
import AudioToolbox

let folder = "/System/Library/Sounds"
/// 开着专注模式没有。系统不给普通程序说，Atlas 有"完全磁盘访问"时才读得到；读不到是 nil。
func focused() -> Bool? {
    let file = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/DoNotDisturb/DB/Assertions.json")
    guard let data = try? Data(contentsOf: file), let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    return (all["data"] as? [[String: Any]] ?? []).contains { !($0["storeAssertionRecords"] as? [Any] ?? []).isEmpty }
}
once([
    "names": { _ in try FileManager.default.contentsOfDirectory(atPath: folder).filter { $0.hasSuffix(".aiff") }.map { String($0.dropLast(5)) }.sorted() },
    "focus": { _ in focused().map { $0 as Any } ?? NSNull() },
    // 名字、专注时是不是不响
    "play": { args in
        if args.count > 1, args[1] == "quiet", focused() == true { return false }
        // 用系统放提示音的办法：音量、从哪个设备出来都跟着"系统设置 › 声音"
        var id = SystemSoundID(kSystemSoundID_UserPreferredAlert)
        if args[0] != "system" {
            guard !args[0].contains("/"), AudioServicesCreateSystemSoundID(URL(fileURLWithPath: "\(folder)/\(args[0]).aiff") as CFURL, &id) == noErr else { throw Problem("没有这个声音", "That sound doesn’t exist") }
        }
        let done = DispatchSemaphore(value: 0)
        AudioServicesPlaySystemSoundWithCompletion(id) { done.signal() }
        _ = done.wait(timeout: .now() + 5)
        return true
    },
])
