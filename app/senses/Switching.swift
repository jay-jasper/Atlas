// 系统的开关：深色、静音、Wi-Fi、桌面图标……读和改都在 `tools/shared/switches`。
import AppKit

/// 一次只读、只改一个：几个工具同时来也不会撞上。
private let switching = DispatchQueue(label: "switches", qos: .userInitiated)

/// 这台电脑上没有的不列。
func allSwitches(_ job: Job) -> Any {
    switching.sync { switches.compactMap { one in one.read().map { ["id": one.id, "name": job.words(one.zh, one.en), "on": $0] as [String: Any] } } }
}
/// 不写 `on` 就换成相反的。返回改完以后真实的状态。
func setSwitch(_ job: Job) throws -> Any {
    let id = try job.text("id")
    guard let found = switches.first(where: { $0.id == id }) else { throw Trouble("gone:\(id)") }
    let name = job.words(found.zh, found.en)
    return try switching.sync {
        guard let now = found.read() else { throw Trouble("failed:switchUnread \(name)") }
        do { return ["name": name, "on": try change(found, to: job.data["on"] as? Bool ?? !now)] as [String: Any] } catch { throw Trouble("failed:switchStuck \(name)") }
    }
}
