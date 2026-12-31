// 装应用：验签名、放进“应用程序”、推出安装包。签名没过就停，绝不替用户放行。
import AppKit
import Security

struct Signer { let id: String, team: String, by: String }
enum Signing {
    /// 两道都要过：签名完整，系统也认可（公证过）。
    static func verify(_ app: URL) throws -> Signer {
        var code: SecStaticCode?
        guard SecStaticCodeCreateWithPath(app as CFURL, [], &code) == errSecSuccess, let code else { throw Trouble("failed:unread") }
        var need: SecRequirement?
        SecRequirementCreateWithString("anchor apple generic" as CFString, [], &need)
        let flags = SecCSFlags(rawValue: kSecCSCheckAllArchitectures | kSecCSStrictValidate | kSecCSCheckNestedCode)
        switch SecStaticCodeCheckValidity(code, flags, need) {
        case errSecSuccess: break
        case errSecCSUnsigned: throw Trouble("failed:unsigned")
        case errSecCSReqFailed: throw Trouble("failed:notApple")
        default: throw Trouble("failed:tampered")
        }
        let said = try run("/usr/sbin/spctl", ["-a", "-vv", "-t", "exec", app.path])
        guard passed(said.code, said.err + said.out) else { throw Trouble("failed:notNotarized") }
        var info: CFDictionary?
        guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess, let d = info as? [String: Any], let id = d[kSecCodeInfoIdentifier as String] as? String else { throw Trouble("failed:unread") }
        let leaf = (d[kSecCodeInfoCertificates as String] as? [SecCertificate])?.first.flatMap { SecCertificateCopySubjectSummary($0) as String? } ?? ""
        let by = leaf.replacingOccurrences(of: "^[^:]*: ", with: "", options: .regularExpression).replacingOccurrences(of: " \\([A-Z0-9]{10}\\)$", with: "", options: .regularExpression)
        return Signer(id: id, team: d[kSecCodeInfoTeamIdentifier as String] as? String ?? "", by: by)
    }
    /// 用户把系统的检查关了时，`spctl` 什么都说行，那不算数。
    static func passed(_ code: Int32, _ said: String) -> Bool { code == 0 && !said.contains("override=") }
}
func verifyApp(_ job: Job) throws -> Any {
    let who = try Signing.verify(Installed.bundle(job.text("path")))
    return ["id": who.id, "team": who.team, "by": who.by]
}

// MARK: 安装包

