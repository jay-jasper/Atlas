import AppKit

/// 一次提问。`kind` 是用什么：Anthropic 接口、OpenAI 样式的接口（含 Ollama）、本机的 claude 或 codex 命令。
struct Ask { let id, kind, base, key, model, system, session: String; let turns: [Turn] }
struct Turn { let role, text: String; let images: [String] }

func failure(_ code: Int, _ data: Data) -> Problem {
    let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    let said = (body?["error"] as? [String: Any])?["message"] as? String ?? body?["error"] as? String ?? body?["message"] as? String ?? String(decoding: data.prefix(300), as: UTF8.self)
    switch code {
    case 401, 403: return Problem("密钥不对，或者没有权限：\(said)", "The key was refused: \(said)")
    case 404: return Problem("没有这个模型或地址：\(said)", "No such model or address: \(said)")
    case 429: return Problem("太频繁，或者额度用完了：\(said)", "Too many requests, or out of credit: \(said)")
    default: return Problem("对方回了 \(code)：\(said)", "The service answered \(code): \(said)")
    }
}
/// `…/v1` 写不写都行。
func address(_ base: String, _ path: String) throws -> URL {
    let clean = base.trimmingCharacters(in: CharacterSet(charactersIn: "/ \n"))
    guard let url = URL(string: clean + path), url.host != nil, ["http", "https"].contains(url.scheme) else { throw Problem("接口地址写得不对", "That address isn’t valid") }
    return url
}
func headers(_ request: inout URLRequest, _ ask: Ask) {
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    if ask.kind == "anthropic" {
        request.setValue(ask.key, forHTTPHeaderField: "x-api-key")
        request.setValue("2026-10-21", forHTTPHeaderField: "anthropic-version")
    } else if !ask.key.isEmpty { request.setValue("Bearer \(ask.key)", forHTTPHeaderField: "Authorization") }
}
func picture(_ path: String) -> (type: String, data: String)? {
    guard let image = NSImage(contentsOfFile: path), let whole = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
    // 太大的接口不收，也没有必要
    let scale = min(1, 1568 / CGFloat(max(whole.width, whole.height)))
    let size = CGSize(width: (CGFloat(whole.width) * scale).rounded(), height: (CGFloat(whole.height) * scale).rounded())
    guard let c = CGContext(data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    c.interpolationQuality = .high
    c.draw(whole, in: CGRect(origin: .zero, size: size))
    return c.makeImage().flatMap { NSBitmapImageRep(cgImage: $0).representation(using: .png, properties: [:]) }.map { ("image/png", $0.base64EncodedString()) }
}
let net: URLSession = {
    let c = URLSessionConfiguration.ephemeral
    (c.timeoutIntervalForRequest, c.timeoutIntervalForResource) = (120, 3600)
    return URLSession(configuration: c)
}()

func body(_ ask: Ask) -> [String: Any] {
    let real = ask.kind == "anthropic"
    var messages: [[String: Any]] = ask.turns.map { turn in
        let images = turn.images.compactMap(picture)
        guard !images.isEmpty else { return ["role": turn.role, "content": turn.text] }
        let parts: [[String: Any]] = images.map { real ? ["type": "image", "source": ["type": "base64", "media_type": $0.type, "data": $0.data]] : ["type": "image_url", "image_url": ["url": "data:\($0.type);base64,\($0.data)"]] }
        return ["role": turn.role, "content": parts + [["type": "text", "text": turn.text.isEmpty ? say("看这张图", "Look at this image") : turn.text]]]
    }
    if real {
        var out: [String: Any] = ["model": ask.model, "max_tokens": 64000, "stream": true, "messages": messages, "cache_control": ["type": "ephemeral"]]
        if !ask.system.isEmpty { out["system"] = ask.system }
        if official(ask) { out["fallbacks"] = "default" }
        return out
    }
    if !ask.system.isEmpty { messages.insert(["role": "system", "content": ask.system], at: 0) }
    return ["model": ask.model, "stream": true, "messages": messages]
}
/// 只有官方地址上的新模型支持"被安全规则拦下时换一个模型回答"。
func official(_ ask: Ask) -> Bool { ask.base.contains("api.anthropic.com") && ["claude-opus-5", "claude-sonnet-5-", "claude-fable-5-"].contains { ask.model.hasPrefix($0) } }

/// 接口：边收边说。
func stream(_ ask: Ask) async throws {
    guard !ask.model.isEmpty else { throw Problem("还没选模型", "Pick a model first") }
    var request = URLRequest(url: try address(ask.base, ask.kind == "anthropic" ? "/v1/messages" : "/chat/completions"))
    request.httpMethod = "POST"
    headers(&request, ask)
    if official(ask) { request.setValue("server-side-fallback-2026-07-01", forHTTPHeaderField: "anthropic-beta") }
    request.httpBody = try JSONSerialization.data(withJSONObject: body(ask))
    let (bytes, answer) = try await net.bytes(for: request)
    let code = (answer as? HTTPURLResponse)?.statusCode ?? 0
    guard code == 200 else {
        var data = Data()
        for try await one in bytes { data.append(one); if data.count > 8000 { break } }
        throw failure(code, data)
    }
    var (stop, any) = ("", false)
    for try await line in bytes.lines {
        guard line.hasPrefix("data:"), let d = try? JSONSerialization.jsonObject(with: Data(line.dropFirst(5).utf8)) as? [String: Any] else { continue }
        if d["type"] as? String == "error" || d["error"] is [String: Any] { throw failure(0, Data(line.dropFirst(5).utf8)) }
        var text = ""
        if ask.kind == "anthropic" {
            let delta = d["delta"] as? [String: Any]
            if delta?["type"] as? String == "text_delta" { text = delta?["text"] as? String ?? "" }
            if let s = delta?["stop_reason"] as? String { stop = s }
        } else if let choice = (d["choices"] as? [[String: Any]])?.first {
            text = (choice["delta"] as? [String: Any])?["content"] as? String ?? ""
            if let s = choice["finish_reason"] as? String { stop = s }
        }
        if !text.isEmpty { any = true; tell(["id": ask.id, "add": text]) }
    }
    if stop == "refusal" || stop == "content_filter" { throw Problem("模型不肯回答这个", "The model declined to answer this") }
    guard any else { throw Problem("模型没有回答", "The model sent nothing back") }
    tell(["id": ask.id, "done": true, "cut": stop == "max_tokens" || stop == "length"])
}

// MARK: 本机的命令
/// 应用从程序坞启动时没有终端里的 PATH，要自己找。
func find(_ name: String) -> String? {
    let home = NSHomeDirectory()
    let usual = ["\(home)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "\(home)/.bun/bin", "\(home)/.volta/bin", "\(home)/.npm-global/bin", "\(home)/.claude/local"].map { "\($0)/\(name)" }
    if let one = usual.first(where: FileManager.default.isExecutableFile) { return one }
    let shell = ProcessInfo.processInfo.environment["SHELL"] ?? "/bin/zsh"
    let said = (try? run(shell, ["-lic", "command -v \(name)"]))?.out.split(separator: "\n").last.map(String.init) ?? ""
    return said.hasPrefix("/") ? said : nil
}
var running: [String: Process] = [:]
func command(_ ask: Ask) throws {
    guard let path = find(ask.kind) else { throw Problem("没有找到 \(ask.kind) 命令。先把它装好、登录好", "Couldn’t find the \(ask.kind) command. Install it and sign in first") }
    guard let last = ask.turns.last else { return }
    // 在空文件夹里跑，不让它读到别的项目；也不给它动手的工具
    let place = dataFolder.appendingPathComponent("empty")
    try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
    // 上次的会话还在就接着，不在就把前面说过的都带上
    var text = last.text.isEmpty ? say("看这张图", "Look at this image") : last.text
    if ask.session.isEmpty, ask.turns.count > 1 { text = ask.turns.dropLast().map { "\($0.role == "user" ? "User" : "Assistant"): \($0.text)" }.joined(separator: "\n\n") + "\n\nUser: " + text }
    var arguments: [String]
    if ask.kind == "claude" {
        arguments = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--strict-mcp-config", "--tools", last.images.isEmpty ? "" : "Read"]
        if !last.images.isEmpty { text += "\n\n" + last.images.map { "[image: \($0)]" }.joined(separator: "\n"); arguments += ["--allowedTools", "Read"] + ["--add-dir"] + Set(last.images.map { ($0 as NSString).deletingLastPathComponent }) }
        if !ask.system.isEmpty { arguments += ["--append-system-prompt", ask.system] }
        if !ask.model.isEmpty { arguments += ["--model", ask.model] }
        if !ask.session.isEmpty { arguments += ["--resume", ask.session] }
    } else {
        arguments = ["exec"] + (ask.session.isEmpty ? [] : ["resume"]) + ["--json", "--skip-git-repo-check"]
        if ask.session.isEmpty { arguments += ["-s", "read-only"] }
        if !ask.model.isEmpty { arguments += ["-m", ask.model] }
        for image in last.images { arguments += ["-i", image] }
        if !ask.session.isEmpty { arguments.append(ask.session) }
        arguments.append("-")
        if !ask.system.isEmpty, ask.session.isEmpty { text = ask.system + "\n\n" + text }
    }
    let process = Process()
    process.executableURL = URL(fileURLWithPath: path)
    process.arguments = arguments
    process.currentDirectoryURL = place
    var environment = ProcessInfo.processInfo.environment
    environment["PATH"] = [(path as NSString).deletingLastPathComponent, "/opt/homebrew/bin", "/usr/local/bin", environment["PATH"] ?? "/usr/bin:/bin"].joined(separator: ":")
    environment["HOME"] = NSHomeDirectory()
    process.environment = environment
    let (into, out, err) = (Pipe(), Pipe(), Pipe())
    (process.standardInput, process.standardOutput, process.standardError) = (into, out, err)
    try process.run()
    running[ask.id] = process
    into.fileHandleForWriting.write(Data(text.utf8))
    try? into.fileHandleForWriting.close()
    var errors = Data()
    let group = DispatchGroup()
    DispatchQueue.global().async(group: group) { errors = err.fileHandleForReading.readDataToEndOfFile() }
    Thread.detachNewThread {
        var (rest, session, said, wrong) = (Data(), ask.session, "", "")
        while case let part = out.fileHandleForReading.availableData, !part.isEmpty {
            rest.append(part)
            while let end = rest.firstIndex(of: 10) {
                let line = rest[rest.startIndex..<end]
                rest = Data(rest[(end + 1)...])
                guard let d = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else { continue }
                if let id = d["session_id"] as? String ?? d["thread_id"] as? String { session = id }
                var text = ""
                if ask.kind == "claude" {
                    let event = d["event"] as? [String: Any]
                    let delta = event?["delta"] as? [String: Any]
                    if delta?["type"] as? String == "text_delta" { text = delta?["text"] as? String ?? "" }
                    if event?["type"] as? String == "content_block_start", !said.isEmpty, (event?["content_block"] as? [String: Any])?["type"] as? String == "text" { text = "\n\n" }
                    if d["type"] as? String == "result" { if d["is_error"] as? Bool == true { wrong = d["result"] as? String ?? "" } else if said.isEmpty { text = d["result"] as? String ?? "" } }
                } else {
                    let item = d["item"] as? [String: Any]
                    if d["type"] as? String == "item.completed", item?["type"] as? String == "agent_message" { text = (said.isEmpty ? "" : "\n\n") + (item?["text"] as? String ?? "") }
                    if d["type"] as? String == "turn.failed" || d["type"] as? String == "error" { wrong = (d["error"] as? [String: Any])?["message"] as? String ?? d["message"] as? String ?? "" }
                }
                if !text.isEmpty { said += text; tell(["id": ask.id, "add": text]) }
            }
        }
        process.waitUntilExit()
        group.wait()
        DispatchQueue.main.async {
            guard running.removeValue(forKey: ask.id) != nil else { return }
            if said.isEmpty || !wrong.isEmpty {
                let why = wrong.isEmpty ? String(decoding: errors, as: UTF8.self).split(separator: "\n").suffix(3).joined(separator: "\n") : wrong
                tell(["id": ask.id, "failed": why.isEmpty ? say("\(ask.kind) 没有回答", "\(ask.kind) sent nothing back") : why])
            } else { tell(["id": ask.id, "done": true, "session": session]) }
        }
    }
}
func models(_ d: [String: Any]) async throws -> [String] {
    let ask = Ask(id: "", kind: d["kind"] as? String ?? "", base: d["base"] as? String ?? "", key: d["key"] as? String ?? "", model: "", system: "", session: "", turns: [])
    var request = URLRequest(url: try address(ask.base, ask.kind == "anthropic" ? "/v1/models?limit=1000" : "/models"))
    headers(&request, ask)
    request.timeoutInterval = 15
    let (data, answer) = try await net.data(for: request)
    let code = (answer as? HTTPURLResponse)?.statusCode ?? 0
    guard code == 200 else { throw failure(code, data) }
    let body = try JSONSerialization.jsonObject(with: data) as? [String: Any]
    return (body?["data"] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }
}
let word = CommandLine.arguments.dropFirst().first
if word == "models" {
    let d = (try? JSONSerialization.jsonObject(with: given())) as? [String: Any] ?? [:]
    Task { do { tell(try await models(d)); exit(0) } catch { give(up: explain(error)) } }
    RunLoop.main.run()
}
if word == "have" { tell(["claude", "codex"].filter { find($0) != nil }); exit(0) }
if word == "open" {
    if let url = URL(string: CommandLine.arguments.last ?? ""), ["http", "https", "mailto"].contains(url.scheme) { NSWorkspace.shared.open(url) }
    exit(0)
}
if word == "shot" {
    // 系统自己的框选；按 Esc 就没有文件
    let folder = dataFolder.appendingPathComponent("images")
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let file = folder.appendingPathComponent(UUID().uuidString + ".png")
    _ = try? run("/usr/sbin/screencapture", ["-i", "-x", file.path])
    tell(FileManager.default.fileExists(atPath: file.path) ? file.path : "")
    exit(0)
}
if word == "drop" {
    for path in CommandLine.arguments.dropFirst(2) where path.hasPrefix(dataFolder.appendingPathComponent("images").path + "/") && !path.contains("..") { try? FileManager.default.removeItem(atPath: path) }
    tell(true)
    exit(0)
}
var tasks: [String: Task<Void, Never>] = [:]
onLeave { running.values.forEach { $0.terminate() } }
listen { d in
    if let id = d["cancel"] as? String { tasks.removeValue(forKey: id)?.cancel(); running.removeValue(forKey: id)?.terminate(); return }
    let word = { (key: String) in d[key] as? String ?? "" }
    let ask = Ask(id: word("id"), kind: word("kind"), base: word("base"), key: word("key"), model: word("model"), system: word("system"), session: word("session"),
                  turns: (d["turns"] as? [[String: Any]] ?? []).map { Turn(role: $0["role"] as? String ?? "user", text: $0["text"] as? String ?? "", images: $0["images"] as? [String] ?? []) })
    if ask.kind == "claude" || ask.kind == "codex" {
        do { try command(ask) } catch { tell(["id": ask.id, "failed": explain(error)]) }
        return
    }
    tasks[ask.id] = Task {
        do { try await stream(ask) } catch { if !Task.isCancelled { tell(["id": ask.id, "failed": explain(error)]) } }
        DispatchQueue.main.async { tasks[ask.id] = nil }
    }
}
stay()
