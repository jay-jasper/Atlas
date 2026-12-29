import AppKit

/// 一直开着，管角上的卡片。工具每行给一条：放一张，或者找回刚才那张。没有卡片了自己退出。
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