enum Images {
    private static let tool = "/usr/bin/hdiutil"
    /// 现在接着的安装包：文件、磁盘、挂在哪。没挂上的是空的。
    static func attached() -> [(image: String, device: String, place: String?)] {
        guard let said = try? must(tool, ["info", "-plist"]), let all = try? PropertyListSerialization.propertyList(from: Data(said.utf8), format: nil) as? [String: Any] else { return [] }
        return (all["images"] as? [[String: Any]] ?? []).compactMap { one in
            let parts = one["system-entities"] as? [[String: Any]] ?? []
            guard let image = one["image-path"] as? String, let device = parts.compactMap({ $0["dev-entry"] as? String }).min(by: { $0.count < $1.count }) else { return nil }
            return (image, device, parts.compactMap { $0["mount-point"] as? String }.first)
        }
    }
    private static func real(_ path: String) -> String { URL(fileURLWithPath: path).resolvingSymlinksInPath().path }
    static func attach(_ path: String) throws -> String {
        for _ in 0..<2 {
            // 有许可协议的会在这里问，标准输入关着就停下
            let said = try run(tool, ["attach", "-nobrowse", "-readonly", "-noautoopen", "-plist", path])
            if said.code == 0, let all = try? PropertyListSerialization.propertyList(from: Data(said.out.utf8), format: nil) as? [String: Any], let place = (all["system-entities"] as? [[String: Any]])?.compactMap({ $0["mount-point"] as? String }).first { return place }
            // 系统有时没挂上，却留着磁盘，同一个安装包就再也打不开
            for one in attached() where one.place == nil && real(one.image) == real(path) { _ = try? run(tool, ["detach", one.device]) }
        }
        throw Trouble("failed:image")
    }
    /// 访达刚打开它的窗口时推不出，等一下再试。
    @discardableResult
    static func detach(_ place: String, tries: Int = 5) -> Bool {
        for n in 0..<tries {
            if n > 0 { usleep(400_000) }
            if (try? run(tool, ["detach", place]))?.code == 0 { return true }
        }
        return false
    }
    /// 不给用户看的，是别的程序自己在用。
    private static func hidden(_ place: String) -> Bool {
        var about = statfs()
        return statfs(place, &about) != 0 || about.f_flags & UInt32(MNT_DONTBROWSE) != 0
    }
    /// 打开一个 `.dmg`，或者看一个已经接着的（给它挂在哪也行）。`already` 是用户自己打开着的。
    static func open(_ path: String) throws -> (about: [String: Any], place: String, already: Bool) {
        let on = attached().first { $0.place != nil && (real($0.image) == real(path) || $0.place == URL(fileURLWithPath: path).standardizedFileURL.path) }
        guard on != nil || path.lowercased().hasSuffix(".dmg") && Disk.here(path) else { throw Trouble("gone:\(path)") }
        let place = try on?.place ?? attach(path)
        let all = (try? Disk.files.contentsOfDirectory(at: URL(fileURLWithPath: place), includingPropertiesForKeys: [.isSymbolicLinkKey, .isAliasFileKey])) ?? []
        let linked = { (url: URL) in (try? url.resourceValues(forKeys: [.isSymbolicLinkKey, .isAliasFileKey])).map { $0.isSymbolicLink == true || $0.isAliasFile == true } ?? false }
        let link = all.contains { linked($0) && ((try? Disk.files.destinationOfSymbolicLink(atPath: $0.path)) ?? (try? URL(resolvingAliasFileAt: $0, options: [.withoutUI, .withoutMounting]))?.path).map { $0 == "/Applications" || $0 == "/Applications/" } == true }
        let apps = all.filter { $0.pathExtension == "app" && !linked($0) }.map(\.path).sorted()
        return (["place": place, "image": on?.image ?? path, "apps": apps, "link": link, "already": on != nil, "hidden": hidden(place)], place, on != nil)
    }
}
/// 一直开着，工具不要了、停了，就推出；用户自己打开的不推。
func mountImage(_ job: Job) throws {
    let path = try job.text("path")
    DispatchQueue.global(qos: .userInitiated).async {
        do {
            let (about, place, already) = try Images.open(path)
            DispatchQueue.main.async {
                let leave = { if !already, !Images.detach(place, tries: 1) { DispatchQueue.global().async { Images.detach(place) } } }
                if job.stopped { return leave() }
                job.onStop = leave
                job.say(about)
            }
        } catch { DispatchQueue.main.async { job.fail(codeOf(error)) } }
    }
}
/// 推出一个安装包，`trash` 是顺便把文件移到废纸篓。只认安装包，不推别的磁盘。
func ejectImage(_ job: Job) throws -> Any {
    let place = try job.text("place")
    guard let one = Images.attached().first(where: { $0.place == place }) else { throw Trouble("gone:\(place)") }
    guard Images.detach(place) else { return false }
    if job.data["trash"] as? Bool == true, one.image.lowercased().hasSuffix(".dmg") { try Disk.files.trashItem(at: URL(fileURLWithPath: one.image), resultingItemURL: nil) }
    return true
}

// MARK: 放进“应用程序”

