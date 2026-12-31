// 大活另开一个自己去做：图片、PDF、视频。坏文件弄崩的、占掉的内存，都只算那一件的，别的工具的活不受影响；要停就直接结束它。
// 一个一次只做一件，说的话和 `helper.rs` 那边一样，多一句 `{draft}`：写到一半的临时文件在哪。它没了，由这边收走。
import AppKit

private func lane(_ many: Int) -> OperationQueue {
    let queue = OperationQueue()
    (queue.maxConcurrentOperationCount, queue.qualityOfService) = (many, .userInitiated)
    return queue
}
/// 同时做几件，多的排队。视频和去噪一次只做一个，两个工具一起用也是；`peeks` 是等着看的小活，不排在它们后面。
private let (pictures, papers, films, peeks) = (lane(3), lane(2), lane(1), lane(2))
let apartJobs: [String: (lane: OperationQueue, work: (Job) throws -> Any?)] = [
    "image.make": (pictures, Making.make), "image.view": (pictures, Making.view),
    "pdf.info": (peeks, Sheets.info), "pdf.fromImages": (papers, Sheets.fromImages), "pdf.merge": (papers, Sheets.merge), "pdf.split": (papers, Sheets.split), "pdf.pick": (papers, Sheets.pick),
    "pdf.rotate": (papers, Sheets.rotate), "pdf.shrink": (papers, Sheets.shrink), "pdf.toImages": (papers, Sheets.toImages), "pdf.lock": (papers, Sheets.lock), "pdf.unlock": (papers, Sheets.unlock),
    "media.info": (peeks, Films.info), "media.guess": (peeks, Films.guess), "media.convert": (films, Films.convert),
    "media.clean": (films, Cleaning.clean), "media.clip": (peeks, Cleaning.clip),
]

/// 另开着的一个。一次做一件；做完留两秒，一批小图不用每张都重新开。
private final class Worker {
    private static var idle: [Worker] = []
    private static let lock = NSLock()
    private let (process, into) = (Process(), Pipe())
    private let over = DispatchSemaphore(value: 0)
    private var hear: ([String: Any]) -> Void = { _ in }
    private(set) var gone = false
    private var uses = 0

    static func take() throws -> Worker {
        if let one = lock.withLock({ idle.popLast() }), !one.gone { return one }
        return try Worker()
    }
    private init() throws {
        let out = Pipe()
        process.executableURL = Bundle.main.executableURL
        process.arguments = ["apart"]
        (process.standardInput, process.standardOutput, process.standardError) = (into, out, FileHandle.nullDevice)
        try process.run()
        // 它崩了的话，写过去不能把自己也带走
        _ = fcntl(into.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1)
        Thread.detachNewThread { [self] in
            eachLine(out.fileHandleForReading) { line in
                guard let said = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else { return }
                hear(said)
                if said["over"] != nil { over.signal() }
            }
            process.waitUntilExit()
            gone = true
            over.signal()
        }
    }
    /// 说一件，等它做完或者没了。
    func work(_ line: Data, _ hear: @escaping ([String: Any]) -> Void) {
        self.hear = hear
        try? into.fileHandleForWriting.write(contentsOf: line)
        over.wait()
        self.hear = { _ in }
    }
    func end() { if process.isRunning { kill(process.processIdentifier, SIGKILL) } }
    func rest() {
        guard !gone else { return }
        uses += 1
        let now = uses
        Self.lock.withLock { Self.idle.append(self) }
        DispatchQueue.global().asyncAfter(deadline: .now() + 2) { [self] in
            // 这两秒里又用过的，等那一次的
            let mine = Self.lock.withLock { () -> Bool in
                guard uses == now, let at = Self.idle.firstIndex(where: { $0 === self }) else { return false }
                Self.idle.remove(at: at)
                return true
            }
            if mine { try? into.fileHandleForWriting.close() }
        }
    }
}
/// 交给另开的那个，等它做完。
func apart(_ job: Job, _ name: String) throws -> Any? {
    var line = try JSONSerialization.data(withJSONObject: ["do": name, "tool": job.tool, "language": job.language, "data": job.data])
    line.append(10)
    let worker = try Worker.take()
    DispatchQueue.main.async { if job.stopped { worker.end() } else { job.onStop = { worker.end() } } }
    var (drafts, answer): ([String], [String: Any]?) = ([], nil)
    worker.work(line) { said in
        if let at = said["progress"] as? Double { job.progress(at) } else if let draft = said["draft"] as? String { drafts.append(draft) } else { answer = said }
    }
    // 做成的已经改了名字，不在里面了
    for draft in drafts { try? FileManager.default.removeItem(atPath: draft) }
    // 先不让“停下”再动它，才能给下一件用
    DispatchQueue.main.sync { job.onStop = nil }
    if job.stopped {
        worker.end()
        throw Trouble("failed:stopped")
    }
    worker.rest()
    guard let answer else { throw Trouble("failed:broken") }
    if let why = answer["failed"] as? String { throw Trouble(why) }
    return answer["done"]
}

