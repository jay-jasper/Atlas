// 系统的提示音，和专注模式开没开。
import AppKit
import AudioToolbox

private let folder = "/System/Library/Sounds"
func soundNames() throws -> Any { try FileManager.default.contentsOfDirectory(atPath: folder).filter { $0.hasSuffix(".aiff") }.map { String($0.dropLast(5)) }.sorted() }
/// 系统不给普通程序说，Atlas 有“完全磁盘访问”时才读得到；读不到是 `nil`。
func focused() -> Bool? {
    let file = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/DoNotDisturb/DB/Assertions.json")
    guard let data = try? Data(contentsOf: file), let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    return (all["data"] as? [[String: Any]] ?? []).contains { !($0["storeAssertionRecords"] as? [Any] ?? []).isEmpty }
}
/// 用系统放提示音的办法：音量、从哪个设备出来都跟着“系统设置 › 声音”。
func playSound(_ job: Job) throws -> Any {
    let name = try job.text("name")
    if job.data["quiet"] as? Bool == true, focused() == true { return false }
    var id = SystemSoundID(kSystemSoundID_UserPreferredAlert)
    if name != "system" {
        guard !name.contains("/"), AudioServicesCreateSystemSoundID(URL(fileURLWithPath: "\(folder)/\(name).aiff") as CFURL, &id) == noErr else { throw Trouble("gone:\(name)") }
    }
    let done = DispatchSemaphore(value: 0)
    AudioServicesPlaySystemSoundWithCompletion(id) { done.signal() }
    _ = done.wait(timeout: .now() + 5)
    if name != "system" { AudioServicesDisposeSystemSoundID(id) }
    return true
}
