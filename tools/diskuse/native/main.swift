import AppKit

/// 文件夹记全，文件只记大的，小的合成一项，几百万个文件也不占多少内存。
final class Node {
    let name: String
    unowned let up: Node?
    let folder: Bool
    var (size, small, count): (Int64, Int64, Int) = (0, 0, 0)
    var kids: [Node] = []
    init(_ name: String, _ up: Node?, folder: Bool, size: Int64 = 0) { (self.name, self.up, self.folder, self.size) = (name, up, folder, size) }
    var path: String { up.map { $0.path == "/" ? "/" + name : $0.path + "/" + name } ?? name }
}
final class Scan {
    let root: Node
    private let lock = NSCondition()
    private var line: [Node] = []
    private var busy = 0
    private(set) var (blocked, files, done, stopped) = ([String](), 0, false, false)
    /// 同一个文件有几个名字，只算一次。
    private var twins = Set<UInt64>()
    private let whole: Bool
    private let device: dev_t
    init(_ path: String) {
        root = Node(path, nil, folder: true)
        whole = path == "/"
        var s = stat()
        lstat(path, &s)
        device = s.st_dev
        line = [root]
        for _ in 0..<8 { Thread.detachNewThread { self.work() } }
    }
    func stop() { lock.withLock { stopped = true; line = []; lock.broadcast() } }
    func with<T>(_ job: () -> T) -> T { lock.withLock(job) }
    private func work() {
        while true {
            lock.lock()
            while line.isEmpty, busy > 0, !stopped { lock.wait() }
            guard !stopped, let next = line.popLast() else { done = true; lock.broadcast(); return lock.unlock() }
            busy += 1
            let path = next.path
            lock.unlock()
            let (folders, big, small, count, total, shared, failed) = read(path, next)
            lock.lock()
            var (size, extra) = (total, small)
            for (id, node, bytes) in shared where twins.insert(id).inserted { size += bytes; if let node { next.kids.append(node) } else { extra += bytes } }
            next.kids += folders + big
            (next.small, next.count) = (extra, count)
            files += count
            if failed { blocked.append(path) }
            var at: Node? = next
            while let one = at { one.size += size; at = one.up }
            if !stopped { line += folders }
            busy -= 1
            lock.broadcast()
            lock.unlock()
        }
    }
    private func read(_ path: String, _ up: Node) -> ([Node], [Node], Int64, Int, Int64, [(UInt64, Node?, Int64)], Bool) {
        guard let dir = opendir(path) else { return ([], [], 0, 0, 0, [], errno == EPERM || errno == EACCES) }
        defer { closedir(dir) }
        var (folders, big, small, count, total): ([Node], [Node], Int64, Int, Int64) = ([], [], 0, 0, 0)
        var shared: [(UInt64, Node?, Int64)] = []
        let fd = dirfd(dir)
        while let item = readdir(dir) {
            let name = withUnsafePointer(to: &item.pointee.d_name) { $0.withMemoryRebound(to: CChar.self, capacity: 1024) { String(cString: $0) } }
            if name == "." || name == ".." { continue }
            var s = stat()
            guard fstatat(fd, name, &s, AT_SYMLINK_NOFOLLOW) == 0 else { continue }
            if s.st_mode & S_IFMT == S_IFDIR {
                // 还在云上的文件夹不碰，一读就会下载
                if s.st_flags & 0x4000_0000 != 0 { continue }
                if whole { if path == "/", ["Volumes", "dev"].contains(name) || path == "/System", name == "Volumes" { continue } } else if s.st_dev != device { continue }
                folders.append(Node(name, up, folder: true))
                continue
            }
            let bytes = Int64(s.st_blocks) * 512
            count += 1
            let node = bytes >= 1_000_000 ? Node(name, up, folder: false, size: bytes) : nil
            if s.st_nlink > 1 { shared.append((UInt64(s.st_ino), node, bytes)); continue }
            total += bytes
            if let node { big.append(node) } else { small += bytes }
        }
        return (folders, big, small, count, total, shared, false)
    }
}
setiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, IOPOL_SCOPE_PROCESS, IOPOL_MATERIALIZE_DATALESS_FILES_OFF)

func disk(_ path: String) -> [String: Any] {
    let v = try? URL(fileURLWithPath: path).resourceValues(forKeys: [.volumeTotalCapacityKey, .volumeAvailableCapacityForImportantUsageKey, .volumeAvailableCapacityKey])
    return ["all": v?.volumeTotalCapacity ?? 0, "free": max(v?.volumeAvailableCapacityForImportantUsage ?? 0, Int64(v?.volumeAvailableCapacity ?? 0))]
}
if CommandLine.arguments.dropFirst().first == "check" {
    let start = Date()
    let scan = Scan(CommandLine.arguments[2])
    while !scan.with({ scan.done }) { usleep(20_000) }
    tell(["size": scan.root.size, "files": scan.files, "blocked": scan.blocked.count, "seconds": Date().timeIntervalSince(start)])
    exit(0)
}
var (scan, here): (Scan?, Node?) = (nil, nil)
func show() {
    guard let scan, let here else { return }
    tell(scan.with { () -> [String: Any] in
        let rows = here.kids.sorted { $0.size > $1.size }.prefix(400).map { ["name": $0.name, "size": $0.size, "folder": $0.folder] as [String: Any] }
        return ["path": here.path, "size": here.size, "small": here.small, "rows": Array(rows), "files": scan.files, "done": scan.done, "blocked": scan.blocked.count, "top": here === scan.root]
    })
}
let timer = Timer(timeInterval: 0.4, repeats: true) { _ in if let scan, !scan.with({ scan.done }) { show() } else if last != true { last = true; show() } }
var last: Bool? = true
RunLoop.main.add(timer, forMode: .common)
listen { message in
    if let path = message["scan"] as? String {
        scan?.stop()
        let made = Scan(path)
        (scan, here, last) = (made, made.root, false)
        tell(["disk": disk(path)])
        show()
    }
    if let name = message["into"] as? String, let node = scan?.with({ here?.kids.first { $0.name == name && $0.folder } }) { here = node; show() }
    if message["up"] != nil, let node = here?.up { here = node; show() }
    if let name = message["reveal"] as? String, let here { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: here.path).appendingPathComponent(name)]) }
    if let name = message["trash"] as? String, let here, let scan {
        do {
            try FileManager.default.trashItem(at: URL(fileURLWithPath: here.path).appendingPathComponent(name), resultingItemURL: nil)
            scan.with {
                guard let at = here.kids.firstIndex(where: { $0.name == name }) else { return }
                let gone = here.kids.remove(at: at)
                var node: Node? = here
                while let one = node { one.size -= gone.size; node = one.up }
            }
            tell(["trashed": name])
        } catch { tell(["problem": explain(error)]) }
        show()
    }
    if message["privacy"] != nil { NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")!) }
}
stay()
