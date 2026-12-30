// 量一个文件夹：多大，最近什么时候动过，里面最大的是哪几个。只看大小和时间，不读内容。
import Foundation

struct Weight {
    var size: Int64 = 0
    /// 不管别的项算没算过，它自己一共多大。几项共用的文件算给谁要看谁先量到，和以前比只能用这个。
    var own: Int64 = 0
    /// 里面最近一次改动，1970 年起的秒。
    var touched = 0
    /// 有几处不让看，大小只会更大。
    var shut = 0
    var parts: [String: Int64] = [:]
    mutating func add(_ other: Weight) {
        size += other.size
        own += other.own
        touched = max(touched, other.touched)
        shut += other.shut
        parts.merge(other.parts, uniquingKeysWith: +)
    }
}
/// 几个名字指着同一份的，只算一次。pnpm 装的包都是这样。
final class Once {
    private struct Key: Hashable { let device: dev_t, file: ino_t }
    private let lock = NSLock()
    private var seen = Set<Key>()
    func first(_ s: stat) -> Bool {
        s.st_nlink < 2 || s.st_mode & S_IFMT == S_IFDIR || lock.withLock { seen.insert(Key(device: s.st_dev, file: s.st_ino)).inserted }
    }
}
/// `skip` 里的归别人算，走到就绕开。读不到是空的，不写 0。
func measure(_ path: String, skip: Set<String> = [], once: Once = Once(), mine: Once = Once()) -> Weight? {
    var s = stat()
    guard !closedOff(path), lstat(path, &s) == 0 else { return nil }
    var out = Weight(touched: s.st_mtimespec.tv_sec)
    guard s.st_mode & S_IFMT == S_IFDIR else {
        if mine.first(s) { out.own = Int64(s.st_blocks) * 512 }
        if once.first(s) { out.size = Int64(s.st_blocks) * 512 }
        return out
    }
    let start = strdup(path)
    defer { free(start) }
    guard let list = fts_open([start, nil], FTS_PHYSICAL | FTS_NOCHDIR | FTS_XDEV, nil) else { return nil }
    defer { fts_close(list) }
    var (child, inside): (String, Int64) = ("", 0)
    func close() { if !child.isEmpty, inside > 0 { out.parts[child] = inside }; (child, inside) = ("", 0) }
    while let one = fts_read(list) {
        let (info, level) = (Int32(one.pointee.fts_info), one.pointee.fts_level)
        if info == FTS_DP { continue }
        if info == FTS_DNR || info == FTS_ERR || info == FTS_NS {
            if level == 0 { return nil }
            out.shut += 1
            continue
        }
        if level == 1 { close(); child = String(cString: one.pointee.fts_path) }
        if info == FTS_D, level > 0, !skip.isEmpty || !fullAccess {
            let path = String(cString: one.pointee.fts_path)
            if skip.contains(path) || closedOff(path) { fts_set(list, one, FTS_SKIP); continue }
        }
        guard let s = one.pointee.fts_statp?.pointee else { continue }
        let bytes = Int64(s.st_blocks) * 512
        if mine.first(s) { out.own += bytes }
        guard once.first(s) else { continue }
        out.size += bytes
        inside += bytes
        out.touched = max(out.touched, s.st_mtimespec.tv_sec)
    }
    close()
    return out
}
