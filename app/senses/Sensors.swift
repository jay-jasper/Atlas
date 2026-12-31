// 谁在用麦克风、摄像头、录屏、定位：读系统决定亮不亮橙点绿点时写的日志。
import AppKit

private let kinds = ["mic": "microphone", "cam": "camera", "scr": "screen", "loc": "location", "aud": "screen"]
func using(_ message: String) -> [[String: String]]? {
    guard message.hasPrefix("Active activity attributions changed to "), let from = message.firstIndex(of: "[") else { return nil }
    guard let list = try? JSONSerialization.jsonObject(with: Data(message[from...].utf8)) as? [String] else { return nil }
    return list.compactMap { one in
        let parts = one.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2, let kind = kinds[parts[0]] else { return nil }
        return ["kind": kind, "id": parts[1], "name": NSWorkspace.shared.urlForApplication(withBundleIdentifier: parts[1]).map(appTitle) ?? parts[1]]
    }
}
let sensorChanges = Source { source in
    let (log, pipe) = (Process(), Pipe())
    log.executableURL = URL(fileURLWithPath: "/usr/bin/log")
    log.arguments = ["stream", "--style", "ndjson", "--predicate", "subsystem == \"com.apple.controlcenter\" AND category == \"sensor-indicators\" AND eventMessage BEGINSWITH \"Active activity\""]
    (log.standardOutput, log.standardError) = (pipe, FileHandle.nullDevice)
    // 只有管理员账号能读
    log.terminationHandler = { _ in DispatchQueue.main.async { source.fail("denied:log") } }
    try log.run()
    Thread.detachNewThread {
        eachLine(pipe.fileHandleForReading) { line in
            if let d = try? JSONSerialization.jsonObject(with: line) as? [String: Any], let now = (d["eventMessage"] as? String).flatMap(using) { DispatchQueue.main.async { source.say(now) } }
        }
    }
    return { log.terminationHandler = nil; log.terminate() }
}
