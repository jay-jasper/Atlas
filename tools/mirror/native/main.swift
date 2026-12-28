import AVFoundation
import AppKit

if CommandLine.arguments.dropFirst().first == "cameras" { tell(cameras().map { ["id": $0.uniqueID, "name": $0.localizedName] }); exit(0) }
var mirror: CameraWindow?
listen { message in
    needDevice(.video) { problem in
        if let problem { give(up: problem.text) }
        mirror?.closed = {}
        mirror?.close()
        do {
            mirror = try CameraWindow(id: message["camera"] as? String, round: message["round"] as? Bool ?? true, size: message["size"] as? Double ?? 260)
            mirror?.closed = { exit(0) }
            // 拿到键盘，Esc 才关得掉
            mirror?.window.makeKey()
        } catch { give(up: explain(error)) }
    }
}
stay()