/// 另开的那一个：一件件做，开它的那个不要了就收拾干净退出。
func workApart() -> Never {
    Draft.told = { tell(["draft": $0.path]) }
    let line = DispatchQueue(label: "apart", qos: .userInitiated)
    Thread.detachNewThread {
        while let text = readLine() {
            line.async { autoreleasepool { tell(one(text).merging(["over": true]) { $1 }) } }
        }
        Draft.clean()
        _exit(0)
    }
    dispatchMain()
}
private func one(_ text: String) -> [String: Any] {
    defer { Draft.clean() }
    guard let message = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any], let (_, work) = apartJobs[message["do"] as? String ?? ""] else { return ["failed": "unsupported:"] }
    do { return ["done": try work(Job(1, message)) ?? NSNull()] } catch {
        // 系统自己的说法照原样给用户看，加上记号才认得出来
        let code = codeOf(error)
        return ["failed": error is Trouble || !code.hasPrefix("failed:") ? code : "failed:said \(code.dropFirst(7))"]
    }
}

/// 写到一半的文件，放在要去的地方旁边，做完改个名就行，不用再抄一遍。
/// 各放一个藏起来的文件夹里：系统写视频时会在旁边另放几个，做完也不收，连文件夹一起删才干净。
enum Draft {
    static var told: (URL) -> Void = { _ in }
    private static var all: [URL] = []
    private static let lock = NSLock()
    static func new(in folder: URL, _ ext: String = "") throws -> URL {
        let room = folder.appendingPathComponent(".atlas-\(UUID().uuidString)")
        lock.withLock { all.append(room) }
        told(room)
        try FileManager.default.createDirectory(at: room, withIntermediateDirectories: false)
        return room.appendingPathComponent(ext.isEmpty ? "x" : "x.\(ext)")
    }
    static func clean() { lock.withLock { all.forEach { try? FileManager.default.removeItem(at: $0) }; all = [] } }
}

