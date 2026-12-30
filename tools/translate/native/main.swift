import AppKit
import Foundation

/// 拖进来的文字文件。太大的、不是文字的是空的。
func read(_ path: String) throws -> Any {
    let url = URL(fileURLWithPath: path)
    guard size(url) <= 2_000_000, let data = try? Data(contentsOf: url), !data.contains(0) || data.starts(with: [0xFF, 0xFE]) || data.starts(with: [0xFE, 0xFF]) else { return NSNull() }
    let chinese = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue)))
    let wide = data.starts(with: [0xFF, 0xFE]) || data.starts(with: [0xFE, 0xFF])
    return (wide ? String(data: data, encoding: .utf16) : String(data: data, encoding: .utf8) ?? String(data: data, encoding: chinese)) ?? NSNull()
}
func pack(_ way: (from: String?, to: String)) -> [String: Any] { ["from": way.from ?? "", "to": way.to] }

switch CommandLine.arguments.dropFirst().first {
case "go":
    // 第一行是要翻什么，里面有密钥，不放在参数里。先说方向，再翻好一段说一段；对方关了就停
    var started = false
    listen { d in
        guard !started else { return }
        started = true
        let (from, to) = way(d)
        tell(pack((from, to)))
        Task { @MainActor in
            do {
                let texts = d["texts"] as? [String] ?? []
                if d["engine"] as? String == "system" {
                    try await stream(texts, from: from, to: to, download: d["download"] as? Bool ?? false) { tell(["n": $0, "text": $1]) }
                } else {
                    let ask = Ask(text: texts.first ?? "", to: to, key: d["key"] as? String ?? "", from: d["from"] as? String, context: d["context"] as? String ?? "")
                    tell(["n": 0, "text": try await go(ask) { tell(["wait": $0]) }])
                }
            } catch { tell(["why": whyOf(error), "text": explain(error)]) }
            exit(0)
        }
    }
    stay()
case "way": once(["way": { _ in pack(way((try? JSONSerialization.jsonObject(with: given()) as? [String: Any]) ?? [:])) }])
case "check": check()
default: once(["read": { try read($0.first ?? "") }])
}
