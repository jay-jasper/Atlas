import AppKit

/// 每一项是一个系统"服务"，放在 `~/Library/Services`，用户在系统设置里看得到、也能关。
struct Item {
    let id: String
    let name: String
    let types: [String]
    let script: String
}
let folder = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Services")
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
func items(_ terminal: String) -> [Item] {
    let any = ["public.item", "public.folder"]
    return [
        Item(id: "newtxt", name: say("新建文本文件", "New Text File"), types: any, script: new("txt")),
        Item(id: "newmd", name: say("新建 Markdown 文件", "New Markdown File"), types: any, script: new("md")),
        Item(id: "path", name: say("复制路径", "Copy Path"), types: any, script: #"print -rn -- "${(F)@}" | LC_ALL=en_US.UTF-8 pbcopy"#),
        Item(id: "terminal", name: say("在终端打开", "Open in Terminal"), types: any, script: "for one in \"$@\"; do [[ -d $one ]] || one=${one:h}; open -b \(terminal) \"$one\"; done"),
        Item(id: "look", name: say("看压缩包里面", "Look Inside Archive"), types: ["public.archive"], script: atlas("atlas.archive/look")),
        Item(id: "pack", name: say("打包", "Make an Archive"), types: any, script: atlas("atlas.archive/pack")),
        Item(id: "imgsmall", name: say("压缩图片", "Compress Images"), types: ["public.image"], script: atlas("atlas.imgsmall/shrink")),
        Item(id: "imgconvert", name: say("转换图片", "Convert Images"), types: ["public.image"], script: atlas("atlas.imgconvert/convert")),
        Item(id: "rename", name: say("批量改名", "Rename Files"), types: any, script: atlas("atlas.rename/names")),
        Item(id: "pdf", name: say("PDF 工具", "PDF Tools"), types: ["com.adobe.pdf"], script: atlas("atlas.pdf/edit")),
        Item(id: "vidsmall", name: say("压缩视频", "Compress Videos"), types: ["public.movie"], script: atlas("atlas.vidsmall/shrink")),
    ]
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
        "NSServices": [["NSMenuItem": ["default": item.name], "NSMessage": "runWorkflowAsService", "NSRequiredContext": ["NSApplicationIdentifier": "com.apple.finder"], "NSSendFileTypes": item.types]],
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
            "serviceProcessesInput": 0, "workflowTypeIdentifier": "com.apple.Automator.servicesMenu",
        ],
    ]
    let place = installed()[item.id] ?? fresh(folder.appendingPathComponent("\(item.name).workflow"))
    let contents = place.appendingPathComponent("Contents")
    try FileManager.default.createDirectory(at: contents, withIntermediateDirectories: true)
    try PropertyListSerialization.data(fromPropertyList: info, format: .xml, options: 0).write(to: contents.appendingPathComponent("Info.plist"))
    try PropertyListSerialization.data(fromPropertyList: flow, format: .xml, options: 0).write(to: contents.appendingPathComponent("document.wflow"))
}
once([
    "list": { args in
        let on = installed()
        return items(args.first ?? "").map { ["id": $0.id, "name": $0.name, "on": on[$0.id] != nil] as [String: Any] }
    },
    // 终端换了也用它，把开着的重写一遍
    "set": { args in
        guard args.count == 3, let item = items(args[2]).first(where: { $0.id == args[0] }) else { throw Problem("item") }
        if args[1] == "on" { try put(item) } else if let url = installed()[item.id] { try FileManager.default.removeItem(at: url) }
        NSUpdateDynamicServices()
        return installed()[item.id] != nil
    },
    "check": { args in try run("/bin/zsh", ["-n"], input: items("x").map(\.script).joined(separator: "\n")).err },
    "script": { args in items("x").first { $0.id == args.first }?.script ?? "" },
])
