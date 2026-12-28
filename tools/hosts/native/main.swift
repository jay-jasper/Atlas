import Foundation

let place = URL(fileURLWithPath: "/etc/hosts")
let (open, close) = ("# >>> Atlas：下面由 Atlas 管理，关掉方案会删掉 >>>", "# <<< Atlas <<<")
func read(_ url: URL) throws -> String {
    guard let text = String(data: try Data(contentsOf: url), encoding: .utf8) else { throw Problem("Hosts 文件不是 UTF-8 编码，没敢动", "The hosts file isn’t UTF-8, so it was left alone") }
    return text
}
/// 拿掉我们自己那段，剩下的一个字节都不变。
func base(_ text: String) throws -> String {
    guard let a = text.range(of: open) else { return text }
    guard let b = text.range(of: close, range: a.upperBound..<text.endIndex) else { throw Problem("Hosts 里 Atlas 那段的结尾不见了。手动看一下 /etc/hosts", "The end of the Atlas section in the hosts file is missing. Check /etc/hosts by hand") }
    var (from, to) = (a.lowerBound, b.upperBound)
    if to < text.endIndex, text[to] == "\n" { to = text.index(after: to) }
    // 写的时候前面加过一个空行
    if from > text.startIndex, text[..<from].hasSuffix("\n\n") { from = text.index(before: from) }
    return String(text[..<from]) + String(text[to...])
}
func with(_ base: String, _ parts: [(name: String, text: String)]) -> String {
    guard !parts.isEmpty else { return base }
    let body = parts.map { "# \($0.name.replacingOccurrences(of: "\n", with: " "))\n" + $0.text.trimmingCharacters(in: .newlines) }.joined(separator: "\n\n")
    return base + (base.hasSuffix("\n") || base.isEmpty ? "" : "\n") + "\n" + open + "\n" + body + "\n" + close + "\n"
}
/// 哪几行写得不对。
func wrong(_ text: String) -> [Int] {
    text.components(separatedBy: "\n").enumerated().compactMap { n, line in
        let words = (line.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first ?? "").split(whereSeparator: \.isWhitespace).map(String.init)
        guard let ip = words.first else { return nil }
        var (a, b) = (in_addr(), in6_addr())
        let good = inet_pton(AF_INET, ip, &a) == 1 || inet_pton(AF_INET6, String(ip.split(separator: "%")[0]), &b) == 1
        return good && words.count > 1 && words.dropFirst().allSatisfy({ $0.allSatisfy { $0.isLetter || $0.isNumber || "-._".contains($0) } }) ? nil : n + 1
    }
}
let backups = dataFolder.appendingPathComponent("backups")
func list() -> [URL] { ((try? FileManager.default.contentsOfDirectory(at: backups, includingPropertiesForKeys: nil)) ?? []).filter { $0.pathExtension == "txt" }.sorted { $0.lastPathComponent > $1.lastPathComponent } }
/// 先备份，再整个换掉，最后读回来对一遍。
func write(_ text: String) throws {
    let now = try Data(contentsOf: place)
    if now == Data(text.utf8) { return }
    try FileManager.default.createDirectory(at: backups, withIntermediateDirectories: true)
    let name = DateFormatter()
    (name.locale, name.dateFormat) = (Locale(identifier: "en_US_POSIX"), "yyyy-MM-dd HH.mm.ss")
    try now.write(to: backups.appendingPathComponent(name.string(from: Date()) + ".txt"))
    // 十五天前的不留，至少留三份
    for old in list().dropFirst(3) where (name.date(from: old.deletingPathExtension().lastPathComponent) ?? Date()) < Date().addingTimeInterval(-15 * 86400) { try? FileManager.default.removeItem(at: old) }
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-hosts-\(UUID().uuidString)")
    try Data(text.utf8).write(to: file)
    defer { try? FileManager.default.removeItem(at: file) }
    // 用 cat 写进去，文件的主人和权限不变
    try asAdmin("/bin/cat \(quoted(file.path)) > /etc/hosts && /usr/bin/dscacheutil -flushcache; /usr/bin/killall -HUP mDNSResponder; true", why: say("Atlas 要改 Hosts 文件", "Atlas wants to change the hosts file"))
    guard try Data(contentsOf: place) == Data(text.utf8) else { throw Problem("没有写进去。原来的备份在 \(backups.path)", "It wasn’t written. A backup is in \(backups.path)") }
}
once([
    "read": { _ in let text = try read(place); return ["base": try base(text), "all": text, "backups": list().map { $0.deletingPathExtension().lastPathComponent }] },
    "wrong": { _ in wrong(String(decoding: given(), as: UTF8.self)) },
    // {base?, plans: [{name, text}]}
    "apply": { _ in
        guard let d = try JSONSerialization.jsonObject(with: given()) as? [String: Any], let plans = d["plans"] as? [[String: String]] else { throw Problem("没有给内容", "Nothing to write") }
        try write(with(try d["base"] as? String ?? base(read(place)), plans.map { ($0["name"] ?? "", $0["text"] ?? "") }))
        return true
    },
    "restore": { args in
        guard let found = list().first(where: { $0.deletingPathExtension().lastPathComponent == args.first }) else { throw Problem("没有这份备份", "No such backup") }
        try write(try read(found))
        return true
    },
    "check": { _ in
        let old = "127.0.0.1\tlocalhost\r\n# 注释\n::1  localhost"
        let made = with(old, [("开发", "127.0.0.1 a.test\n"), ("二", "10.0.0.1 b.test")])
        let again = with(try base(made), [("三", "1.1.1.1 c.test")])
        return [try base(made) == old + "\n", try base(again) == old + "\n", with(old, []) == old, wrong("127.0.0.1 a b\n# x\n\n999.1.1.1 c\n1.1.1.1\n::1 d # e"), made]
    },
])
