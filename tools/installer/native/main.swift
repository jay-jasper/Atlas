// 双击安装包就装好：验签名、放进“应用程序”、推出安装包。签名没过就停，镜像留着，绝不替用户放行。
import AppKit
import Security

/// 一段一段比数字，1.10 比 1.9 新。只管数字，读不懂的不算新。
func isNewer(_ a: String, than b: String) -> Bool {
    let split = { (s: String) in s.split(whereSeparator: { !$0.isNumber }).compactMap { Int($0) } }
    let (x, y) = (split(a), split(b))
    for n in 0..<max(x.count, y.count) {
        let (l, r) = (n < x.count ? x[n] : 0, n < y.count ? y[n] : 0)
        if l != r { return l > r }
    }
    return false
}
struct Signature { let id: String, team: String, by: String }
let unsafe = { (zh: String, en: String) in Problem("没有装：\(zh)。来源可靠的话，你可以自己从安装包里拖进去", "Not installed: \(en). If you trust it, you can drag the app out of the disk image yourself") }
/// 两道都要过：签名完整，系统也认可（公证过）。
func verify(_ app: URL) throws -> Signature {
    var code: SecStaticCode?
    guard SecStaticCodeCreateWithPath(app as CFURL, [], &code) == errSecSuccess, let code else { throw unsafe("读不到它的签名", "its signature can’t be read") }
    var need: SecRequirement?
    SecRequirementCreateWithString("anchor apple generic" as CFString, [], &need)
    let flags = SecCSFlags(rawValue: kSecCSCheckAllArchitectures | kSecCSStrictValidate | kSecCSCheckNestedCode)
    switch SecStaticCodeCheckValidity(code, flags, need) {
    case errSecSuccess: break
    case errSecCSUnsigned: throw unsafe("它没有签名，看不出是谁做的", "it isn’t signed, so there’s no telling who made it")
    case errSecCSReqFailed: throw unsafe("它不是用苹果认可的证书签名的", "it isn’t signed with a certificate Apple recognizes")
    default: throw unsafe("它的签名坏了，可能被改过", "its signature is broken, so it may have been changed")
    }
    let said = try run("/usr/sbin/spctl", ["-a", "-vv", "-t", "exec", app.path])
    guard passed(said.code, said.err + said.out) else { throw unsafe("macOS 没有认可它，可能没有经过苹果公证", "macOS doesn’t accept it. It may not be notarized by Apple") }
    var info: CFDictionary?
    guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess, let d = info as? [String: Any], let id = d[kSecCodeInfoIdentifier as String] as? String else { throw unsafe("读不到它的签名", "its signature can’t be read") }
    let leaf = (d[kSecCodeInfoCertificates as String] as? [SecCertificate])?.first.flatMap { SecCertificateCopySubjectSummary($0) as String? } ?? ""
    let by = leaf.replacingOccurrences(of: "^[^:]*: ", with: "", options: .regularExpression).replacingOccurrences(of: " \\([A-Z0-9]{10}\\)$", with: "", options: .regularExpression)
    return Signature(id: id, team: d[kSecCodeInfoTeamIdentifier as String] as? String ?? "", by: by)
}
/// 用户把系统的检查关了时，`spctl` 什么都说行，那不算数。
func passed(_ code: Int32, _ said: String) -> Bool { code == 0 && !said.contains("override=") }

// MARK: 安装包里有什么

struct Pack { let volume: URL, image: String }
/// 现在接着的安装包：文件、磁盘、挂在哪。没挂上的是空的。
func attached() -> [(image: String, device: String, place: String?)] {
    guard let said = try? must("/usr/bin/hdiutil", ["info", "-plist"]), let all = try? PropertyListSerialization.propertyList(from: Data(said.utf8), format: nil) as? [String: Any] else { return [] }
    return (all["images"] as? [[String: Any]] ?? []).compactMap { one in
        let parts = one["system-entities"] as? [[String: Any]] ?? []
        guard let image = one["image-path"] as? String, let device = parts.compactMap({ $0["dev-entry"] as? String }).min(by: { $0.count < $1.count }) else { return nil }
        return (image, device, parts.compactMap { $0["mount-point"] as? String }.first)
    }
}
/// 从哪个 dmg 打开的；不是 dmg 就没有。
func pack(_ volume: URL) -> Pack? {
    let place = volume.standardizedFileURL.path
    return attached().first { $0.place == place }.map { Pack(volume: volume, image: $0.image) }
}
/// 不给用户看的，是别的程序自己在用。
func hidden(_ volume: URL) -> Bool {
    var about = statfs()
    return statfs(volume.path, &about) != 0 || about.f_flags & UInt32(MNT_DONTBROWSE) != 0
}
func inside(_ volume: URL) -> (apps: [URL], link: Bool) {
    let all = (try? FileManager.default.contentsOfDirectory(at: volume, includingPropertiesForKeys: [.isSymbolicLinkKey, .isAliasFileKey])) ?? []
    let linked = { (url: URL) in (try? url.resourceValues(forKeys: [.isSymbolicLinkKey, .isAliasFileKey])).map { $0.isSymbolicLink == true || $0.isAliasFile == true } ?? false }
    let link = all.contains { linked($0) && ((try? FileManager.default.destinationOfSymbolicLink(atPath: $0.path)) ?? (try? URL(resolvingAliasFileAt: $0, options: [.withoutUI, .withoutMounting]))?.path).map { $0 == "/Applications" || $0 == "/Applications/" } == true }
    return (all.filter { $0.pathExtension == "app" && !linked($0) }, link)
}

