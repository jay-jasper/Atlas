import AppKit

/// 每一项是一个系统"服务"，放在 `~/Library/Services`，用户在系统设置里看得到、也能关。
struct Item {
    let id: String
    let name: String
    let types: [String]
    /// 菜单里名字前面的图，系统自带的。
    let icon: String
    let script: String
}
/// 用户定的：用哪个终端，用哪几个应用打开。`{"terminal": "…", "apps": ["…"]}`
struct Wishes {
    var terminal = "com.apple.Terminal"
    var apps: [String] = []
    init(_ text: String?) {
        let given = text.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] } ?? [:]
        // 编号要写进脚本里，不像编号的不要
        let good = { (id: String) in !id.isEmpty && id.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || ".-_".contains($0)) } }
        if let id = given["terminal"] as? String, good(id) { terminal = id }
        apps = (given["apps"] as? [String] ?? []).filter(good)
    }
}
var folder = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Services")
let mark = "dev.atlas.menu."
/// 交给 Atlas 的一条命令。路径按字节编码，什么字符都不会断开。
func atlas(_ command: String) -> String {
    """
    encode() { local LC_ALL=C text=$1 out= c; for ((i = 1; i <= ${#text}; i++)); do c=$text[i]; [[ $c == [a-zA-Z0-9/._~-] ]] && out+=$c || out+=$(printf '%%%02X' "'$c"); done; print -rn -- $out }
    query=
    for file in "$@"; do query+="&file=$(encode "$file")"; done
    open "atlas://run/\(command)?${query#&}"
    """
}
func new(_ ext: String) -> String {
    """
    for one in "$@"; do
      [[ -d $one ]] && place=$one || place=${one:h}
      file="$place/\(say("未命名", "Untitled")).\(ext)"; n=2
      while [[ -e $file ]]; do file="$place/\(say("未命名", "Untitled")) $n.\(ext)"; ((n++)); done
      : > "$file" && open -R "$file"
      break
    done
    """
}
let opener = "open."
func items(_ wishes: Wishes) -> [Item] {
    let any = ["public.item", "public.folder"]
    let copy = { (what: String) in "print -rn -- \"\(what)\" | LC_ALL=en_US.UTF-8 pbcopy" }
    let fixed = [
        Item(id: "newtxt", name: say("新建文本文件", "New Text File"), types: any, icon: "NSTouchBarComposeTemplate", script: new("txt")),
        Item(id: "newmd", name: say("新建 Markdown 文件", "New Markdown File"), types: any, icon: "NSTouchBarAddDetailTemplate", script: new("md")),
        Item(id: "path", name: say("复制路径", "Copy Path"), types: any, icon: "NSTouchBarFolderTemplate", script: copy("${(F)@}")),
        Item(id: "name", name: say("复制文件名", "Copy File Name"), types: any, icon: "NSTouchBarTagIconTemplate", script: copy("${(F)${(@)@:t}}")),
        Item(id: "terminal", name: say("在终端打开", "Open in Terminal"), types: any, icon: "NSTouchBarTextBoxTemplate", script: "for one in \"$@\"; do [[ -d $one ]] || one=${one:h}; open -b \(wishes.terminal) \"$one\"; done"),
        // 链接只能打开有界面的命令，所以是 `share`，不是直接做事的 `send`
        Item(id: "phone", name: say("传到手机", "Send to Phone"), types: any, icon: "NSTouchBarSendTemplate", script: atlas("atlas.scanshare/share")),
        Item(id: "look", name: say("看压缩包里面", "Look Inside Archive"), types: ["public.archive"], icon: "NSTouchBarQuickLookTemplate", script: atlas("atlas.archive/look")),
        Item(id: "pack", name: say("打包", "Make an Archive"), types: any, icon: "NSTouchBarDownloadTemplate", script: atlas("atlas.archive/pack")),
        Item(id: "imgsmall", name: say("压缩图片", "Compress Images"), types: ["public.image"], icon: "NSTouchBarExitFullScreenTemplate", script: atlas("atlas.images/shrink")),
        Item(id: "imgconvert", name: say("转换图片", "Convert Images"), types: ["public.image"], icon: "NSTouchBarRefreshTemplate", script: atlas("atlas.images/convert")),
        Item(id: "rename", name: say("批量改名", "Rename Files"), types: any, icon: "NSTouchBarTextListTemplate", script: atlas("atlas.rename/names")),
        Item(id: "pdf", name: say("PDF 工具", "PDF Tools"), types: ["com.adobe.pdf"], icon: "NSTouchBarBookmarksTemplate", script: atlas("atlas.pdf/edit")),
        Item(id: "video", name: say("压缩视频", "Compress Videos"), types: ["public.movie"], icon: "NSTouchBarCommunicationVideoTemplate", script: atlas("atlas.video/shrink")),
    ]
    return fixed + wishes.apps.compactMap { id in
        // 应用卸载了，这一条就不放
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else { return nil }
        let name = appTitle(url)
        return Item(id: opener + id, name: say("用“\(name)”打开", "Open in \(name)"), types: any, icon: "NSTouchBarOpenInBrowserTemplate", script: "open -b \(id) \"$@\"")
    }
}
/// 装着的，按编号找，不看文件名。
func installed() -> [String: URL] {
    let all = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
    return all.filter { $0.pathExtension == "workflow" }.reduce(into: [:]) { found, url in
        let info = NSDictionary(contentsOf: url.appendingPathComponent("Contents/Info.plist"))
        if let id = info?["CFBundleIdentifier"] as? String, id.hasPrefix(mark) { found[String(id.dropFirst(mark.count))] = url }
    }
}
func put(_ item: Item) throws {
    let info: [String: Any] = [
        "CFBundleIdentifier": mark + item.id, "CFBundleName": item.name, "CFBundleShortVersionString": "1.0",
        "NSServices": [["NSIconName": item.icon, "NSBackgroundColorName": "background", "NSMenuItem": ["default": item.name], "NSMessage": "runWorkflowAsService", "NSRequiredContext": ["NSApplicationIdentifier": "com.apple.finder"], "NSSendFileTypes": item.types]],
    ]
    let action: [String: Any] = [
        "AMAccepts": ["Container": "List", "Optional": true, "Types": ["com.apple.cocoa.path"]], "AMActionVersion": "2.0.3", "AMApplication": ["Automator"],
        "AMProvides": ["Container": "List", "Types": ["com.apple.cocoa.path"]],
        "ActionBundlePath": "/System/Library/Automator/Run Shell Script.action", "ActionName": "Run Shell Script",
        "ActionParameters": ["COMMAND_STRING": item.script, "CheckedForUserDefaultShell": true, "inputMethod": 1, "shell": "/bin/zsh", "source": ""],
        "BundleIdentifier": "com.apple.RunShellScript", "CFBundleVersion": "2.0.3", "CanShowSelectedItemsWhenRun": false, "CanShowWhenRun": true, "Category": ["AMCategoryUtilities"],
        "Class Name": "RunShellScriptAction", "InputUUID": UUID().uuidString, "OutputUUID": UUID().uuidString, "UUID": UUID().uuidString, "isViewVisible": 1,
    ]
    let flow: [String: Any] = [
        "AMApplicationBuild": "528", "AMApplicationVersion": "2.10", "AMDocumentVersion": "2", "actions": [["action": action, "isViewVisible": 1]], "connectors": [:],
        "workflowMetaData": [
            "serviceApplicationBundleID": "com.apple.finder", "serviceInputTypeIdentifier": "com.apple.Automator.fileSystemObject", "serviceOutputTypeIdentifier": "com.apple.Automator.nothing",
            "serviceProcessesInput": 0, "workflowTypeIdentifier": "com.apple.Automator.servicesMenu", "systemImageName": item.icon,
        ],
    ]
    let place = installed()[item.id] ?? fresh(folder.appendingPathComponent("\(item.name.replacingOccurrences(of: "/", with: "-")).workflow"))
    let contents = place.appendingPathComponent("Contents")
    try FileManager.default.createDirectory(at: contents, withIntermediateDirectories: true)
    try PropertyListSerialization.data(fromPropertyList: info, format: .xml, options: 0).write(to: contents.appendingPathComponent("Info.plist"))
    try PropertyListSerialization.data(fromPropertyList: flow, format: .xml, options: 0).write(to: contents.appendingPathComponent("document.wflow"))
}
/// 装着的那一条，名字、图标、做的事是不是和现在要的一样。
func same(_ item: Item, _ url: URL) -> Bool {
    let contents = url.appendingPathComponent("Contents")
    let service = (NSDictionary(contentsOf: contents.appendingPathComponent("Info.plist"))?["NSServices"] as? [[String: Any]])?.first
    let action = ((NSDictionary(contentsOf: contents.appendingPathComponent("document.wflow"))?["actions"] as? [[String: Any]])?.first?["action"] as? [String: Any])?["ActionParameters"] as? [String: Any]
    return (service?["NSMenuItem"] as? [String: String])?["default"] == item.name && service?["NSIconName"] as? String == item.icon && action?["COMMAND_STRING"] as? String == item.script
}
/// 照用户现在定的收拾一遍：换了终端、换了语言的重写，加了的应用放上，去掉的应用拿走。没打开的不碰。
func tidy(_ wishes: Wishes) throws {
    let (on, all) = (installed(), items(wishes))
    var changed = false
    for item in all {
        if let url = on[item.id] { if same(item, url) { continue } } else if !item.id.hasPrefix(opener) { continue }
        try put(item)
        changed = true
    }
    for (id, url) in on where id.hasPrefix(opener) && !all.contains(where: { $0.id == id }) {
        try FileManager.default.removeItem(at: url)
        changed = true
    }
    if changed { NSUpdateDynamicServices() }
}
/// 在临时文件夹里试，不碰用户的“服务”。
func check() throws -> [String] {
    var wrong: [String] = []
    let wishes = Wishes(#"{"terminal":"com.apple.Terminal","apps":["com.apple.TextEdit","坏的; rm","com.apple.Preview"]}"#)
    let all = items(wishes)
    if wishes.apps != ["com.apple.TextEdit", "com.apple.Preview"] { wrong.append("不像编号的没挡住：\(wishes.apps)") }
    if Set(all.map(\.id)).count != all.count { wrong.append("编号重了") }
    for item in all {
        let said = try run("/bin/zsh", ["-n"], input: item.script).err
        if !said.isEmpty { wrong.append("\(item.id)：\(said)") }
        if NSImage(named: item.icon) == nil { wrong.append("\(item.id) 没有图标 \(item.icon)") }
    }
    // 抄下来的换成直接写出来，不碰剪贴板
    let (files, names) = (["/甲 乙/一 1.txt", "/c/d'e\"f", "/最后"], "一 1.txt\nd'e\"f\n最后")
    for (id, want) in [("name", names), ("path", files.joined(separator: "\n"))] {
        let script = all.first { $0.id == id }!.script.components(separatedBy: " | ")[0]
        let got = try run("/bin/zsh", ["-c", script, "x"] + files).out
        if got != want { wrong.append("\(id)：\(got)") }
    }
    let one = try run("/bin/zsh", ["-c", all.first { $0.id == "name" }!.script.components(separatedBy: " | ")[0], "x", "/a b/只有 一个.txt"]).out
    if one != "只有 一个.txt" { wrong.append("一个文件：\(one)") }
    let link = try run("/bin/zsh", ["-c", all.first { $0.id == "phone" }!.script.replacingOccurrences(of: "open \"", with: "print -r -- \""), "x", "/a b/1&2.png", "/图.png"]).out
    if link != "atlas://run/atlas.scanshare/share?file=/a%20b/1%262.png&file=/%E5%9B%BE.png\n" { wrong.append("链接：\(link)") }
    return wrong
}
/// 自检时换成临时文件夹。
if CommandLine.arguments.dropFirst().first == "check" { folder = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("atlas-menu-\(UUID().uuidString)") }
once([
    "list": { args in
        let wishes = Wishes(args.first)
        try tidy(wishes)
        let on = installed()
        return items(wishes).filter { !$0.id.hasPrefix(opener) }.map { ["id": $0.id, "name": $0.name, "on": on[$0.id] != nil] as [String: Any] }
    },
    "set": { args in
        guard args.count == 3, let item = items(Wishes(args[2])).first(where: { $0.id == args[0] }) else { throw Problem("item") }
        if args[1] == "on" { try put(item) } else if let url = installed()[item.id] { try FileManager.default.removeItem(at: url) }
        NSUpdateDynamicServices()
        return installed()[item.id] != nil
    },
    "clear": { _ in
        for url in installed().values { try FileManager.default.removeItem(at: url) }
        NSUpdateDynamicServices()
        return true
    },
    "check": { _ in
        defer { try? FileManager.default.removeItem(at: folder) }
        var wrong = try check()
        // 放上、换名字、拿走都走一遍
        let (before, after) = (Wishes(#"{"apps":["com.apple.TextEdit"]}"#), Wishes(#"{"terminal":"com.googlecode.iterm2","apps":["com.apple.Preview"]}"#))
        try put(items(before).first { $0.id == "terminal" }!)
        try tidy(before)
        if Set(installed().keys) != ["terminal", "open.com.apple.TextEdit"] { wrong.append("放上：\(installed().keys)") }
        try tidy(after)
        if Set(installed().keys) != ["terminal", "open.com.apple.Preview"] { wrong.append("换掉：\(installed().keys)") }
        for (id, url) in installed() where !same(items(after).first { $0.id == id }!, url) { wrong.append("没重写：\(id)") }
        for url in installed().values where try run("/usr/bin/plutil", ["-lint", url.appendingPathComponent("Contents/Info.plist").path, url.appendingPathComponent("Contents/document.wflow").path]).code != 0 { wrong.append("写坏了：\(url.lastPathComponent)") }
        return wrong
    },
])