enum Installing {
    /// 自检时换掉。
    static var folders = [URL(fileURLWithPath: "/Applications"), FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications")]
    static var verify = Signing.verify
    static var toTrash = { (url: URL) throws -> URL in
        var to: NSURL?
        try Disk.files.trashItem(at: url, resultingItemURL: &to)
        return to! as URL
    }

    /// 一段一段比数字，1.10 比 1.9 新。只管数字，读不懂的不算新。
    static func isNewer(_ a: String, than b: String) -> Bool {
        let split = { (s: String) in s.split(whereSeparator: { !$0.isNumber }).compactMap { Int($0) } }
        let (x, y) = (split(a), split(b))
        for n in 0..<max(x.count, y.count) {
            let (l, r) = (n < x.count ? x[n] : 0, n < y.count ? y[n] : 0)
            if l != r { return l > r }
        }
        return false
    }
    private static let mark = "com.apple.quarantine"
    private static func quarantine(_ path: String) -> Data? {
        let size = getxattr(path, mark, nil, 0, 0, XATTR_NOFOLLOW)
        guard size > 0 else { return nil }
        var data = Data(count: size)
        return data.withUnsafeMutableBytes { getxattr(path, mark, $0.baseAddress, size, 0, XATTR_NOFOLLOW) } == size ? data : nil
    }
    /// `image` 是它从哪个安装包里来的，不是就没有。
    static func install(_ app: URL, image: String?) throws -> [String: Any] {
        let info = Installed.plist(app)
        guard app.pathExtension == "app", let id = info["CFBundleIdentifier"] as? String else { throw Trouble("failed:incomplete") }
        let version = { (d: [String: Any]) in (d["CFBundleShortVersionString"] ?? d["CFBundleVersion"]) as? String ?? "" }
        let build = { (d: [String: Any]) in d["CFBundleVersion"] as? String ?? "" }
        let name = app.deletingPathExtension().lastPathComponent
        let signer = try verify(app)
        // 已经装在哪就还换那里；没装过的放“应用程序”，没权限就放自己的
        let there = folders.map { $0.appendingPathComponent(app.lastPathComponent) }.first { Disk.here($0.path) }
        let folder = there?.deletingLastPathComponent() ?? (Disk.files.isWritableFile(atPath: folders[0].path) ? folders[0] : folders[1])
        var old = ""
        if let there {
            let now = Installed.plist(there)
            old = version(now)
            guard now["CFBundleIdentifier"] as? String == id else { throw Trouble("failed:otherApp \(name)") }
            // 换了开发者的不自动盖掉
            guard let mine = try? verify(there), mine.team == signer.team else { throw Trouble("failed:otherDeveloper \(name)") }
            guard isNewer(version(info), than: old) || version(info) == old && isNewer(build(info), than: build(now)) else { throw Trouble("failed:\(isNewer(old, than: version(info)) ? "older" : "same") \(name) \(old)") }
            guard NSRunningApplication.runningApplications(withBundleIdentifier: id).allSatisfy({ $0.bundleURL?.standardizedFileURL != there.standardizedFileURL }) else { throw Trouble("failed:running \(name)") }
        }
        try Disk.files.createDirectory(at: folder, withIntermediateDirectories: true)
        // 先抄到旁边，验过再换上，中途断了也不会留下半个应用
        let draft = folder.appendingPathComponent(".\(UUID().uuidString).app")
        defer { try? Disk.files.removeItem(at: draft) }
        guard try run("/usr/bin/ditto", [app.path, draft.path]).code == 0 else { throw Trouble("failed:copy") }
        // “从网上下载的”这个记号留着，第一次打开时系统照样会查
        if quarantine(draft.path) == nil, let from = quarantine(app.path) ?? image.flatMap(quarantine) {
            guard from.withUnsafeBytes({ setxattr(draft.path, mark, $0.baseAddress, from.count, 0, XATTR_NOFOLLOW) }) == 0 else { throw Trouble("failed:mark") }
        }
        let again = try verify(draft)
        guard again.id == signer.id, again.team == signer.team else { throw Trouble("failed:copy") }
        let place = there ?? folder.appendingPathComponent(app.lastPathComponent)
        var binned: URL?
        if there != nil { do { binned = try toTrash(place) } catch { throw Trouble("denied:appManagement") } }
        do { try Disk.files.moveItem(at: draft, to: place) } catch {
            if let binned { try? Disk.files.moveItem(at: binned, to: place) }
            throw error
        }
        return ["path": place.path, "id": id, "name": name, "version": version(info), "by": signer.by, "old": old]
    }
}
func installApp(_ job: Job) throws -> Any {
    let app = try Installed.bundle(job.text("from"))
    let image = Images.attached().first { one in one.place.map { app.path.hasPrefix($0 + "/") } == true }?.image
    return try Installing.install(app, image: image)
}
