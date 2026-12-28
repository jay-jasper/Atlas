import AppKit

/// 系统决定亮不亮橙点、绿点时写的日志：谁在用麦克风、摄像头、录屏、定位。
let kinds = ["mic": "mic", "cam": "cam", "scr": "scr", "loc": "loc", "aud": "scr"]
func read(_ message: String) -> [[String: String]]? {
    guard message.hasPrefix("Active activity attributions changed to "), let from = message.firstIndex(of: "[") else { return nil }
    guard let list = try? JSONSerialization.jsonObject(with: Data(message[from...].utf8)) as? [String] else { return nil }
    return list.compactMap { one in
        let parts = one.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2, let kind = kinds[parts[0]] else { return nil }
        return ["kind": kind, "id": parts[1], "name": name(parts[1])]
    }
}
func name(_ id: String) -> String { NSWorkspace.shared.urlForApplication(withBundleIdentifier: id).map(appTitle) ?? id }
if CommandLine.arguments.dropFirst().first == "check" {
    tell([read("Active activity attributions changed to [\"mic:com.apple.finder\", \"cam:a.b\", \"zzz:c\"]") ?? [], read("Active activity attributions changed to []") ?? [["bad": ""]], read("other") == nil])
    exit(0)
}
let log = Process()
log.executableURL = URL(fileURLWithPath: "/usr/bin/log")
log.arguments = ["stream", "--style", "ndjson", "--predicate", "subsystem == \"com.apple.controlcenter\" AND category == \"sensor-indicators\" AND eventMessage BEGINSWITH \"Active activity\""]
let pipe = Pipe()
log.standardOutput = pipe
log.standardError = FileHandle.nullDevice
log.terminationHandler = { _ in give(up: say("系统日志读不了，看不到谁在用。只有管理员账号能读", "Can’t read the system log, so usage can’t be seen. Only admin accounts can")) }
onLeave { log.terminationHandler = nil; log.terminate() }
do { try log.run() } catch { give(up: explain(error)) }
Thread.detachNewThread {
    var rest = Data()
    while case let part = pipe.fileHandleForReading.availableData, !part.isEmpty {
        rest.append(part)
        while let end = rest.firstIndex(of: 10) {
            let line = rest[rest.startIndex..<end]
            rest = Data(rest[(end + 1)...])
            if let d = try? JSONSerialization.jsonObject(with: line) as? [String: Any], let now = (d["eventMessage"] as? String).flatMap(read) { tell(["now": now]) }
        }
    }
}
listen { _ in }
stay()
