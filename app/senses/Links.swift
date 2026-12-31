// 替用户分流链接：登记成默认浏览器的小应用、规则、换回原来的。
import AppKit

private func place(_ job: Job) throws -> URL { URL(fileURLWithPath: try job.text("home")) }
private func rulesFile(_ job: Job) throws -> URL { try place(job).appendingPathComponent("links.json") }
private func appFolder(_ job: Job) throws -> URL { try place(job).appendingPathComponent("Atlas Links.app") }
private func defaultBrowser() -> URL? { NSWorkspace.shared.urlForApplication(toOpen: URL(string: "https://example.com")!) }
private func idOf(_ app: URL?) -> String { app.flatMap { Bundle(url: $0)?.bundleIdentifier } ?? "" }

/// 现在是不是由它接，规则，和有哪些浏览器。
func linksNow(_ job: Job) throws -> Any {
    let (now, own) = (defaultBrowser(), try appFolder(job).resolvingSymlinksInPath().path)
    let mine = idOf(now) == linksID && now?.resolvingSymlinksInPath().path == own
    return ["on": mine, "rules": try JSONSerialization.jsonObject(with: JSONEncoder().encode(readRules(rulesFile(job)))), "browsers": browsers().map { one in
        ["id": one.id, "name": one.name, "icon": picture(NSWorkspace.shared.icon(forFile: one.url.path), 40) ?? "", "profiles": one.profiles.map { ["folder": $0.folder, "name": $0.name] }] as [String: Any]
    }]
}
func saveLinks(_ job: Job) throws -> Any? {
    let rules = try JSONDecoder().decode(Rules.self, from: JSONSerialization.data(withJSONObject: job.data["rules"] ?? [:]))
    try writeRules(rules, rulesFile(job))
    return nil
}

/// 做出那个小应用，放在工具自己的文件夹里。工具删掉，它也没了，系统会换回别的浏览器。
func buildLinks(_ bundle: URL, home: URL, chinese: Bool) throws {
    guard let program = Bundle.main.executableURL?.resolvingSymlinksInPath().deletingLastPathComponent().appendingPathComponent("atlas-links"), FileManager.default.fileExists(atPath: program.path) else { throw Trouble("failed:atlas-links is missing") }
    let contents = bundle.appendingPathComponent("Contents")
    try? FileManager.default.removeItem(at: bundle)
    try FileManager.default.createDirectory(at: contents.appendingPathComponent("MacOS"), withIntermediateDirectories: true)
    try FileManager.default.copyItem(at: program, to: contents.appendingPathComponent("MacOS/links"))
    let types: [[String: Any]] = [["CFBundleTypeRole": "Viewer", "LSHandlerRank": "Alternate", "LSItemContentTypes": ["public.html", "public.xhtml"]]]
    let info: [String: Any] = [
        "CFBundleIdentifier": linksID, "CFBundleName": "Atlas Links", "CFBundleDisplayName": chinese ? "Atlas 链接分流" : "Atlas Links", "CFBundleExecutable": "links", "CFBundlePackageType": "APPL",
        "CFBundleVersion": "1", "CFBundleShortVersionString": "1.0", "LSUIElement": true, "LSMinimumSystemVersion": "14.0", "NSHighResolutionCapable": true, "AtlasData": home.path, "AtlasLanguage": chinese ? "zh" : "en",
        "CFBundleURLTypes": [["CFBundleURLName": "Web", "CFBundleTypeRole": "Viewer", "CFBundleURLSchemes": ["http", "https"]]], "CFBundleDocumentTypes": types,
    ]
    try PropertyListSerialization.data(fromPropertyList: info, format: .xml, options: 0).write(to: contents.appendingPathComponent("Info.plist"))
    try must("/usr/bin/codesign", ["--force", "--sign", "-", bundle.path])
}
/// 系统会自己弹窗问用户换不换。
private func use(_ app: URL) throws {
    let answered = DispatchSemaphore(value: 0)
    var wrong: Error?
    NSWorkspace.shared.setDefaultApplication(at: app, toOpenURLsWithScheme: "http") { wrong = $0; answered.signal() }
    guard answered.wait(timeout: .now() + 120) == .success else { throw Trouble("limit:time") }
    if let error = wrong as NSError? { throw Trouble(error.code == -128 || error.domain == NSCocoaErrorDomain ? "failed:links.kept" : "failed:\(error.localizedDescription)") }
}
func handleLinks(_ job: Job) throws -> Any? {
    let (bundle, file) = (try appFolder(job), try rulesFile(job))
    var rules = try readRules(file)
    // 记下原来的，停的时候换回去
    let now = idOf(defaultBrowser())
    if now != linksID, rules.fallback.isEmpty { (rules.fallback, rules.profile) = (now, nil) }
    if now != linksID { rules.before = now }
    try writeRules(rules, file)
    try buildLinks(bundle, home: try place(job), chinese: job.language.hasPrefix("zh"))
    guard LSRegisterURL(bundle as CFURL, true) == noErr else { throw Trouble("failed:links.register") }
    try use(bundle)
    return nil
}
func releaseLinks(_ job: Job) throws -> Any? {
    guard idOf(defaultBrowser()) == linksID else { return nil }
    let rules = try? readRules(rulesFile(job))
    let known = [rules?.before, rules?.fallback, "com.apple.Safari"].compactMap { $0 }.filter { !$0.isEmpty && $0 != linksID }
    guard let app = known.lazy.compactMap({ NSWorkspace.shared.urlForApplication(withBundleIdentifier: $0) }).first else { throw Trouble("failed:links.none") }
    try use(app)
    return nil
}