/// 结果放哪：用户交来的文件旁边（名字后面加 `add`）、换掉原来的（旧的进废纸篓），或者 Atlas 替工具拿着。
struct Place {
    enum Kind { case beside, replace, held }
    let kind: Kind
    let folder: URL
    private let name: String
    private let old: URL?
    init(_ job: Job) throws {
        if job.data["replace"] != nil {
            let file = try job.given("replace")
            (kind, folder, name, old) = (.replace, file.deletingLastPathComponent(), file.deletingPathExtension().lastPathComponent, file)
        } else if job.data["beside"] != nil {
            let file = try job.given("beside")
            // 只能是名字的一部分，不能绕到别的文件夹
            let add = String((job.data["add"] as? String ?? "").filter { !"/\\:".contains($0) && !$0.unicodeScalars.contains { $0.value < 32 } }.prefix(60))
            (kind, folder, name, old) = (.beside, file.deletingLastPathComponent(), file.deletingPathExtension().lastPathComponent + add, nil)
        } else {
            let file = try heldFile(job, "x")
            (kind, folder, name, old) = (.held, file.deletingLastPathComponent(), file.deletingPathExtension().lastPathComponent, nil)
        }
    }
    func draft(_ ext: String = "") throws -> URL { try Draft.new(in: folder, ext) }
    /// 换成正式的名字。有同名的加编号，绝不盖掉。
    func keep(_ draft: URL, _ ext: String = "") throws -> URL {
        var binned: NSURL?
        if let old { try FileManager.default.trashItem(at: old, resultingItemURL: &binned) }
        do {
            for n in 1... {
                let to = folder.appendingPathComponent(name + (n > 1 ? " \(n)" : "") + (ext.isEmpty ? "" : ".\(ext)"))
                if try moved(draft, to) { return to }
            }
        } catch {
            // 新的没放成，旧的放回去
            if let old, let binned { try? FileManager.default.moveItem(at: binned as URL, to: old) }
            throw error
        }
        fatalError()
    }
    /// 那里已经有了就是 `false`。
    private func moved(_ from: URL, _ to: URL) throws -> Bool {
        if renamex_np(from.path, to.path, UInt32(RENAME_EXCL)) == 0 { return true }
        if errno == EEXIST { return false }
        // U 盘和网络盘不认“不许盖掉”，先看一眼再改
        guard errno == ENOTSUP || errno == EINVAL else { throw Trouble("failed:notWritten") }
        var about = stat()
        if lstat(to.path, &about) == 0 { return false }
        guard rename(from.path, to.path) == 0 else { throw Trouble("failed:notWritten") }
        return true
    }
}

extension Job {
    /// 工具给的文件。Atlas 已经看过能不能动；从那时到现在可能有人换成了替身，所以再比一次。
    func given(_ name: String) throws -> URL { try inside(try text(name)) }
    func givens(_ name: String) throws -> [URL] {
        let all = try (data[name] as? [String] ?? []).map(inside)
        guard !all.isEmpty else { throw Trouble("failed:\(name)") }
        return all
    }
    private func inside(_ path: String) throws -> URL {
        guard let found = realpath(path, nil) else { throw Trouble("gone:\(path)") }
        defer { free(found) }
        let real = String(cString: found)
        guard (data["roots"] as? [String] ?? []).contains(where: { real == $0 || real.hasPrefix($0 + "/") }) else { throw Trouble("denied:\(path)") }
        return URL(fileURLWithPath: real)
    }
    /// 说做到哪了。说得太勤就跳过。
    func steps() -> (Double) -> Void {
        var (last, when) = (-1.0, Date.distantPast)
        let lock = NSLock()
        return { at in
            lock.withLock {
                guard abs(at - last) > 0.005, Date().timeIntervalSince(when) > 0.1 else { return }
                (last, when) = (at, Date())
                self.progress(min(max(at, 0), 1))
            }
        }
    }
}
/// 做好的一个文件。
func made(_ file: URL, _ more: [String: Any] = [:]) -> [String: Any] { ["path": file.path, "size": bytes(file)].merging(more) { $1 } }
/// 不用 `resourceValues`，它会记住旧的。
func bytes(_ file: URL) -> Int { (try? FileManager.default.attributesOfItem(atPath: file.path))?[.size] as? Int ?? 0 }
/// 等异步的做完。不能在主线程上叫。
func wait<T>(_ job: @escaping () async throws -> T) throws -> T {
    let done = DispatchSemaphore(value: 0)
    var result: Result<T, Error>!
    Task.detached {
        do { result = .success(try await job()) } catch { result = .failure(error) }
        done.signal()
    }
    done.wait()
    return try result.get()
}