// MARK: 装

var folders = [URL(fileURLWithPath: "/Applications"), FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications")]
let files = FileManager.default
let denied = Problem("系统没让 Atlas 换掉旧的。到“系统设置 › 隐私与安全性 › App 管理”里允许 Atlas，再试一次", "macOS didn’t let Atlas replace the old version. Allow Atlas under System Settings › Privacy & Security › App Management, then try again")
func quarantine(_ url: URL) -> Data? {
    let size = getxattr(url.path, "com.apple.quarantine", nil, 0, 0, XATTR_NOFOLLOW)
    guard size > 0 else { return nil }
    var data = Data(count: size)
    return data.withUnsafeMutableBytes { getxattr(url.path, "com.apple.quarantine", $0.baseAddress, size, 0, XATTR_NOFOLLOW) } == size ? data : nil
}
struct Done { let app: URL, name: String, version: String, by: String, old: String }
func install(_ app: URL, from pack: Pack) throws -> Done {
    guard let bundle = Bundle(url: app), let id = bundle.bundleIdentifier else { throw Problem("这个应用不完整", "This app is incomplete") }
    let version = { (b: Bundle?) in (b?.infoDictionary?["CFBundleShortVersionString"] ?? b?.infoDictionary?["CFBundleVersion"]) as? String ?? "" }
    let build = { (b: Bundle?) in b?.infoDictionary?["CFBundleVersion"] as? String ?? "" }
    let name = app.deletingPathExtension().lastPathComponent
    let signature = try verify(app)
    // 已经装在哪就还换那里；没装过的放“应用程序”，没权限就放自己的
    let there = folders.map { $0.appendingPathComponent(app.lastPathComponent) }.first { files.fileExists(atPath: $0.path) }
    let folder = there?.deletingLastPathComponent() ?? (files.isWritableFile(atPath: folders[0].path) ? folders[0] : folders[1])
    var old = ""
    if let there {
        let now = Bundle(path: there.path)
        old = version(now)
        guard now?.bundleIdentifier == id else { throw Problem("没有装：“应用程序”里有一个同名的 \(name)，但不是同一个应用", "Not installed: there’s a different app called \(name) in Applications") }
        // 换了开发者的不自动盖掉
        guard let mine = try? verify(there), mine.team == signature.team else { throw Problem("没有装：已经装着的 \(name) 是别的开发者签名的。确定要换的话，自己拖进去", "Not installed: the \(name) you have is signed by a different developer. If you’re sure, drag the new one over yourself") }
        let newer = isNewer(version(bundle), than: old) || version(bundle) == old && isNewer(build(bundle), than: build(now))
        guard newer else { throw Problem(isNewer(old, than: version(bundle)) ? say("没有装：已经装着更新的 \(name) \(old)", "Not installed: you already have a newer \(name), \(old)") : say("\(name) \(old) 已经装好了，和安装包里的一样", "\(name) \(old) is already installed. It’s the same version")) }
        guard NSRunningApplication.runningApplications(withBundleIdentifier: id).allSatisfy({ $0.bundleURL?.standardizedFileURL != there.standardizedFileURL }) else { throw Problem("\(name) 正开着。退出它，再打开一次安装包", "\(name) is running. Quit it, then open the disk image again") }
    }
    try files.createDirectory(at: folder, withIntermediateDirectories: true)
    // 先抄到旁边，验过再换上，中途断了也不会留下半个应用
    let draft = folder.appendingPathComponent(".\(UUID().uuidString).app")
    defer { try? files.removeItem(at: draft) }
    try must("/usr/bin/ditto", [app.path, draft.path])
    // “从网上下载的”这个记号留着，第一次打开时系统照样会查
    if quarantine(draft) == nil, let mark = quarantine(app) ?? quarantine(URL(fileURLWithPath: pack.image)) {
        guard mark.withUnsafeBytes({ setxattr(draft.path, "com.apple.quarantine", $0.baseAddress, mark.count, 0, XATTR_NOFOLLOW) }) == 0 else { throw Problem("没有装：记不下它是从网上下载的", "Not installed: couldn’t keep its download mark") }
    }
    let again = try verify(draft)
    guard again.id == signature.id, again.team == signature.team else { throw unsafe("抄过来以后对不上", "the copy doesn’t match") }
    let place = there ?? folder.appendingPathComponent(app.lastPathComponent)
    var binned: NSURL?
    if there != nil { do { try files.trashItem(at: place, resultingItemURL: &binned) } catch { throw denied } }
    do { try files.moveItem(at: draft, to: place) } catch {
        if let binned { try? files.moveItem(at: binned as URL, to: place) }
        throw error
    }
    return Done(app: place, name: name, version: version(bundle), by: signature.by, old: old)
}
/// 推出安装包，按用户说的扔掉它。
func leave(_ pack: Pack, bin: Bool) {
    for _ in 0..<5 {
        if (try? run("/usr/bin/hdiutil", ["detach", pack.volume.path]))?.code == 0 {
            if bin { try? files.trashItem(at: URL(fileURLWithPath: pack.image), resultingItemURL: nil) }
            return
        }
        usleep(400_000) // 访达刚打开它的窗口，等一下
    }
}
func work(_ pack: Pack, app: URL, bin: Bool, open: Bool) throws -> [String: Any] {
    let done = try install(app, from: pack)
    leave(pack, bin: bin)
    if open { DispatchQueue.main.async { NSWorkspace.shared.openApplication(at: done.app, configuration: .init()) } }
    return ["path": done.app.path, "name": done.name, "version": done.version, "by": done.by, "old": done.old]
}
func attach(_ url: URL) throws -> String {
    for _ in 0..<2 {
        // 有许可协议的会在这里问，标准输入关着就停下
        let said = try run("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-plist", url.path])
        if said.code == 0, let all = try? PropertyListSerialization.propertyList(from: Data(said.out.utf8), format: nil) as? [String: Any], let place = (all["system-entities"] as? [[String: Any]])?.compactMap({ $0["mount-point"] as? String }).first { return place }
        // 系统有时没挂上，却留着磁盘，同一个安装包就再也打不开
        for one in attached() where one.place == nil && URL(fileURLWithPath: one.image).resolvingSymlinksInPath() == url.resolvingSymlinksInPath() { _ = try? run("/usr/bin/hdiutil", ["detach", one.device]) }
    }
    throw Problem("打不开这个安装包。它可能坏了、有密码，或者要先同意许可协议，双击它看看", "Couldn’t open this disk image. It may be damaged, locked, or need you to accept a license first. Double-click it to see")
}
/// 用户点名要装的：文件还没打开就先打开。
func byHand(_ path: String, bin: Bool, open: Bool) throws -> [String: Any] {
    let url = URL(fileURLWithPath: path)
    guard url.pathExtension.lowercased() == "dmg" else { throw Problem("只管 .dmg。别的安装包双击它，照它说的做", "Only .dmg files. Double-click other installers and follow their steps") }
    let image = url.resolvingSymlinksInPath().path
    let mine = { (path: String) in URL(fileURLWithPath: path).resolvingSymlinksInPath().path == image }
    // 用户已经打开着的就用那个，没装成也不替他推出
    let already = attached().first { mine($0.image) && $0.place != nil }?.place
    let place = try already ?? attach(url)
    let pack = Pack(volume: URL(fileURLWithPath: place), image: url.path)
    do {
        let (apps, _) = inside(pack.volume)
        guard apps.count == 1 else { throw apps.isEmpty ? Problem("里面没有能直接放进去的应用。双击它，照里面说的装", "There’s no app to copy in it. Double-click it and follow its steps") : Problem("里面有 \(apps.count) 个应用，双击它自己挑", "It has \(apps.count) apps. Double-click it to choose") }
        return try work(pack, app: apps[0], bin: bin, open: open)
    } catch { if already == nil { leave(pack, bin: false) }; throw error }
}

