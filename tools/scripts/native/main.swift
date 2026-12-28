import AppKit
import CryptoKit

let kinds = ["sh", "bash", "zsh", "fish", "py", "rb", "js", "mjs", "ts", "pl", "php", "swift", "applescript", "scpt", "lua", "command"]
let mine: URL = {
    let folder = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(say("Atlas 脚本", "Atlas Scripts"))
    return folder
}()
func hash(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
func read(_ path: String) throws -> Data {
    let url = URL(fileURLWithPath: path).resolvingSymlinksInPath()
    guard let data = try? Data(contentsOf: url), data.count < 2_000_000 else { throw Problem("读不了 \(url.lastPathComponent)", "Couldn’t read \(url.lastPathComponent)") }
    return data
}
/// 第一行写了用什么跑就用它，没写就看扩展名。
func runner(_ path: String, _ text: String) throws -> [String] {
    if text.hasPrefix("#!") {
        let line = text.prefix { $0 != "\n" && $0 != "\r\n" }.dropFirst(2).trimmingCharacters(in: .whitespaces)
        let parts = line.split(separator: " ").map(String.init)
        guard let first = parts.first else { throw Problem("第一行写得不对", "The first line is malformed") }
        return parts.first == "/usr/bin/env" || FileManager.default.isExecutableFile(atPath: first) ? parts + [path] : ["/usr/bin/env", (first as NSString).lastPathComponent] + parts.dropFirst() + [path]
    }
    let env = ["bash": "bash", "sh": "zsh", "zsh": "zsh", "command": "zsh", "fish": "fish", "py": "python3", "rb": "ruby", "js": "node", "mjs": "node", "ts": "deno", "pl": "perl", "php": "php", "swift": "swift", "applescript": "osascript", "scpt": "osascript", "lua": "lua"]
    guard let name = env[(path as NSString).pathExtension.lowercased()] else { throw Problem("不知道用什么跑它。第一行写上 #!/bin/zsh 这样的", "Don’t know how to run it. Start the file with a line like #!/bin/zsh") }
    return ["/usr/bin/env", name] + (name == "deno" ? ["run"] : []) + [path]
}
var child: Process?
/// {path, hash, arguments, folder, text, files}
func start(_ d: [String: Any]) {
    let path = d["path"] as? String ?? ""
    do {
        let data = try read(path)
        // 用户看过的是哪一版就只跑哪一版
        guard hash(data) == d["hash"] as? String else { throw Problem("脚本刚被改过，再看一眼再运行", "The script just changed. Review it before running") }
        let line = try runner(path, String(decoding: data.prefix(4096), as: UTF8.self))
        let process = Process()
        process.executableURL = URL(fileURLWithPath: line[0])
        process.arguments = Array(line.dropFirst()) + (d["arguments"] as? [String] ?? [])
        let folder = (d["folder"] as? String ?? "") as NSString
        process.currentDirectoryURL = folder.length > 0 ? URL(fileURLWithPath: folder.expandingTildeInPath, relativeTo: URL(fileURLWithPath: path).deletingLastPathComponent()) : URL(fileURLWithPath: path).deletingLastPathComponent()
        let text = d["text"] as? String ?? ""
        let home = NSHomeDirectory()
        process.environment = ProcessInfo.processInfo.environment.filter { $0.key != "ATLAS_DATA" }.merging([
            "PATH": "/opt/homebrew/bin:/usr/local/bin:\(home)/.local/bin:\(home)/bin:\(home)/.cargo/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            "ATLAS_SELECTION": text, "ATLAS_FILES": (d["files"] as? [String] ?? []).joined(separator: "\n"), "RAYCAST": "0", "LANG": ProcessInfo.processInfo.environment["LANG"] ?? "zh_CN.UTF-8",
        ]) { $1 }
        let (out, err, into) = (Pipe(), Pipe(), Pipe())
        (process.standardOutput, process.standardError, process.standardInput) = (out, err, into)
        try process.run()
        child = process
        let feed = into.fileHandleForWriting
        signal(SIGPIPE, SIG_IGN)
        // 选中的文字也从标准输入给它；它不读也没关系
        DispatchQueue.global().async { try? feed.write(contentsOf: Data(text.utf8)); try? feed.close() }
        let group = DispatchGroup()
        for (pipe, key) in [(out, "out"), (err, "err")] {
            DispatchQueue.global().async(group: group) {
                var rest = Data()
                while true {
                    let part = pipe.fileHandleForReading.availableData
                    rest.append(part)
                    // 汉字可能正好断在中间，留到下一段
                    var end = rest.count
                    if !part.isEmpty { while end > 0, end > rest.count - 4, String(data: rest.prefix(end), encoding: .utf8) == nil { end -= 1 }; if end == 0 || String(data: rest.prefix(end), encoding: .utf8) == nil { end = rest.count } }
                    if end > 0 { tell([key: String(decoding: rest.prefix(end), as: UTF8.self)]); rest = Data(rest.dropFirst(end)) }
                    if part.isEmpty { break }
                }
            }
        }
        group.notify(queue: .main) { process.waitUntilExit(); tell(["done": process.terminationReason == .exit ? Int(process.terminationStatus) : -1]); exit(0) }
    } catch { tell(["problem": explain(error)]); exit(0) }
}
if CommandLine.arguments.dropFirst().first == "run" {
    // 用户按了停：连它开的一起停
    let source = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    signal(SIGTERM, SIG_IGN)
    let end = { if let child, child.isRunning { child.terminate(); DispatchQueue.main.asyncAfter(deadline: .now() + 2) { if child.isRunning { kill(child.processIdentifier, SIGKILL) }; exit(0) } } else { exit(0) } }
    source.setEventHandler(handler: end)
    source.resume()
    var begun = false
    Thread.detachNewThread {
        while let line = readLine() {
            guard !begun, let d = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
            begun = true
            DispatchQueue.main.async { start(d) }
        }
        DispatchQueue.main.async(execute: end)
    }
    dispatchMain()
}
once([
    // 文件夹…：里面的脚本，开头一段用来读注释
    "list": { args in
        ([mine.path] + args).flatMap { folder -> [[String: Any]] in
            let names = (try? FileManager.default.contentsOfDirectory(atPath: (folder as NSString).expandingTildeInPath)) ?? []
            return names.filter { !$0.hasPrefix(".") && !$0.contains(".template.") && kinds.contains(($0 as NSString).pathExtension.lowercased()) }.sorted { $0.localizedStandardCompare($1) == .orderedAscending }.compactMap { name in
                let path = "\((folder as NSString).expandingTildeInPath)/\(name)"
                guard let data = try? read(path) else { return nil }
                return ["path": path, "name": name, "hash": hash(data), "head": String(decoding: data.prefix(6000), as: UTF8.self)]
            }
        }
    },
    "text": { args in let data = try read(args[0]); return ["text": String(decoding: data, as: UTF8.self), "hash": hash(data)] },
    "folder": { _ in
        try FileManager.default.createDirectory(at: mine, withIntermediateDirectories: true)
        NSWorkspace.shared.open(mine)
        return mine.path
    },
    "edit": { args in try must("/usr/bin/open", ["-t", args[0]]); return true },
    // 名字：放一个写好开头的新脚本
    "new": { args in
        try FileManager.default.createDirectory(at: mine, withIntermediateDirectories: true)
        let name = args[0].replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
        let url = fresh(mine.appendingPathComponent("\(name).sh"))
        let title = args[0].replacingOccurrences(of: "\n", with: " ")
        try Data("""
        #!/bin/zsh
        # @raycast.title \(title)
        # @raycast.mode fullOutput
        # @atlas.output show

        # \(say("选中的文字从标准输入来，也在 $ATLAS_SELECTION 里；选中的文件在 $ATLAS_FILES 里，一行一个", "Selected text arrives on standard input and in $ATLAS_SELECTION. Selected files are in $ATLAS_FILES, one per line"))
        # \(say("把上面的 show 改成 replace，输出就会替换选中的文字；改成 copy 就复制", "Change show above to replace to swap the selected text with the output, or to copy"))
        echo "$ATLAS_SELECTION"

        """.utf8).write(to: url)
        return url.path
    },
])
