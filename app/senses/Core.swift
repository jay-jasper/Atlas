// 一件件的活：收下、做、答。写法见 `ext/atlas-native/src/helper.rs`。
import AppKit

/// 没做成的代号，由 SDK 按工具的语言写成话：`gone:…`、`denied:…`、`unsupported:`、`failed:…`。
struct Trouble: Error {
    let code: String
    init(_ code: String) { self.code = code }
}
func codeOf(_ error: Error) -> String {
    if let trouble = error as? Trouble { return trouble.code }
    if let problem = error as? Problem { return problem.code ?? "failed:\(problem.text)" }
    let ns = error as NSError
    if ns.domain == NSCocoaErrorDomain, [NSFileNoSuchFileError, NSFileReadNoSuchFileError].contains(ns.code) { return "gone:\(ns.userInfo[NSFilePathErrorKey] as? String ?? "")" }
    if ns.domain == NSCocoaErrorDomain, [NSFileReadNoPermissionError, NSFileWriteNoPermissionError].contains(ns.code) { return "denied:system" }
    if ns.domain == NSCocoaErrorDomain && ns.code == NSFileWriteOutOfSpaceError || ns.domain == NSPOSIXErrorDomain && ns.code == Int(ENOSPC) { return "limit:disk" }
    return "failed:\(ns.localizedDescription)"
}

/// 一件正在做的活。
final class Job {
    let id: Int
    let tool: String
    let language: String
    let data: [String: Any]
    /// 不要了的时候做什么，在主线程上。一直听的都要写。
    var onStop: (() -> Void)?
    /// 开始以后工具又说了一句：暂停、换设置。在主线程上。
    var onTell: (([String: Any]) -> Void)?
    private let lock = NSLock()
    private var gone = false
    init(_ id: Int, _ line: [String: Any]) {
        self.id = id
        tool = line["tool"] as? String ?? ""
        language = line["language"] as? String ?? "en"
        data = line["data"] as? [String: Any] ?? [:]
    }
    var stopped: Bool { lock.withLock { gone } }
    func stop() {
        guard lock.withLock({ defer { gone = true }; return !gone }) else { return }
        onStop?()
        (onStop, onTell) = (nil, nil)
    }
    func say(_ what: Any) { if !stopped { tell(["id": id, "say": what]) } }
    func progress(_ at: Double) { if !stopped { tell(["id": id, "progress": at]) } }
    /// 在主线程上开的，做完了。
    func finish(_ done: Any? = nil) {
        guard !stopped else { return }
        stop()
        jobs[id] = nil
        tell(["id": id, "done": done ?? NSNull()])
    }
    /// 一直听的听不下去了。
    func fail(_ code: String) {
        guard !stopped else { return }
        stop()
        jobs[id] = nil
        tell(["id": id, "failed": code])
    }
    func text(_ name: String) throws -> String {
        guard let text = data[name] as? String, !text.isEmpty else { throw Trouble("failed:\(name)") }
        return text
    }
    func words(_ zh: String, _ en: String) -> String { language.hasPrefix("zh") ? zh : en }
}
/// 正在做的。只在主线程上用。
var jobs: [Int: Job] = [:]

/// 几个工具听同一样东西时只开一份：第一个来的打开，最后一个走了关掉。新来的马上得到现在的样子。只在主线程上用。
final class Source {
    private var all: [Job] = []
    private var last: Any?
    private var close: (() -> Void)?
    private let open: (Source) throws -> () -> Void
    init(_ open: @escaping (Source) throws -> () -> Void) { self.open = open }
    func add(_ job: Job) throws {
        all.append(job)
        job.onStop = { [weak self] in self?.remove(job) }
        if close == nil {
            do { close = try open(self) } catch { all = []; job.onStop = nil; throw error }
        } else if let last { job.say(last) }
    }
    /// `keep` 是给以后新来的看的；有的东西只说变化，全部的样子要另外给。
    /// `fleeting` 是只在这一下有用的，后来的不用知道。
    func say(_ what: Any, keep: Any? = nil, fleeting: Bool = false) {
        if !fleeting { last = keep ?? what }
        all.forEach { $0.say(what) }
    }
    func fail(_ code: String) { all.forEach { $0.fail(code) } }
    private func remove(_ job: Job) {
        all.removeAll { $0 === job }
        if all.isEmpty { close?(); (close, last) = (nil, nil) }
    }
}
/// 隔一会儿看一次，变了才说。
func polled(_ every: TimeInterval, _ look: @escaping () -> Any) -> Source {
    Source { source in
        var last = Data()
        let check = {
            let now = look()
            guard let data = try? JSONSerialization.data(withJSONObject: ["": now], options: .sortedKeys), data != last else { return }
            last = data
            source.say(now)
        }
        // 先让第一个听的登记好
        DispatchQueue.main.async(execute: check)
        let timer = Timer.scheduledTimer(withTimeInterval: every, repeats: true) { _ in check() }
        timer.tolerance = every / 5
        return { timer.invalidate() }
    }
}

/// 用管理员身份做。系统会弹窗要密码，`why` 写在弹窗里。
func admin(_ shell: String, why: String) throws {
    let quote = { (s: String) in "\"" + s.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\"" }
    let done = try run("/usr/bin/osascript", ["-e", "do shell script \(quote(shell)) with prompt \(quote(why)) with administrator privileges"])
    guard done.code == 0 else { throw Trouble(done.err.contains("-128") ? "failed:canceled" : "failed:\(done.err.trimmingCharacters(in: .whitespacesAndNewlines))") }
}
