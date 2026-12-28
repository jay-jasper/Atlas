import AppKit

/// 分卷的全部文件。`.part1.rar`、`.r00`、`.7z.001` 都从第一卷开始读。
func volumes(_ url: URL) -> [URL] {
    let (folder, name) = (url.deletingLastPathComponent(), url.lastPathComponent)
    let around = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
    func all(_ pattern: String) -> [URL] {
        around.filter { $0.range(of: "^\(pattern)$", options: [.regularExpression, .caseInsensitive]) != nil }
            .sorted { $0.localizedStandardCompare($1) == .orderedAscending }.map { folder.appendingPathComponent($0) }
    }
    let safe = { (text: Substring) in NSRegularExpression.escapedPattern(for: String(text)) }
    if let part = name.range(of: #"\.part\d+\.rar$"#, options: [.regularExpression, .caseInsensitive]) { return all(safe(name[..<part.lowerBound]) + #"\.part\d+\.rar"#) }
    if let part = name.range(of: #"\.\d{3}$"#, options: .regularExpression) { return all(safe(name[..<part.lowerBound]) + #"\.\d{3}"#) }
    if let part = name.range(of: #"\.r(ar|\d\d)$"#, options: [.regularExpression, .caseInsensitive]) {
        let base = safe(name[..<part.lowerBound])
        let rest = all(base + #"\.r\d\d"#)
        if !rest.isEmpty { return all(base + #"\.rar"#) + rest }
    }
    return [url]
}

/// 从头读一遍压缩包。`each` 返回 `false` 就停。
func read(_ url: URL, _ password: String, _ each: (Handle, Handle) throws -> Bool) throws {
    let reader = archive_read_new()!
    defer { archive_read_free(reader) }
    archive_read_support_filter_all(reader)
    archive_read_support_format_all(reader)
    if !password.isEmpty { archive_read_add_passphrase(reader, password) }
    var names: [UnsafePointer<CChar>?] = volumes(url).map { UnsafePointer(strdup($0.path)) } + [nil]
    defer { for name in names { free(UnsafeMutablePointer(mutating: name)) } }
    guard archive_read_open_filenames(reader, &names, 1 << 16) == OK else {
        throw Problem(FileManager.default.isReadableFile(atPath: url.path) ? say("不是能打开的压缩包", "Not an archive that can be opened") : say("读不了这个文件", "Can’t read this file"))
    }
    var entry: Handle?
    while true {
        let code = archive_read_next_header(reader, &entry)
        if code == EOFF { return }
        guard code == OK || code == WARN, let entry else { throw explain(reader) }
        if try !each(reader, entry) { return }
    }
}
func explain(_ handle: Handle?) -> Problem {
    let text = why(handle).lowercased()
    if text.contains("passphrase") || text.contains("password") { return Problem("password") }
    if text.contains("encrypt") { return Problem("系统自带的解压不支持这种加密（加密的 7z 和 RAR）", "macOS’s own extractor can’t open this kind of encryption (encrypted 7z and RAR)") }
    if text.contains("truncated") || text.contains("damaged") || text.contains("crc") || text.contains("checksum") { return Problem("压缩包不完整或者坏了：\(why(handle))", "The archive is incomplete or damaged: \(why(handle))") }
    return Problem(why(handle))
}
func raw(_ entry: Handle) -> Data { archive_entry_pathname(entry).map { Data(bytes: $0, count: strlen($0)) } ?? Data() }

func code(_ kind: CFStringEncodings) -> String.Encoding { String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(kind.rawValue))) }
/// 文件名是什么编码。包里没写时按内容猜，不看系统语言。
func encoding(_ names: [Data]) -> String.Encoding {
    let all = names.reduce(into: Data()) { $0 += $1 + [10] }
    if String(data: all, encoding: .utf8) != nil { return .utf8 }
    // 每种编码里，常用字都集中在一段。按哪种读，落在常用字里的最多，就是哪种
    func common(_ kind: CFStringEncodings, _ a: UInt8, _ b: UInt8) -> Bool {
        switch kind {
        case .GB_18030_2000: a >= 0xB0 && a <= 0xD7 && b >= 0xA1
        case .big5: a >= 0xA4 && a <= 0xC6
        default: (a == 0x82 && b >= 0x9F) || (a == 0x83 && b <= 0x96) || (a >= 0x88 && a <= 0x97) || a == 0x81
        }
    }
    let kinds: [CFStringEncodings] = [.GB_18030_2000, .big5, .shiftJIS]
    let bytes = [UInt8](all)
    var best = (kinds[0], 0.0)
    for kind in kinds {
        guard String(data: all, encoding: code(kind)) != nil else { continue }
        var (at, good, count) = (0, 0, 0)
        while at < bytes.count {
            guard bytes[at] >= 0x80, at + 1 < bytes.count else { at += 1; continue }
            count += 1
            if common(kind, bytes[at], bytes[at + 1]) { good += 1 }
            at += 2
        }
        let part = Double(good) / Double(max(count, 1))
        if part > best.1 { best = (kind, part) }
        // 韩文和简体中文用同一段，但韩文只到 C8；中文有三成多在后面
        if kind == .GB_18030_2000, count >= 10, part > 0.95, String(data: all, encoding: code(.EUC_KR))?.unicodeScalars.contains(where: { $0.value > 0x7F && !(0xAC00...0xD7A3).contains($0.value) }) == false { return code(.EUC_KR) }
    }
    return code(best.0)
}
func nameOf(_ raw: Data, _ unicode: String?, _ encoding: String.Encoding) -> String {
    if encoding != .utf8, let text = String(data: raw, encoding: .utf8) ?? String(data: raw, encoding: encoding) { return text }
    return unicode ?? String(data: raw, encoding: encoding) ?? String(decoding: raw, as: UTF8.self)
}
func nameOf(_ entry: Handle, _ encoding: String.Encoding) -> String { nameOf(raw(entry), archive_entry_pathname_utf8(entry).map { String(cString: $0) }, encoding) }
struct Packed {
    let name: String
    let size: Int64
    let folder: Bool
    let locked: Bool
    let time: Int
}
func entries(_ url: URL) throws -> (list: [Packed], encoding: String.Encoding) {
    var found: [(raw: Data, unicode: String?, entry: Packed)] = []
    try read(url, "") { _, entry in
        let unicode = archive_entry_pathname_utf8(entry).map { String(cString: $0) }
        found.append((raw(entry), unicode, Packed(name: "", size: archive_entry_size(entry), folder: archive_entry_filetype(entry) == S_IFDIR, locked: archive_entry_is_encrypted(entry) == 1, time: archive_entry_mtime(entry))))
        return found.count < 200_000
    }
    let encoding = encoding(found.map(\.raw))
    let list = found.map { raw, unicode, one in Packed(name: nameOf(raw, unicode, encoding), size: one.size, folder: one.folder, locked: one.locked, time: one.time) }
    return (list, encoding)
}
/// Mac 压缩时塞进去的没用的东西。
func junk(_ name: String) -> Bool { name.hasPrefix("__MACOSX/") || name.hasSuffix(".DS_Store") }

/// 只留在目标文件夹里的路径。带 `..` 的直接不要，开头的 `/` 和盘符去掉。
func inside(_ name: String) -> String? {
    let parts = name.replacingOccurrences(of: "\\", with: "/").split(separator: "/").filter { $0 != "." }
    guard !parts.isEmpty, !parts.contains("..") else { return nil }
    return parts.map { $0.replacingOccurrences(of: ":", with: "_") }.joined(separator: "/")
}

/// 解开。`only` 是只要哪几个，空的就全要；选了文件夹，里面的都要。返回解到了哪。
func extract(_ url: URL, _ password: String, _ only: [String], to folder: URL, _ step: (Double) -> Void) throws -> URL {
    let (list, encoding) = try entries(url)
    let need = list.reduce(Int64(0)) { $0 + max(0, $1.size) }
    let free = (try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]))?.volumeAvailableCapacityForImportantUsage ?? .max
    guard only.isEmpty == false || need < free else { throw Problem("解开要 \(sizeText(Int(need)))，磁盘不够", "It needs \(sizeText(Int(need))) and the disk doesn’t have that much") }
    if password.isEmpty, list.contains(where: \.locked) { throw Problem("password") }
    let whole = volumes(url).reduce(0) { $0 + size($1) }
    let place = temporary(beside: folder.appendingPathComponent("x"))
    try FileManager.default.createDirectory(at: place, withIntermediateDirectories: false)
    let writer = archive_write_disk_new()
    defer { archive_write_free(writer) }
    // 时间、权限；不跟着包里的符号链接往外写，也不往上级走。绝对路径在 inside 里去掉了
    archive_write_disk_set_options(writer, 0x0002 | 0x0004 | 0x0100 | 0x0200)
    let wanted = Set(only)
    var (count, skipped) = (0, 0)
    try read(url, password) { reader, entry in
        let name = nameOf(entry, encoding)
        if junk(name) { return true }
        if !wanted.isEmpty, !wanted.contains(name), !wanted.contains(where: { $0.hasSuffix("/") && name.hasPrefix($0) }) { return true }
        // 硬链接指向包里的别的文件，单独取没有意义，也可能指到外面
        guard let path = inside(name), archive_entry_hardlink(entry) == nil else { skipped += 1; return true }
        archive_entry_set_pathname(entry, place.path + "/" + path)
        archive_entry_set_perm(entry, archive_entry_filetype(entry) == S_IFDIR ? 0o755 : 0o644 | (mode_t(archive_entry_mode(entry)) & 0o111))
        guard archive_write_header(writer, entry) >= WARN else { throw explain(writer) }
        if archive_entry_filetype(entry) == S_IFREG {
            var (block, length, offset) = (UnsafeRawPointer?.none, 0, Int64(0))
            while true {
                let code = archive_read_data_block(reader, &block, &length, &offset)
                if code == EOFF { break }
                guard code >= WARN else { throw explain(reader) }
                guard archive_write_data_block(writer, block, length, offset) >= Int(WARN) else { throw explain(writer) }
                step(Double(archive_filter_bytes(reader, -1)) / Double(max(whole, 1)))
            }
        }
        guard archive_write_finish_entry(writer) >= WARN else { throw explain(writer) }
        count += 1
        return true
    }
    guard count > 0 else { throw Problem("里面没有能解出来的文件", "There’s nothing to extract") }
    // 从网上下载的压缩包，解出来的也算从网上下载的，系统打开前照样会检查
    carry(url, to: place)
    let top = try FileManager.default.contentsOfDirectory(at: place, includingPropertiesForKeys: nil)
    if top.count == 1 { return try keep(top[0], as: folder.appendingPathComponent(top[0].lastPathComponent)) }
    var base = url.lastPathComponent
    while let end = base.range(of: #"\.(zip|zipx|rar|7z|tar|gz|tgz|bz2|tbz|xz|txz|zst|part\d+|\d{3}|r\d\d|cbz|cbr|jar|iso|cpio|xar|lzma)$"#, options: [.regularExpression, .caseInsensitive]) { base.removeSubrange(end) }
    return try keep(place, as: folder.appendingPathComponent(base.isEmpty ? "Archive" : base))
}
@_silgen_name("archive_entry_mode") func archive_entry_mode(_: Handle?) -> mode_t

func carry(_ from: URL, to folder: URL) {
    let name = "com.apple.quarantine"
    let length = getxattr(from.path, name, nil, 0, 0, 0)
    guard length > 0 else { return }
    var mark = [UInt8](repeating: 0, count: length)
    getxattr(from.path, name, &mark, length, 0, 0)
    for case let file as URL in FileManager.default.enumerator(at: folder, includingPropertiesForKeys: nil) ?? .init() { setxattr(file.path, name, mark, length, 0, XATTR_NOFOLLOW) }
}

/// 打包。文件名统一写成 UTF-8 的合成写法，Windows 上也不乱码。
func pack(_ files: [URL], _ kind: String, _ password: String) throws -> URL {
    let writer = archive_write_new()
    defer { archive_write_free(writer) }
    let tar = kind == "tar.gz"
    guard archive_write_set_format_by_name(writer, tar ? "pax" : kind == "7z" ? "7zip" : "zip") == OK else { throw explain(writer) }
    if tar { archive_write_add_filter_gzip(writer) } else if kind == "zip" { _ = archive_write_set_options(writer, "zip:hdrcharset=UTF-8") }
    if !password.isEmpty {
        guard kind == "zip", archive_write_set_options(writer, "zip:encryption=aes256") == OK, archive_write_set_passphrase(writer, password) == OK else { throw Problem("只有 zip 能加密码", "Only zip can have a password") }
    }
    let name = files.count == 1 ? files[0].lastPathComponent : files[0].deletingLastPathComponent().lastPathComponent
    let file = temporary(beside: files[0])
    guard archive_write_open_filename(writer, file.path) == OK else { throw explain(writer) }
    var all: [(URL, String)] = []
    let keys: [URLResourceKey] = [.isDirectoryKey, .isSymbolicLinkKey, .fileSizeKey, .contentModificationDateKey]
    for top in files {
        all.append((top, top.lastPathComponent))
        guard try top.resourceValues(forKeys: Set(keys)).isDirectory == true else { continue }
        var failed: Error?
        let inside = FileManager.default.enumerator(at: top, includingPropertiesForKeys: keys, errorHandler: { failed = $1; return false })
        for case let one as URL in inside ?? .init() where one.lastPathComponent != ".DS_Store" {
            all.append((one, top.lastPathComponent + one.standardizedFileURL.path.dropFirst(top.standardizedFileURL.path.count)))
        }
        if let failed { throw failed } // 少装一个也不能当作装好了
    }
    let whole = all.reduce(0) { $0 + size($1.0) }
    var done = 0
    var buffer = [UInt8](repeating: 0, count: 1 << 18)
    for (url, path) in all {
        let values = try url.resourceValues(forKeys: Set(keys))
        let entry = archive_entry_new()
        defer { archive_entry_free(entry) }
        let (link, folder) = (values.isSymbolicLink == true, values.isDirectory == true)
        archive_entry_set_pathname(entry, path.precomposedStringWithCanonicalMapping + (folder && !link ? "/" : ""))
        archive_entry_set_filetype(entry, UInt32(link ? S_IFLNK : folder ? S_IFDIR : S_IFREG))
        var about = stat()
        lstat(url.path, &about)
        archive_entry_set_perm(entry, about.st_mode & 0o777)
        archive_entry_set_mtime(entry, about.st_mtimespec.tv_sec, 0)
        if link { archive_entry_set_symlink(entry, try FileManager.default.destinationOfSymbolicLink(atPath: url.path)) }
        archive_entry_set_size(entry, link || folder ? 0 : Int64(about.st_size))
        guard archive_write_header(writer, entry) >= WARN else { throw explain(writer) }
        guard !link, !folder else { continue }
        guard let input = fopen(url.path, "r") else { throw Problem("读不了 \(url.lastPathComponent)", "Can’t read \(url.lastPathComponent)") }
        defer { fclose(input) }
        while case let n = fread(&buffer, 1, buffer.count, input), n > 0 {
            guard archive_write_data(writer, buffer, n) >= 0 else { throw explain(writer) }
            done += n
            progress(Double(done) / Double(max(whole, 1)), url.lastPathComponent)
        }
    }
    guard archive_write_close(writer) == OK else { throw explain(writer) }
    return try keep(file, as: files[0].deletingLastPathComponent().appendingPathComponent("\(name).\(kind)"))
}

setlocale(LC_CTYPE, "en_US.UTF-8")
filesTool([
    "list": { args in
        let (list, _) = try entries(URL(fileURLWithPath: args.first ?? ""))
        return list.filter { !junk($0.name) }.map { ["name": $0.name, "size": $0.size, "folder": $0.folder, "locked": $0.locked, "time": $0.time] as [String: Any] }
    },
]) { files, input in
    let password = input["password"] as? String ?? ""
    if let kind = input["kind"] as? String {
        guard !files.isEmpty else { throw Problem("没有文件", "No files") }
        let place = try pack(files, kind, password)
        return files.enumerated().map { n, file in (file, .success(Made(out: n == 0 ? place : nil, note: n == 0 ? "\(place.lastPathComponent)  \(sizeText(size(place)))" : ""))) }
    }
    return each(files, { url, input, step in
        let place = try extract(url, password, input["only"] as? [String] ?? [], to: url.deletingLastPathComponent(), step)
        return Made(out: place, note: place.lastPathComponent)
    }, input)
}
