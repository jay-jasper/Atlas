import Foundation

/// 下载文件夹里还没下完的：浏览器和下载软件都给没下完的文件另起一个后缀。
struct Mark: Equatable { let size: Int; let changed: Date }
private let ends = [".crdownload", ".download", ".part", ".partial", ".opdownload", ".aria2", ".!ut", ".!qb"]
func unfinished(_ name: String) -> Bool { ends.contains { name.lowercased().hasSuffix($0) } }

func unfinished(in folder: URL) throws -> [String: Mark] {
    let keys: Set<URLResourceKey> = [.fileSizeKey, .contentModificationDateKey, .isDirectoryKey]
    func mark(_ url: URL) -> Mark {
        // 每次都重新读，不用上次记住的
        var url = url
        url.removeAllCachedResourceValues()
        let v = try? url.resourceValues(forKeys: keys)
        return Mark(size: v?.fileSize ?? 0, changed: v?.contentModificationDate ?? .distantPast)
    }
    var found: [String: Mark] = [:]
    for url in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) where unfinished(url.lastPathComponent) {
        // Safari 的是一个文件夹，真的内容在里面
        let inside = (try? FileManager.default.contentsOfDirectory(at: url, includingPropertiesForKeys: nil)) ?? []
        found[url.lastPathComponent] = inside.map(mark).reduce(mark(url)) { Mark(size: $0.size + $1.size, changed: max($0.changed, $1.changed)) }
    }
    return found
}

/// 等下载完。很久没动的不算，不然以前下到一半丢下的会让电脑一直不睡。
struct Waiting {
    /// 多久没动就当它停了；全没了以后再等一下，浏览器可能接着下一个。
    static let (still, after): (TimeInterval, TimeInterval) = (600, 20)
    private var live: [String: (mark: Mark, at: TimeInterval)] = [:]
    private var left: [String: Mark] = [:]
    private var gone: TimeInterval?
    private var stuck = false
    var none: Bool { live.isEmpty }

    /// `up` 是开机多久，睡着的时间不算。
    init(_ found: [String: Mark], now: Date, up: TimeInterval) {
        for (name, mark) in found { if now.timeIntervalSince(mark.changed) < Self.still { live[name] = (mark, up) } else { left[name] = mark } }
    }
    /// 该停了就说为什么。
    mutating func next(_ found: [String: Mark], up: TimeInterval) -> String? {
        live = live.filter { found[$0.key] != nil }
        for (name, mark) in found {
            if let old = live[name], old.mark == mark {
                if up - old.at >= Self.still { (live[name], left[name], stuck) = (nil, mark, true) }
            } else if left[name] != mark { (live[name], left[name]) = ((mark, up), nil) }
        }
        guard live.isEmpty else { gone = nil; return nil }
        gone = gone ?? up
        return stuck ? "stalled" : up - gone! >= Self.after ? "downloaded" : nil
    }
}

func checkDownloads() -> [String: Bool] {
    let now = Date()
    let mark = { (size: Int, ago: TimeInterval) in Mark(size: size, changed: now.addingTimeInterval(-ago)) }
    var out: [String: Bool] = [:]
    out["后缀"] = unfinished("a.zip.crdownload") && unfinished("b.Download") && !unfinished("a.zip") && !unfinished("part")
    out["丢下很久的不算"] = Waiting(["old.part": mark(1, 9999)], now: now, up: 0).none
    var one = Waiting(["a.part": mark(1, 1), "old.part": mark(1, 9999)], now: now, up: 0)
    out["在下就等"] = one.next(["a.part": mark(2, 0), "old.part": mark(1, 9999)], up: 5) == nil
    out["刚没了再等等"] = one.next(["old.part": mark(1, 9999)], up: 10) == nil
    out["接着下一个"] = one.next(["b.part": mark(1, 0)], up: 15) == nil && one.next([:], up: 40) == nil
    out["下完了"] = one.next([:], up: 61) == "downloaded"
    var two = Waiting(["a.part": mark(1, 1)], now: now, up: 0)
    out["没动够十分钟"] = two.next(["a.part": mark(1, 1)], up: 599) == nil
    out["停住了"] = two.next(["a.part": mark(1, 1)], up: 601) == "stalled"
    // 真的文件，放在临时文件夹里
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-awake-\(UUID().uuidString)")
    let safari = folder.appendingPathComponent("c.zip.download")
    defer { try? FileManager.default.removeItem(at: folder) }
    try? FileManager.default.createDirectory(at: safari, withIntermediateDirectories: true)
    try? Data(count: 10).write(to: safari.appendingPathComponent("c.zip"))
    try? Data(count: 5).write(to: folder.appendingPathComponent("done.zip"))
    let first = try? unfinished(in: folder)
    try? Data(count: 30).write(to: safari.appendingPathComponent("c.zip"))
    let second = try? unfinished(in: folder)
    out["读文件夹"] = first?.count == 1 && second?.count == 1 && first != second
    out["没有的文件夹报错"] = (try? unfinished(in: folder.appendingPathComponent("no"))) == nil
    return out
}
