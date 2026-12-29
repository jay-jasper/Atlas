// 截完的图放哪：留在库里，还是只用一下。
import AppKit

/// 返回交给下一步的文件；滚动截图会自己重拍，不用。
/// 去打码的，没打码的原图不能留在库里；改已有的图时原来那张还在，点了保存才多存一张。
func settle(_ to: String, _ image: CGImage, _ scale: CGFloat, mode: String, keeping: Bool) throws -> (url: URL, kept: Bool)? {
    if to == "w" { return nil }
    let keep = to == "s" || keeping && to != "x" && mode != "edit"
    return (try keep ? keepShot(image, scale: scale) : passShot(image, scale: scale), keep)
}

/// 没存进用户选的文件夹。比路径，不比网址：文件夹的网址末尾有没有斜杠要看它在不在。
func isAstray(_ url: URL) -> Bool { url.deletingLastPathComponent().standardizedFileURL.path != shotFolder.standardizedFileURL.path }
/// 照用户的设置存。
func follow(_ options: [String: Any]) {
    if let folder = options["folder"] as? String {
        shareFolder(folder)
        shotFolder = folder.isEmpty ? usualFolder : URL(fileURLWithPath: folder)
    }
    if let type = options["type"] as? String, formats[type] != nil { shotType = type }
    if let name = options["name"] as? String { shotName = name }
}

/// 一直开着，管角上的卡片。工具每行给一条：放一张，或者找回刚才那张。
func stayWithCards() -> Never {
    let cards = Cards { key, shot in tell(["act": key, "file": shot.file.path, "frame": shot.frame]) }
    listen { message in
        follow(message)
        cards.corner = message["corner"] as? String ?? cards.corner
        cards.seconds = message["seconds"] as? Double ?? cards.seconds
        cards.buttons = message["buttons"] as? String ?? cards.buttons
        do {
            if let file = message["add"] as? String {
                try cards.add(CardShot(file: URL(fileURLWithPath: file), kept: message["kept"] as? Bool ?? false, frame: message["frame"] as? [Double] ?? [], said: message["said"] as? String ?? ""))
            } else { try cards.back() }
        } catch { tell(["problem": explain(error)]); cards.leaveSoon() }
    }
    stay()
}