if CommandLine.arguments.dropFirst().first == "stay" {
    var (bin, start) = (false, false)
    let line = DispatchQueue(label: "install", qos: .userInitiated)
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didMountNotification, object: nil, queue: .main) { note in
        guard let volume = note.userInfo?[NSWorkspace.volumeURLUserInfoKey] as? URL, !hidden(volume) else { return }
        line.async {
            // 只认最常见的样子：一个应用，旁边是“应用程序”的替身。别的让用户自己来，不出声
            guard let pack = pack(volume) else { return }
            let (apps, link) = inside(volume)
            guard link, apps.count == 1 else { return }
            tell(["doing": apps[0].deletingPathExtension().lastPathComponent])
            do { tell(["done": try work(pack, app: apps[0], bin: bin, open: start)]) } catch { tell(["stopped": explain(error)]) }
        }
    }
    listen { m in
        bin = m["bin"] as? Bool ?? bin
        start = m["open"] as? Bool ?? start
    }
    stay()
}
once([
    "install": { a in try byHand(a[0], bin: a.contains("bin"), open: a.contains("open")) },
    // 测试用：装到指定的文件夹
    "try": { a in folders = [URL(fileURLWithPath: a[1])]; return try byHand(a[0], bin: false, open: false) },
    "reveal": { a in NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: a[0])]); return true },
    "open": { a in guard a[0].hasSuffix(".app") else { throw Problem("打不开", "Can’t open it") }; return NSWorkspace.shared.open(URL(fileURLWithPath: a[0])) },
    "check": { _ in [isNewer("1.10", than: "1.9"), !isNewer("1.2.0", than: "1.2"), isNewer("2.0 (5)", than: "1.9.9"), !isNewer("x", than: "1"), passed(0, "x: accepted\nsource=Notarized Developer ID"), !passed(0, "x: accepted\noverride=security disabled"), !passed(3, "x: rejected")] },
])
