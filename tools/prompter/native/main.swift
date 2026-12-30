import AVFoundation
import AppKit

/// 大窗口要知道的：稿子是哪种语言、识别包在不在、麦克风许没许。只问，不下载，不弹权限。
func ready(_ language: String, _ text: String) async -> [String: Any] {
    let id = language.isEmpty ? spoken(text) : language
    let mic = AVCaptureDevice.authorizationStatus(for: .audio)
    let have = await pack(id)
    return ["language": id, "name": languageName(id), "pack": have == .ready ? "ready" : have == .download ? "download" : "none", "mic": mic == .authorized ? "yes" : mic == .notDetermined ? "ask" : "no"]
}
let words = Array(CommandLine.arguments.dropFirst())
switch words.first {
case "check":
    let wrong = check()
    if !wrong.isEmpty { give(up: wrong.joined(separator: "\n")) }
    tell(true)
    exit(0)
case "faces":
    do { try faces(words[1]) } catch { give(up: explain(error)) }
    exit(0)
case "languages": Task { tell(await hearable()); exit(0) }; dispatchMain()
case "mics": tell(Mic.list); exit(0)
case "ready": Task { tell(await ready(words.count > 1 ? words[1] : "", String(decoding: given(), as: UTF8.self))); exit(0) }; dispatchMain()
// 用户刚选了跟读，这时才问系统要麦克风
case "allow": AVCaptureDevice.requestAccess(for: .audio) { tell($0); exit(0) }; dispatchMain()
case "settings": openMicSettings(); tell(true); exit(0)
// 用户点了下载。一行一个进度，下好了就退出
case "fetch":
    Task {
        do {
            let ears = Ears(words[1]) { _, _ in }
            try await ears.start { tell(["at": $0]) }
            ears.cancel()
            exit(0)
        } catch { give(up: explain(error)) }
    }
    dispatchMain()
default: break
}
let prompt = Prompt()
listen { message in
    switch message["do"] as? String {
    case "open": prompt.open(message)
    case "set": prompt.change(message)
    case "pause": prompt.pause()
    case "faster": prompt.faster(1.1)
    case "slower": prompt.faster(1 / 1.1)
    case "back": prompt.back()
    case "follow": prompt.toggle()
    default: exit(0)
    }
}
stay()
