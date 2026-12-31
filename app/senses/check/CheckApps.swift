// 找残留、卸载、放回去、比版本、装应用。
import AppKit

private func file(_ path: String, _ text: String = "x") {
    try? Disk.files.createDirectory(atPath: (path as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
    try? text.write(toFile: path, atomically: true, encoding: .utf8)
}
private func bundle(_ path: String, _ id: String, _ more: [String: Any] = [:]) {
    try? Disk.files.createDirectory(atPath: path + "/Contents", withIntermediateDirectories: true)
    (["CFBundleIdentifier": id].merging(more) { $1 } as NSDictionary).write(toFile: path + "/Contents/Info.plist", atomically: true)
}
private func code(_ work: () throws -> Void) -> String {
    do { try work(); return "" } catch { return codeOf(error) }
}

func checkRemoving(_ folder: String) throws {
    (Disk.root, Disk.home) = (folder, folder + "/Users/me")
    var open = true
    Disk.open = { open }
    defer { (Disk.root, Disk.home) = ("", NSHomeDirectory()) }
    let (root, home) = (Disk.root, Disk.home)
    let (apps, library, data) = (root + "/Applications", home + "/Library", folder + "/data")
    let (casks, journal) = (URL(fileURLWithPath: data + "/casks"), URL(fileURLWithPath: data + "/removed.json"))
    try Disk.files.createDirectory(atPath: home + "/.Trash", withIntermediateDirectories: true)
    try Disk.files.createDirectory(atPath: data, withIntermediateDirectories: true)
    bundle(apps + "/Paint.app", "com.example.paint")
    bundle(apps + "/Paint.app/Contents/Library/LoginItems/Preferences.app", "org.sample.starter.agent")
    bundle(apps + "/Paint.app/Contents/PlugIns/Share.appex", "org.sample.common.share")
    bundle(apps + "/Paint Beta.app", "com.example.paint.beta")
    bundle(apps + "/Paint Beta.app/Contents/PlugIns/Share.appex", "org.sample.common.share")
    bundle(apps + "/Arcade.app", "com.sample.arcade", ["LSApplicationCategoryType": "public.app-category.puzzle-games"])
    bundle(apps + "/Surf.app", "com.sample.surf", ["CFBundleURLTypes": [["CFBundleURLSchemes": ["http", "https"]]]])
    bundle(apps + "/Models.app", "com.sample.models")
    bundle(apps + "/Vendor/Tool.app", "com.sample.tool")
    bundle(apps + "/Twin.app", "com.sample.twin")
    bundle(home + "/Applications/Twin.app", "com.sample.twin")
    bundle(apps + "/Old.app", "com.sample.old")
    bundle(apps + "/Both.app", "com.sample.both")
    for path in [
        "Application Support/com.example.paint/a", "Application Support/com.example.paint.beta/a", "Application Support/Paint/library", "Preferences/com.example.paint.plist", "Preferences/x", "Caches/org.sample.starter.agent/a", "Caches/org.sample.common.share/a",
        "Application Support/PaintMaker/a", "Application Support/com.sample.arcade/save", "Caches/com.sample.arcade/a", "Application Support/com.sample.surf/a", "Application Support/com.sample.models/deep/big.gguf", "Application Support/com.sample.twin/a", "Application Support/Google/a",
    ] { file("\(library)/\(path)") }
    file(home + "/.paint/a"); file(home + "/.ssh/id"); file(home + "/Documents/Paint/a")
    (["Label": "x", "Program": apps + "/Paint.app/Contents/MacOS/x"] as NSDictionary).write(toFile: { file($0); return $0 }(library + "/LaunchAgents/odd.name.plist"), atomically: true)
    let recipe = #"[{"token":"paint","desc":"x","artifacts":[{"app":["Paint.app"],"target":"/Applications/Paint.app"},{"uninstall":[{"quit":"com.example.paint"}]},{"zap":[{"trash":["~/.paint","~/.ssh","~/Documents/Paint","~/Library/Application Support/PaintM*","~/Library/Preferences/com.example.paint.plist"],"rmdir":"~/Library/Application Support/Google"}]}]},{"token":"font","artifacts":[{"font":["a.ttf"]}]},{"token":"far","artifacts":[{"app":["Far.app"]}]}]"#
    let small = Recipes.trim(Data(recipe.utf8))
    expect("trimmed", small.map { String(decoding: $0, as: UTF8.self) }.map { $0.split(separator: "\n").count == 2 && !$0.contains("desc") } == true)
    try small?.write(to: casks)
    expect("only what is here", Recipes.read(casks, for: Installed.all())?.keys.sorted() == ["paint.app"])
    let caskroom = root + "/opt/homebrew/Caskroom"
    file(caskroom + "/tool/1.0/x")
    try Disk.files.createSymbolicLink(atPath: caskroom + "/tool/1.0/Tool.app", withDestinationPath: apps + "/Vendor/Tool.app")
    file(caskroom + "/tool/.metadata/INSTALL_RECEIPT.json", #"{"uninstall_artifacts":[{"app":["Tool.app"]}]}"#)
    file(caskroom + "/old/.metadata/1.0/2020/Casks/old.rb", "cask 'old' do\n  app 'Old.app'\nend")
    for one in ["both", "both@beta"] { file(caskroom + "/\(one)/.metadata/INSTALL_RECEIPT.json", #"{"uninstall_artifacts":[{"app":["Both.app"],"target":"/Applications/Both.app"}]}"#) }

    func look(_ app: String) throws -> [String: [String: Any]] {
        Dictionary(uniqueKeysWithValues: try Leftovers.find(app, casks: casks).items.map { item in
            (item.path.replacingOccurrences(of: library + "/", with: "").replacingOccurrences(of: home + "/", with: "~/"), item.story(open: Disk.open()) { false })
        })
    }
    func state(_ one: [String: Any]?) -> String { one.map { "\($0["sort"]!)\($0["sure"] as! Bool ? "+" : "")" } ?? "none" }
    let paint = try look(apps + "/Paint.app")
    let wanted = [
        "Application Support/com.example.paint": "own+", "Preferences/com.example.paint.plist": "own+", "LaunchAgents/odd.name.plist": "own+",
        "Application Support/com.example.paint.beta": "none", "Application Support/Paint": "maybe", "Caches/org.sample.starter.agent": "maybe", "Caches/org.sample.common.share": "shared",
        "Preferences": "none", "Preferences/x": "none", "~/.paint": "maybe", "Application Support/PaintMaker": "maybe", "~/.ssh": "none", "~/Documents/Paint": "none", "Application Support/Google": "none",
    ]
    for (path, sort) in wanted { expect("paint \(path): \(state(paint[path]))", state(paint[path]) == sort) }
    expect("why", (paint["Caches/org.sample.common.share"]?["proof"] as? [String: String]) == ["kind": "sameInner", "by": "Paint Beta", "inner": "extension"])
    expect("game", state(try look(apps + "/Arcade.app")["Application Support/com.sample.arcade"]) == "own")
    expect("game cache", state(try look(apps + "/Arcade.app")["Caches/com.sample.arcade"]) == "own+")
    expect("browser", state(try look(apps + "/Surf.app")["Application Support/com.sample.surf"]) == "own")
    let model = try look(apps + "/Models.app")["Application Support/com.sample.models"]
    expect("model", state(model) == "own" && model?["dear"] as? String == "models")
    expect("twin", state(try look(apps + "/Twin.app")["Application Support/com.sample.twin"]) == "shared")
    // 没有权限：容器不去量，也不替用户勾
    file(library + "/Containers/com.sample.tool/a")
    expect("container", state(try look(apps + "/Vendor/Tool.app")["Containers/com.sample.tool"]) == "own+")
    open = false
    let shut = try look(apps + "/Vendor/Tool.app")["Containers/com.sample.tool"]
    expect("closed container", state(shut) == "own" && shut?["size"] == nil)
    open = true

    let claims = Claims()
    expect("brew yes", brewed(URL(fileURLWithPath: apps + "/Vendor/Tool.app"), claims) == .yes(token: "tool", command: "brew uninstall --cask tool"))
    expect("brew old", brewed(URL(fileURLWithPath: apps + "/Old.app"), claims) == .unclear("sameName"))
    expect("brew both", brewed(URL(fileURLWithPath: apps + "/Both.app"), claims) == .unclear("many"))
    expect("brew no", brewed(URL(fileURLWithPath: apps + "/Paint.app"), claims) == .no)

    var told: [[String: Any]] = []
    func remove(_ app: String, _ paths: [String]) throws -> Bool {
        try Removing.remove(app, paths, allowed: Leftovers.allowed("a.b", app, casks: casks), journal: journal, why: "") { told.append($0) }
    }
    for name in ["Vendor/Tool", "Old"] { expect("brew kept \(name)", code { _ = try remove("\(apps)/\(name).app", ["\(apps)/\(name).app"]) } == "failed:homebrew" && Disk.here("\(apps)/\(name).app")) }
    for path in [home + "/.ssh", home + "/Documents/Paint", library + "/Preferences", root + "/Applications/../Users/me/Documents", home] { expect("unsafe \(path)", !Leftovers.safe(path)) }
    // 能动的地方，可是不是找出来的：别的应用的数据、别的应用
    for path in [library + "/Application Support/com.sample.surf", library + "/Preferences/x", apps + "/Surf.app"] {
        expect("not found \(path)", code { _ = try remove(apps + "/Paint.app", [path]) } == "denied:app" && Disk.here(path))
    }
    let own = library + "/Application Support/com.example.paint"
    expect("gone", try remove(apps + "/Paint.app", [apps + "/Paint.app", own]))
    expect("moved", told.compactMap { $0["moved"] as? String } == [apps + "/Paint.app", own])
    _ = try remove(apps + "/Surf.app", [apps + "/Surf.app"])
    var list = try Removing.pasts(journal)
    expect("history", list.map { $0["name"] as! String } == ["Surf", "Paint"] && list[1]["left"] as? Int == 2)
    // 原来的位置有了新的就不盖
    file(own + "/new")
    let back = try Removing.putBack(list[1]["id"] as! String, journal: journal, why: "")
    expect("restore", back["back"] as? Int == 1 && back["taken"] as? Int == 1 && Disk.here(apps + "/Paint.app") && Disk.here(own + "/new") && !Disk.here(own + "/a"))
    list = try Removing.pasts(journal)
    expect("kept for later", list.count == 2 && list[1]["left"] as? Int == 1)
    try Disk.files.removeItem(atPath: home + "/.Trash/Surf.app")
    expect("emptied", try Removing.pasts(journal).count == 1)
    // 记录坏了就停下，不拿空的盖掉
    try "broken".write(to: journal, atomically: true, encoding: .utf8)
    expect("broken history", code { _ = try remove(apps + "/Models.app", [apps + "/Models.app"]) } == "failed:history" && Disk.here(apps + "/Models.app") && (try? String(contentsOf: journal, encoding: .utf8)) == "broken")
}

func checkVersions() {
    let xml = "<rss xmlns:sparkle='x'><channel><item><sparkle:version>200</sparkle:version><sparkle:shortVersionString>2.0</sparkle:shortVersionString><sparkle:channel>beta</sparkle:channel></item><item><enclosure sparkle:version='150' sparkle:shortVersionString='1.10'/></item><item><sparkle:version>300</sparkle:version><sparkle:minimumSystemVersion>99.0</sparkle:minimumSystemVersion></item><item><enclosure sparkle:version='90' sparkle:shortVersionString='1.9'/></item></channel></rss>"
    expect("feed", Updates.best(Updates.Feed.read(Data(xml.utf8)))?.short == "1.10")
    for (found, version, build, verdict) in [
        ("1.10", "1.9", "", Updates.Verdict.newer), ("1.2.0", "1.2", "", .same), ("1.2-beta", "1.2", "", .same), ("1.2", "1.2-beta", "", .newer), ("1.2-beta.3", "1.2-beta.2", "", .newer), ("v2.0", "1.99.9", "", .newer), ("1.2", "1.2.1", "", .same), ("3.5.1", "3.5", "", .newer), ("3.5.0.1", "3.5", "20", .newer),
        // 公布的版本多带了构建号
        ("3.5.1.1234", "3.5.1", "1234", .same), ("3.5.1.1234", "3.5.1", "3.5.1.1234", .same), ("3.5.1.1234", "3.5.1", "1200", .newer), ("3.5.1.1234", "3.5.1", "1300", .same), ("3.5.1.1234", "3.5.1", "", .unlike), ("3.5.1.1234", "3.5.1", "7", .unlike), ("3.5.2.1234", "3.5.1", "1200", .newer), ("3.5.1", "3.5.1.1234", "1234", .same), ("6.3.0.44805", "6.3.0 (44805)", "6.3.0.44805", .same),
        // 编号方式不同
        ("2026.12", "12.4", "", .unlike), ("12.4", "2026.12", "", .unlike), ("2027.1", "2026.12", "", .newer), ("20261230", "1.4", "", .unlike), ("4321", "3.5.1", "4321", .same), ("4400", "3.5.1", "4321", .newer), ("4321", "3.5.1", "", .unlike), ("stable", "1.0", "", .unlike), ("1.0", "", "", .unlike),
        // 后缀不说明新旧
        ("1.2.3", "1.2.3-arm64", "", .same), ("1.2.4-arm64", "1.2.3-arm64", "", .newer), ("1.2.3+77", "1.2.3", "", .same), ("1.2.3,77", "1.2.3", "", .same), ("1.2.1", "1.2-universal", "", .newer),
    ] { let got = Updates.compare(found, version, build); expect("\(found) / \(version) / \(build): \(got)", got == verdict) }
    expect("feed build", Updates.compareFeed(build: "1300", short: "3.5.1", version: "3.5.1", own: "1234") == .newer)
    expect("feed same", Updates.compareFeed(build: "1234", short: "3.5.1.1234", version: "3.5.1", own: "1234") == .same)
    expect("feed other shape", Updates.compareFeed(build: "3.5.1", short: "3.5.1", version: "3.5.1", own: "1234") == .same)
    let newer = Installing.isNewer
    expect("installer versions", newer("1.10", "1.9") && !newer("1.2.0", "1.2") && newer("2.0 (5)", "1.9.9") && !newer("x", "1"))
    expect("spctl", Signing.passed(0, "x: accepted\nsource=Notarized Developer ID") && !Signing.passed(0, "x: accepted\noverride=security disabled") && !Signing.passed(3, "x: rejected"))
}

/// 假的应用没有签名，验签名这一步换成看里面写的 `Team`；真的那一步单独试它拦不拦。
func checkInstalling(_ folder: String) throws {
    let (from, to, bin) = (folder + "/from", folder + "/to", folder + "/bin")
    for one in [from, to, bin] { try Disk.files.createDirectory(atPath: one, withIntermediateDirectories: true) }
    let app = { (place: String, version: String, team: String, id: String) in
        try? Disk.files.removeItem(atPath: place + "/Demo.app")
        bundle(place + "/Demo.app", id, ["CFBundleShortVersionString": version, "Team": team])
    }
    let demo = URL(fileURLWithPath: from + "/Demo.app")
    app(from, "1.0", "AAA", "com.example.demo")
    expect("unsigned", code { _ = try Signing.verify(demo) } == "failed:unsigned")
    _ = try run("/usr/bin/codesign", ["-f", "-s", "-", demo.path])
    expect("ad hoc", ["failed:notApple", "failed:tampered", "failed:unsigned"].contains(code { _ = try Signing.verify(demo) }))
    expect("system app", (try? Signing.verify(URL(fileURLWithPath: "/System/Applications/Calculator.app")))?.id == "com.apple.calculator")

    let (folders, verify, toTrash) = (Installing.folders, Installing.verify, Installing.toTrash)
    defer { (Installing.folders, Installing.verify, Installing.toTrash) = (folders, verify, toTrash) }
    var calls = 0
    Installing.folders = [URL(fileURLWithPath: to)]
    Installing.verify = { url in calls += 1; let info = Installed.plist(url); return Signer(id: info["CFBundleIdentifier"] as? String ?? "", team: info["Team"] as? String ?? "", by: "Demo Inc.") }
    Installing.toTrash = { url in let to = URL(fileURLWithPath: bin).appendingPathComponent(UUID().uuidString); try Disk.files.moveItem(at: url, to: to); return to }
    let install = { try Installing.install(demo, image: nil) }
    app(from, "1.0", "AAA", "com.example.demo")
    setxattr(demo.path, "com.apple.quarantine", "0083;0;Test;", 12, 0, 0)
    let first = try install()
    expect("installed", first["path"] as? String == to + "/Demo.app" && first["old"] as? String == "" && calls == 2)
    expect("still marked", getxattr(to + "/Demo.app", "com.apple.quarantine", nil, 0, 0, 0) > 0)
    expect("same", code { _ = try install() } == "failed:same Demo 1.0")
    app(from, "0.9", "AAA", "com.example.demo")
    expect("older", code { _ = try install() } == "failed:older Demo 1.0")
    app(from, "2.0", "BBB", "com.example.demo")
    expect("other developer", code { _ = try install() } == "failed:otherDeveloper Demo")
    app(from, "2.0", "AAA", "com.example.other")
    expect("other app", code { _ = try install() } == "failed:otherApp Demo")
    app(from, "2.0", "AAA", "com.example.demo")
    expect("updated", try install()["old"] as? String == "1.0" && Installed.plist(URL(fileURLWithPath: to + "/Demo.app"))["CFBundleShortVersionString"] as? String == "2.0" && Disk.names(in: bin).count == 1)
    expect("no drafts", try Disk.files.contentsOfDirectory(atPath: to) == ["Demo.app"])
}
