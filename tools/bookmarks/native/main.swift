// 各个浏览器的书签和历史，每个用户配置都看。数据库先复制一份再读，不碰浏览器正在用的。
import AppKit
import SQLite3

struct Browser {
    let name: String
    let bundle: String
    let folder: String
    var kind = "chromium"
}
let support = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support").path
let browsers = [
    Browser(name: "Safari", bundle: "com.apple.Safari", folder: NSHomeDirectory() + "/Library/Safari", kind: "safari"),
    Browser(name: "Chrome", bundle: "com.google.Chrome", folder: "\(support)/Google/Chrome"),
    Browser(name: "Edge", bundle: "com.microsoft.edgemac", folder: "\(support)/Microsoft Edge"),
    Browser(name: "Brave", bundle: "com.brave.Browser", folder: "\(support)/BraveSoftware/Brave-Browser"),
    Browser(name: "Arc", bundle: "company.thebrowser.Browser", folder: "\(support)/Arc/User Data"),
    Browser(name: "Dia", bundle: "company.thebrowser.dia", folder: "\(support)/Dia/User Data"),
    Browser(name: "Vivaldi", bundle: "com.vivaldi.Vivaldi", folder: "\(support)/Vivaldi"),
    Browser(name: "Opera", bundle: "com.operasoftware.Opera", folder: "\(support)/com.operasoftware.Opera"),
    Browser(name: "Chromium", bundle: "org.chromium.Chromium", folder: "\(support)/Chromium"),
    Browser(name: "Firefox", bundle: "org.mozilla.firefox", folder: "\(support)/Firefox/Profiles", kind: "firefox"),
    Browser(name: "Zen", bundle: "app.zen-browser.zen", folder: "\(support)/zen/Profiles", kind: "firefox"),
]
let files = FileManager.default
/// 有书签或历史的用户配置文件夹。
func profiles(_ browser: Browser) -> [String] {
    let inside = ((try? files.contentsOfDirectory(atPath: browser.folder)) ?? []).map { "\(browser.folder)/\($0)" }
    let mark = browser.kind == "firefox" ? ["places.sqlite"] : ["Bookmarks", "History"]
    return ([browser.folder] + inside).filter { place in mark.contains { files.fileExists(atPath: "\(place)/\($0)") } }
}
/// 读数据库。复制到临时文件夹，连同还没并进去的部分。
func rows(_ path: String, _ sql: String) throws -> [[String]] {
    let copy = files.temporaryDirectory.appendingPathComponent("atlas-\(UUID().uuidString)")
    try files.createDirectory(at: copy, withIntermediateDirectories: true)
    defer { try? files.removeItem(at: copy) }
    let name = (path as NSString).lastPathComponent
    try files.copyItem(atPath: path, toPath: copy.appendingPathComponent(name).path)
    try? files.copyItem(atPath: path + "-wal", toPath: copy.appendingPathComponent(name + "-wal").path)
    var db: OpaquePointer?
    defer { sqlite3_close(db) }
    guard sqlite3_open(copy.appendingPathComponent(name).path, &db) == SQLITE_OK else { throw Problem(String(cString: sqlite3_errmsg(db))) }
    var statement: OpaquePointer?
    guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else { throw Problem(String(cString: sqlite3_errmsg(db))) }
    defer { sqlite3_finalize(statement) }
    var found: [[String]] = []
    while sqlite3_step(statement) == SQLITE_ROW {
        found.append((0..<sqlite3_column_count(statement)).map { sqlite3_column_text(statement, $0).map { String(cString: $0) } ?? "" })
    }
    return found
}
typealias Page = [String] // 名字、网址、文件夹或最近看的时间（毫秒）、浏览器
func chromium(_ place: String) throws -> [Page] {
    guard let data = files.contents(atPath: "\(place)/Bookmarks") else { return [] }
    guard let whole = try JSONSerialization.jsonObject(with: data) as? [String: Any], let roots = whole["roots"] as? [String: Any] else { return [] }
    var found: [Page] = []
    func walk(_ node: [String: Any], _ folder: [String]) {
        if node["type"] as? String == "url", let url = node["url"] as? String { found.append([node["name"] as? String ?? "", url, folder.joined(separator: " / ")]) }
        for child in node["children"] as? [[String: Any]] ?? [] {
            walk(child, child["type"] as? String == "folder" ? folder + [child["name"] as? String ?? ""] : folder)
        }
    }
    for root in ["bookmark_bar", "other", "synced"] { if let node = roots[root] as? [String: Any] { walk(node, []) } }
    return found
}
func safari(_ place: String) throws -> [Page] {
    let data = try Data(contentsOf: URL(fileURLWithPath: "\(place)/Bookmarks.plist"))
    guard let root = try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any] else { return [] }
    var found: [Page] = []
    func walk(_ node: [String: Any], _ folder: [String]) {
        if let url = node["URLString"] as? String { found.append([(node["URIDictionary"] as? [String: Any])?["title"] as? String ?? "", url, folder.joined(separator: " / ")]) }
        for child in node["Children"] as? [[String: Any]] ?? [] {
            let title = child["Title"] as? String
            walk(child, folder + (title.map { ["BookmarksBar", "BookmarksMenu", "com.apple.ReadingList"].contains($0) ? [] : [$0] } ?? []))
        }
    }
    walk(root, [])
    return found
}
let recent = 5000
func read(_ browser: Browser, _ place: String, history: Bool) throws -> [Page] {
    switch (browser.kind, history) {
    case ("safari", false): return try safari(place)
    case ("safari", true):
        return try rows("\(place)/History.db", "SELECT coalesce(v.title,''), i.url, CAST((max(v.visit_time) + 978307200) * 1000 AS INTEGER) FROM history_visits v JOIN history_items i ON i.id = v.history_item GROUP BY i.id ORDER BY 3 DESC LIMIT \(recent)")
    case ("firefox", false):
        return try rows("\(place)/places.sqlite", "SELECT coalesce(b.title, p.title, ''), p.url, coalesce(f.title, '') FROM moz_bookmarks b JOIN moz_places p ON p.id = b.fk LEFT JOIN moz_bookmarks f ON f.id = b.parent WHERE b.type = 1 AND p.url NOT LIKE 'place:%'")
    case ("firefox", true):
        return try rows("\(place)/places.sqlite", "SELECT coalesce(title, ''), url, last_visit_date / 1000 FROM moz_places WHERE last_visit_date IS NOT NULL ORDER BY last_visit_date DESC LIMIT \(recent)")
    case (_, false): return try chromium(place)
    default:
        guard files.fileExists(atPath: "\(place)/History") else { return [] }
        return try rows("\(place)/History", "SELECT title, url, last_visit_time / 1000 - 11644473600000 FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT \(recent)")
    }
}
/// 读不到的浏览器单独列出来，不当成没有书签。
func everything(history: Bool) -> [String: Any] {
    var (pages, failed) = ([Page](), [[String]]())
    var icons: [String: String] = [:]
    for browser in browsers {
        guard let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: browser.bundle) else { continue }
        // Safari 的文件夹没有权限时，连里面有什么都看不到
        let places = browser.kind == "safari" ? [browser.folder] : profiles(browser)
        for place in places {
            do {
                pages += try read(browser, place, history: history).map { $0 + [browser.name] }
                icons[browser.name] = icons[browser.name] ?? picture(NSWorkspace.shared.icon(forFile: app.path), 32)
            } catch {
                let denied = browser.kind == "safari" && !files.isReadableFile(atPath: "\(place)/Bookmarks.plist")
                failed.append([browser.name, denied ? "permission" : explain(error)])
            }
        }
    }
    return ["pages": pages, "failed": failed, "icons": icons]
}
once([
    "bookmarks": { _ in everything(history: false) },
    "history": { _ in everything(history: true) },
    "open": { args in
        guard let url = URL(string: args[0]) else { throw Problem("这个网址打不开", "This link can’t be opened") }
        guard args.count > 1, let bundle = browsers.first(where: { $0.name == args[1] })?.bundle, let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle) else {
            return NSWorkspace.shared.open(url)
        }
        return try run("/usr/bin/open", ["-a", app.path, args[0]]).code == 0
    },
    "allow": { _ in NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles")!) },
])
