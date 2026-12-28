import Foundation

let home = FileManager.default.homeDirectoryForCurrentUser
let shell = ProcessInfo.processInfo.environment["SHELL"] ?? String(cString: getpwuid(getuid()).pointee.pw_shell)
let bash = shell.hasSuffix("bash")
/// 我们只写这个文件里自己那一段。
let file = home.appendingPathComponent(bash ? ".bash_profile" : ".zshrc").resolvingSymlinksInPath()
let (open, close) = ("# >>> Atlas >>>", "# <<< Atlas <<<")
struct Edits: Codable { var set: [String: String] = [:], unset: [String] = [], front: [String] = [], back: [String] = [], drop: [String] = [] }

func whole() throws -> String {
    guard FileManager.default.fileExists(atPath: file.path) else { return "" }
    guard let text = String(data: try Data(contentsOf: file), encoding: .utf8) else { throw Problem("\(file.lastPathComponent) 不是 UTF-8 编码，没敢动", "\(file.lastPathComponent) isn’t UTF-8, so it was left alone") }
    return text
}
func split(_ text: String) throws -> (before: String, mine: Edits, after: String) {
    guard let a = text.range(of: open + "\n") else { return (text, Edits(), "") }
    guard let b = text.range(of: close, range: a.upperBound..<text.endIndex) else { throw Problem("\(file.lastPathComponent) 里 Atlas 那段的结尾不见了，没敢动", "The end of the Atlas section in \(file.lastPathComponent) is missing, so it was left alone") }
    // 第一行是给自己看的数据
    let line = text[a.upperBound..<b.lowerBound].split(separator: "\n").first { $0.hasPrefix("# {") }
    guard let line, let mine = try? JSONDecoder().decode(Edits.self, from: Data(line.dropFirst(2).utf8)) else { throw Problem("\(file.lastPathComponent) 里 Atlas 那段被改过，看不懂了，没敢动", "The Atlas section in \(file.lastPathComponent) was edited and can’t be read, so it was left alone") }
    var end = b.upperBound
    if end < text.endIndex, text[end] == "\n" { end = text.index(after: end) }
    return (String(text[..<a.lowerBound]), mine, String(text[end...]))
}
func section(_ e: Edits) throws -> String {
    if e.set.isEmpty, e.unset.isEmpty, e.front.isEmpty, e.back.isEmpty, e.drop.isEmpty { return "" }
    let coder = JSONEncoder()
    coder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    var out = [open, "# " + String(decoding: try coder.encode(e), as: UTF8.self)]
    // 不用外部命令，两种 shell 都认
    for one in e.drop { out.append("PATH=\":$PATH:\"; while case \"$PATH\" in *:\(quoted(one)):*) true;; *) false;; esac; do PATH=\"${PATH%%:\(quoted(one)):*}:${PATH#*:\(quoted(one)):}\"; done; PATH=\"${PATH#:}\"; PATH=\"${PATH%:}\"") }
    if !e.front.isEmpty { out.append("PATH=" + e.front.map(quoted).joined(separator: ":") + ":\"$PATH\"") }
    if !e.back.isEmpty { out.append("PATH=\"$PATH\":" + e.back.map(quoted).joined(separator: ":")) }
    if !(e.drop + e.front + e.back).isEmpty { out.append("export PATH") }
    for (name, value) in e.set.sorted(by: { $0.key < $1.key }) { out.append("export \(name)=\(quoted(value))") }
    for name in e.unset.sorted() { out.append("unset \(name)") }
    return (out + [close]).joined(separator: "\n") + "\n"
}
/// 新开一个终端会有的变量。`text` 是还没存的写法，先试一遍。
func ask(_ extra: String = "") throws -> [String: String] {
    let mark = "ATLAS-\(UUID().uuidString)"
    let process = Process()
    process.executableURL = URL(fileURLWithPath: shell)
    process.arguments = ["-l", "-i", "-c", extra + "\nprintf '%s' '\(mark)'; /usr/bin/env -0; printf '%s' '\(mark)'"]
    process.environment = ["HOME": home.path, "USER": NSUserName(), "LOGNAME": NSUserName(), "SHELL": shell, "TERM": "dumb", "PATH": "/usr/bin:/bin:/usr/sbin:/sbin"]
    let pipe = Pipe()
    (process.standardOutput, process.standardError, process.standardInput) = (pipe, FileHandle.nullDevice, FileHandle.nullDevice)
    try process.run()
    let late = DispatchWorkItem { process.terminate(); kill(process.processIdentifier, SIGKILL) }
    DispatchQueue.global().asyncAfter(deadline: .now() + 15, execute: late)
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    late.cancel()
    let parts = String(decoding: data, as: UTF8.self).components(separatedBy: mark)
    guard parts.count >= 3 else { throw Problem("终端的启动文件跑不完，读不到变量。先在终端里看看有没有报错", "Your shell’s startup files didn’t finish, so variables can’t be read. Check for errors in Terminal") }
    var out: [String: String] = [:]
    for one in parts[1].split(separator: "\0") { if let at = one.firstIndex(of: "=") { out[String(one[..<at])] = String(one[one.index(after: at)...]) } }
    return out
}
/// 哪个文件的第几行写了它。
func origins() -> [String: String] {
    var out: [String: String] = [:]
    let names = bash ? [".profile", ".bash_profile", ".bashrc"] : [".zshenv", ".zprofile", ".zshrc", ".zlogin"]
    guard let find = try? NSRegularExpression(pattern: "^\\s*(?:export|typeset -x|declare -x)\\s+([A-Za-z_][A-Za-z0-9_]*)=") else { return out }
    for name in names {
        guard let text = try? String(contentsOf: home.appendingPathComponent(name), encoding: .utf8) else { continue }
        var inside = false
        for (n, line) in text.components(separatedBy: "\n").enumerated() {
            if line == open { inside = true } else if line == close { inside = false }
            if let m = find.firstMatch(in: line, range: NSRange(line.startIndex..., in: line)), let r = Range(m.range(at: 1), in: line) { out[String(line[r])] = inside ? "Atlas" : "~/\(name):\(n + 1)" }
        }
    }
    return out
}
let quiet: Set<String> = ["_", "SHLVL", "PWD", "OLDPWD", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "PATH"]
once([
    "read": { _ in
        let (now, mine, from) = (try ask(), try split(whole()).mine, origins())
        let path = (now["PATH"] ?? "").split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        var seen = Set<String>()
        return [
            "file": "~/\(file.lastPathComponent)", "unset": mine.unset, "drop": mine.drop,
            "vars": now.filter { !quiet.contains($0.key) }.sorted { $0.key < $1.key }.map { ["name": $0.key, "value": $0.value, "from": from[$0.key] ?? "", "mine": mine.set[$0.key] != nil] as [String: Any] },
            "path": path.map { dir in ["dir": dir, "there": FileManager.default.fileExists(atPath: dir), "twice": !seen.insert(dir).inserted, "mine": mine.front.contains(dir) || mine.back.contains(dir)] as [String: Any] },
        ] as [String: Any]
    },
    // 一次改一件：{set:{name,value}} {unset:name} {revert:name} {front:dir} {back:dir} {drop:dir}
    "edit": { _ in
        guard let d = try JSONSerialization.jsonObject(with: given()) as? [String: Any] else { throw Problem("没有给内容", "Nothing to change") }
        let text = try whole()
        var (before, mine, after) = try split(text)
        if let one = d["set"] as? [String: String], let name = one["name"], let value = one["value"] {
            guard name.range(of: "^[A-Za-z_][A-Za-z0-9_]*$", options: .regularExpression) != nil else { throw Problem("名字只能用字母、数字和下划线，不能用数字开头", "Names use letters, digits and underscores, and can’t start with a digit") }
            guard name != "PATH" else { throw Problem("PATH 要一条一条改", "Edit PATH one folder at a time") }
            mine.set[name] = value
            mine.unset.removeAll { $0 == name }
        }
        if let name = d["unset"] as? String { mine.set[name] = nil; if origins()[name] != "Atlas" || !mine.unset.contains(name) { mine.unset = Array(Set(mine.unset + [name])) } }
        if let name = d["revert"] as? String { mine.set[name] = nil; mine.unset.removeAll { $0 == name } }
        for (key, there) in [("front", \Edits.front), ("back", \Edits.back)] {
            guard var dir = d[key] as? String else { continue }
            if dir.hasPrefix("~") { dir = home.path + dir.dropFirst() }
            guard dir.hasPrefix("/"), !dir.contains(":"), !dir.contains("\n") else { throw Problem("要写完整的文件夹位置，不能带冒号", "Write a full folder path without colons") }
            mine.front.removeAll { $0 == dir }
            mine.back.removeAll { $0 == dir }
            mine.drop.removeAll { $0 == dir }
            mine[keyPath: there].insert(dir, at: 0)
        }
        if let dir = d["drop"] as? String {
            let own = mine.front.contains(dir) || mine.back.contains(dir)
            mine.front.removeAll { $0 == dir }
            mine.back.removeAll { $0 == dir }
            if !own { mine.drop = Array(Set(mine.drop + [dir])).sorted() }
        }
        if let dir = d["keep"] as? String { mine.drop.removeAll { $0 == dir } }
        let made = try section(mine)
        // 先试一遍，不能把终端弄坏
        if !made.isEmpty { _ = try ask(made) }
        if !before.isEmpty, !before.hasSuffix("\n") { before += "\n" }
        let next = before + made + after
        guard next != text else { return true }
        if !text.isEmpty {
            let backups = dataFolder.appendingPathComponent("backups")
            try FileManager.default.createDirectory(at: backups, withIntermediateDirectories: true)
            try Data(text.utf8).write(to: backups.appendingPathComponent("\(file.lastPathComponent) \(Int(Date().timeIntervalSince1970)).txt"))
            let old = try FileManager.default.contentsOfDirectory(at: backups, includingPropertiesForKeys: nil).sorted { $0.lastPathComponent > $1.lastPathComponent }
            old.dropFirst(20).forEach { try? FileManager.default.removeItem(at: $0) }
        }
        let mode = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.posixPermissions]
        try Data(next.utf8).write(to: file, options: .atomic)
        if let mode { try? FileManager.default.setAttributes([.posixPermissions: mode], ofItemAtPath: file.path) }
        return true
    },
    // 自检：不碰真文件，只看写出来的那段跑起来对不对
    "check": { _ in
        let edits = Edits(set: ["A_B": "it's $HOME \"x\""], unset: ["LANG"], front: ["/a b"], back: ["/z"], drop: ["/usr/bin", "/none"])
        let text = "one\n" + (try section(edits)) + "two\n"
        let parts = try split(text)
        var out: [String: Any] = ["split": parts.before == "one\n" && parts.after == "two\n" && parts.mine.set == edits.set, "gone": try section(Edits()) == ""]
        for name in ["/bin/zsh", "/bin/bash", "/bin/sh"] { out[name] = try must(name, ["-c", "PATH=/usr/bin:/bin:/usr/bin:/opt/usr/bin\n" + (try section(edits)) + "echo \"$PATH|$A_B|${LANG-none}\""]) }
        return out
    },
])
