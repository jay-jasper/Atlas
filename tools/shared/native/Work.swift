// 处理一批文件：说进度，能取消，一个失败不影响别的。
import AppKit

/// 一个文件做成了什么样。`out` 是新文件，没有就是没写；`note` 是给用户看的一句话。
struct Made {
    var out: URL?
    var note = ""
}
private var leftovers = Set<URL>()
private let guarding = NSLock()
private var saying: (at: Double, when: Date) = (-1, .distantPast)

/// 做到哪了，0 到 1。说得太勤就跳过。
func progress(_ at: Double, _ text: String = "", now: Bool = false) {
    guard now || at - saying.at > 0.005 && Date().timeIntervalSince(saying.when) > 0.1 else { return }
    saying = (at, Date())
    tell(["at": min(max(at, 0), 1), "text": text])
}
/// 临时文件，取消或失败时删掉。放在目标旁边，最后改个名就行，不用再抄一遍。
func temporary(beside url: URL, _ ext: String = "") -> URL {
    let file = url.deletingLastPathComponent().appendingPathComponent(".atlas-\(UUID().uuidString)\(ext.isEmpty ? "" : ".\(ext)")")
    _ = guarding.withLock { leftovers.insert(file) }
    return file
}
/// 临时文件做好了，换成正式的名字；已经有同名的就加编号，不盖掉别人的。
func keep(_ file: URL, as wanted: URL) throws -> URL {
    let place = fresh(wanted)
    try FileManager.default.moveItem(at: file, to: place)
    _ = guarding.withLock { leftovers.remove(file) }
    return place
}
/// 原来的进废纸篓，新的用它的名字。
func replace(_ old: URL, with file: URL, ext: String) throws -> URL {
    try FileManager.default.trashItem(at: old, resultingItemURL: nil)
    return try keep(file, as: old.deletingPathExtension().appendingPathExtension(ext))
}
func clean() {
    for file in guarding.withLock({ leftovers }) { try? FileManager.default.removeItem(at: file) }
}
func fresh(_ url: URL) -> URL {
    guard FileManager.default.fileExists(atPath: url.path) else { return url }
    let (folder, ext) = (url.deletingLastPathComponent(), url.pathExtension)
    let base = url.deletingPathExtension().lastPathComponent
    return (2...).lazy.map { folder.appendingPathComponent("\(base) \($0)" + (ext.isEmpty ? "" : ".\(ext)")) }.first { !FileManager.default.fileExists(atPath: $0.path) }!
}
/// 不用 `resourceValues`，它会记住旧的。
func size(_ url: URL) -> Int { (try? FileManager.default.attributesOfItem(atPath: url.path))?[.size] as? Int ?? 0 }
func sizeText(_ bytes: Int) -> String { ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file) }
/// 省了多少，压缩类的都这么写。
func saved(_ old: Int, _ new: Int) -> String {
    say("从 \(sizeText(old)) 缩小到 \(sizeText(new))，减少 \(Int((100 * (1 - Double(new) / Double(max(old, 1)))).rounded()))%", "\(sizeText(old)) to \(sizeText(new)), \(Int((100 * (1 - Double(new) / Double(max(old, 1)))).rounded()))% smaller")
}

private var stopping: DispatchSourceSignal?
/// 标准输入第一行是 `{"files": […], 别的选项}`。`one` 做一个文件；`all` 是几个文件合起来做一件事。
func work(_ job: @escaping ([URL], [String: Any]) throws -> [(URL, Result<Made, Error>)]) -> Never {
    signal(SIGTERM, SIG_IGN)
    stopping = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global(qos: .userInitiated))
    stopping?.setEventHandler { clean(); _exit(1) }
    stopping?.resume()
    guard let line = readLine(), let input = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { give(up: "input") }
    // 对方没了就停
    Thread.detachNewThread {
        while readLine() != nil {}
        clean()
        _exit(1)
    }
    let files = (input["files"] as? [String] ?? []).map { URL(fileURLWithPath: $0) }
    Thread.detachNewThread {
        do {
            let done = try job(files, input)
            clean()
            tell(["done": done.map { file, result -> [String: Any] in
                switch result {
                case .success(let made): ["file": file.path, "out": made.out?.path ?? "", "note": made.note, "size": made.out.map(size) ?? 0]
                case .failure(let error): ["file": file.path, "failed": explain(error)]
                }
            }])
            exit(0)
        } catch {
            clean()
            give(up: explain(error))
        }
    }
    dispatchMain()
}
/// 一个一个做。`many` 是同时做几个。
func each(_ files: [URL], many: Int = 1, _ one: @escaping (URL, [String: Any], @escaping (Double) -> Void) throws -> Made, _ input: [String: Any]) -> [(URL, Result<Made, Error>)] {
    var results = [Result<Made, Error>?](repeating: nil, count: files.count)
    var parts = [Double](repeating: 0, count: files.count)
    let (lock, queue, slots, group) = (NSLock(), DispatchQueue(label: "work", attributes: .concurrent), DispatchSemaphore(value: many), DispatchGroup())
    for (n, file) in files.enumerated() {
        slots.wait()
        queue.async(group: group) {
            let step = { (part: Double) in
                lock.withLock {
                    parts[n] = part
                    progress(parts.reduce(0, +) / Double(files.count), files.count > 1 ? "\(results.count { $0 != nil } + 1)/\(files.count)  \(file.lastPathComponent)" : file.lastPathComponent)
                }
            }
            step(0)
            let result = autoreleasepool { Result { try one(file, input, step) } }
            lock.withLock { results[n] = result }
            step(1)
            slots.signal()
        }
    }
    group.wait()
    return zip(files, results).map { ($0, $1!) }
}
/// 处理文件的程序的开头：`work` 做活，`reveal` 在访达里显示，别的自己加。
func filesTool(_ more: [String: ([String]) throws -> Any] = [:], _ job: @escaping ([URL], [String: Any]) throws -> [(URL, Result<Made, Error>)]) -> Never {
    if CommandLine.arguments.dropFirst().first == "work" { work(job) }
    once(more.merging(["reveal": { paths in
        NSWorkspace.shared.activateFileViewerSelecting(paths.map { URL(fileURLWithPath: $0) })
        return true
    }]) { mine, _ in mine })
}
