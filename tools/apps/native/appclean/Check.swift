// 自检：ATLAS_DATA=<空文件夹>/data appclean check <空文件夹>。全在那个文件夹里，返回没对上的几条。
import AppKit

func check(_ folder: String) throws -> [String] {
    guard folder.hasPrefix("/"), names(in: folder).isEmpty, dataFolder.path.hasPrefix(folder + "/") else { throw Problem("check: empty folder, ATLAS_DATA inside it") }
    (root, home, fullAccess) = (folder, folder + "/Users/me", true)
    var wrong: [String] = []
    func expect(_ what: String, _ ok: Bool) { if !ok { wrong.append(what) } }
    func file(_ path: String, _ text: String = "x") {
        try? files.createDirectory(atPath: (path as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
        try? text.write(toFile: path, atomically: true, encoding: .utf8)
    }
    func bundle(_ path: String, _ id: String, _ more: [String: Any] = [:]) {
        try? files.createDirectory(atPath: path + "/Contents", withIntermediateDirectories: true)
        (["CFBundleIdentifier": id].merging(more) { $1 } as NSDictionary).write(toFile: path + "/Contents/Info.plist", atomically: true)
    }
    let (apps, library) = (root + "/Applications", home + "/Library")
    try files.createDirectory(atPath: home + "/.Trash", withIntermediateDirectories: true)
    try files.createDirectory(at: dataFolder, withIntermediateDirectories: true)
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
    let recipe = #"[{"token":"paint","artifacts":[{"app":["Paint.app"],"target":"/Applications/Paint.app"},{"uninstall":[{"quit":"com.example.paint"}]},{"zap":[{"trash":["~/.paint","~/.ssh","~/Documents/Paint","~/Library/Application Support/PaintM*","~/Library/Preferences/com.example.paint.plist"],"rmdir":"~/Library/Application Support/Google"}]}]}]"#
    try recipe.write(to: caskFile, atomically: true, encoding: .utf8)
    let caskroom = root + "/opt/homebrew/Caskroom"
    file(caskroom + "/tool/1.0/x")
    try files.createSymbolicLink(atPath: caskroom + "/tool/1.0/Tool.app", withDestinationPath: apps + "/Vendor/Tool.app")
    file(caskroom + "/tool/.metadata/INSTALL_RECEIPT.json", #"{"uninstall_artifacts":[{"app":["Tool.app"]}]}"#)
    file(caskroom + "/old/.metadata/1.0/2020/Casks/old.rb", "cask 'old' do\n  app 'Old.app'\nend")
    for one in ["both", "both@beta"] { file(caskroom + "/\(one)/.metadata/INSTALL_RECEIPT.json", #"{"uninstall_artifacts":[{"app":["Both.app"],"target":"/Applications/Both.app"}]}"#) }

    func look(_ app: String) throws -> [String: [String: Any]] {
        let items = try plan(URL(fileURLWithPath: app))["items"] as! [[String: Any]]
        return Dictionary(uniqueKeysWithValues: items.map { (($0["path"] as! String).replacingOccurrences(of: library + "/", with: "").replacingOccurrences(of: home + "/", with: "~/"), $0) })
    }
    func state(_ one: [String: Any]?) -> String { one.map { "\($0["sort"]!)\($0["sure"] as! Bool ? "+" : "")" } ?? "none" }
    let paint = try look(apps + "/Paint.app")
    let wanted = [
        "Application Support/com.example.paint": "own+", "Preferences/com.example.paint.plist": "own+", "LaunchAgents/odd.name.plist": "own+",
        "Application Support/com.example.paint.beta": "none", "Application Support/Paint": "maybe", "Caches/org.sample.starter.agent": "maybe", "Caches/org.sample.common.share": "shared",
        "Preferences": "none", "Preferences/x": "none", "~/.paint": "maybe", "Application Support/PaintMaker": "maybe", "~/.ssh": "none", "~/Documents/Paint": "none", "Application Support/Google": "none",
    ]
    for (path, sort) in wanted { expect("paint \(path): \(state(paint[path]))", state(paint[path]) == sort) }
    expect("game", state(try look(apps + "/Arcade.app")["Application Support/com.sample.arcade"]) == "own")
    expect("game cache", state(try look(apps + "/Arcade.app")["Caches/com.sample.arcade"]) == "own+")
    expect("browser", state(try look(apps + "/Surf.app")["Application Support/com.sample.surf"]) == "own")
    let model = try look(apps + "/Models.app")["Application Support/com.sample.models"]
    expect("model", state(model) == "own" && model?["dear"] != nil)
    expect("twin", state(try look(apps + "/Twin.app")["Application Support/com.sample.twin"]) == "shared")
    // 没有权限：容器不去量，也不替用户勾
    file(library + "/Containers/com.sample.tool/a")
    expect("container", state(try look(apps + "/Vendor/Tool.app")["Containers/com.sample.tool"]) == "own+")
    fullAccess = false
    let shut = try look(apps + "/Vendor/Tool.app")["Containers/com.sample.tool"]
    expect("closed container", state(shut) == "own" && shut?["size"] == nil)
    fullAccess = true

    let claims = Claims()
    expect("brew yes", brewed(URL(fileURLWithPath: apps + "/Vendor/Tool.app"), claims) == .yes(token: "tool", command: "brew uninstall --cask tool"))
    for name in ["Old", "Both"] { if case .unclear = brewed(URL(fileURLWithPath: apps + "/\(name).app"), claims) {} else { wrong.append("brew \(name)") } }
    expect("brew no", brewed(URL(fileURLWithPath: apps + "/Paint.app"), claims) == .no)

    var told: [[String: Any]] = []
    for name in ["Vendor/Tool", "Old"] { expect("brew kept \(name)", (try? remove("\(apps)/\(name).app", ["\(apps)/\(name).app"]) { told.append($0) }) == nil && here("\(apps)/\(name).app")) }
    for path in [home + "/.ssh", home + "/Documents/Paint", library + "/Preferences", root + "/Applications/../Users/me/Documents", home] { expect("unsafe \(path)", !safe(path)) }
    let data = library + "/Application Support/com.example.paint"
    try remove(apps + "/Paint.app", [apps + "/Paint.app", data]) { told.append($0) }
    expect("moved", told.compactMap { $0["moved"] as? String } == [apps + "/Paint.app", data] && told.last?["gone"] as? Bool == true)
    try remove(apps + "/Surf.app", [apps + "/Surf.app"]) { told.append($0) }
    var list = try pasts()
    expect("history", list.map { $0["name"] as! String } == ["Surf", "Paint"] && list[1]["left"] as? Int == 2)
    // 原来的位置有了新的就不盖
    file(data + "/new")
    let back = try restore(list[1]["id"] as! String)
    expect("restore", back["back"] as? Int == 1 && back["taken"] as? Int == 1 && here(apps + "/Paint.app") && here(data + "/new") && !here(data + "/a"))
    list = try pasts()
    expect("kept for later", list.count == 2 && list[1]["left"] as? Int == 1)
    try files.removeItem(atPath: home + "/.Trash/Surf.app")
    expect("emptied", try pasts().count == 1)
    // 记录坏了就停下，不拿空的盖掉
    try "broken".write(to: journal(), atomically: true, encoding: .utf8)
    expect("broken history", (try? remove(apps + "/Models.app", [apps + "/Models.app"]) { _ in }) == nil && here(apps + "/Models.app") && (try? String(contentsOf: journal(), encoding: .utf8)) == "broken")
    return wrong
}
