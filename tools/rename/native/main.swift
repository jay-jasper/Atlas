import AppKit
import ImageIO

let record = dataFolder.appendingPathComponent("last.json")
struct Step: Codable { let from: String, to: String }

/// 先都改成临时名字，再改成新的：互相换名字、只改大小写都不会撞上。中间出错就全部退回去。
func move(_ steps: [Step]) throws {
    let files = FileManager.default
    let old = Set(steps.map { $0.from.lowercased() })
    for step in steps {
        guard files.fileExists(atPath: step.from) else { throw Problem("找不到 \((step.from as NSString).lastPathComponent)，可能已经移走了", "\((step.from as NSString).lastPathComponent) is no longer there") }
        if files.fileExists(atPath: step.to), !old.contains(step.to.lowercased()) { throw Problem("已经有 \((step.to as NSString).lastPathComponent)，什么都没有改", "\((step.to as NSString).lastPathComponent) already exists. Nothing was renamed") }
    }
    var done: [(String, String)] = []
    func go(_ from: String, _ to: String) throws {
        try files.moveItem(atPath: from, toPath: to)
        done.append((from, to))
    }
    do {
        let middle = steps.map { ($0.from as NSString).deletingLastPathComponent + "/.atlas-\(UUID().uuidString)" }
        for (step, name) in zip(steps, middle) { try go(step.from, name) }
        for (step, name) in zip(steps, middle) { try go(name, step.to) }
    } catch {
        for (from, to) in done.reversed() { try? files.moveItem(atPath: to, toPath: from) }
        throw error
    }
}
func day(_ url: URL) -> String {
    let exif = CGImageSourceCreateWithURL(url as CFURL, nil).flatMap { CGImageSourceCopyPropertiesAtIndex($0, 0, nil) as? [CFString: Any] }?[kCGImagePropertyExifDictionary] as? [CFString: Any]
    if let taken = exif?[kCGImagePropertyExifDateTimeOriginal] as? String, taken.count >= 10 { return taken.prefix(10).replacingOccurrences(of: ":", with: "-") }
    let made = (try? url.resourceValues(forKeys: [.creationDateKey]))?.creationDate ?? Date()
    let format = DateFormatter()
    (format.locale, format.dateFormat) = (Locale(identifier: "en_US_POSIX"), "yyyy-MM-dd")
    return format.string(from: made)
}

filesTool([
    "dates": { _ in
        let paths = try JSONSerialization.jsonObject(with: given()) as? [String] ?? []
        return paths.map { day(URL(fileURLWithPath: $0)) }
    },
    "undo": { _ in
        guard let data = try? Data(contentsOf: record) else { throw Problem("没有能撤销的", "Nothing to undo") }
        let steps = try JSONDecoder().decode([Step].self, from: data)
        try move(steps.map { Step(from: $0.to, to: $0.from) })
        try FileManager.default.removeItem(at: record)
        return steps.count
    },
]) { files, input in
    guard let names = input["names"] as? [String: String] else { throw Problem("names") }
    let steps = files.compactMap { file in
        names[file.path].map { Step(from: file.path, to: file.deletingLastPathComponent().path + "/" + $0) }
    }
    // 先记下来再改，改到一半断电也能撤销
    let previous = try? Data(contentsOf: record)
    try JSONEncoder().encode(steps).write(to: record, options: .atomic)
    do { try move(steps) } catch {
        if let previous { try? previous.write(to: record) } else { try? FileManager.default.removeItem(at: record) }
        throw error
    }
    return files.map { file in (file, .success(Made(out: names[file.path].map { file.deletingLastPathComponent().appendingPathComponent($0) }, note: names[file.path] ?? say("没有变", "Unchanged")))) }
}
