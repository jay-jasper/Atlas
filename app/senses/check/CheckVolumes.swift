// 谁占着磁盘、哪几个分区是一块盘、系统设置的链接、`osascript` 的报错。只看，不推也不退。
import AppKit

/// 自己开着一个临时文件，看查不查得到。
func checkVolumes(_ folder: String) throws {
    try Disk.files.createDirectory(atPath: folder, withIntermediateDirectories: true)
    let file = folder + "/held"
    Disk.files.createFile(atPath: file, contents: Data("x".utf8))
    let held = try FileHandle(forReadingFrom: URL(fileURLWithPath: file))
    expect("who holds a file", Volumes.users(file, volume: false).contains(getpid()))
    try held.close()
    expect("closed is not held", !Volumes.users(file, volume: false).contains(getpid()))
    expect("who uses a volume", !Volumes.users("/System/Volumes/Data").isEmpty)
    let root = Volumes.whole(URL(fileURLWithPath: "/"))
    expect("whole disk: \(root)", root.range(of: "^disk[0-9]+$", options: .regularExpression) != nil)
    expect("two parts of one disk", root == Volumes.whole(URL(fileURLWithPath: "/System/Volumes/Data")))
    // 自己不是能请走的应用，只有名字
    expect("named", Volumes.named([getpid()]).first.map { $0["name"] != nil && $0["app"] == nil } == true)
    expect("the startup disk is not listed", !Volumes.all().contains { $0.url.path == "/" })
}
func checkSettingsLinks() {
    let link = { SettingsPages.link($0, $1)?.absoluteString }
    expect("page", link("com.apple.Battery-Settings.extension", "") == "x-apple.systempreferences:com.apple.Battery-Settings.extension")
    expect("anchor", link("com.apple.settings.PrivacySecurity.extension", "Privacy_ScreenCapture") == "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_ScreenCapture")
    expect("path anchor", link("com.apple.Screen-Time-Settings.extension", "path=downtime")?.hasSuffix("?path=downtime") == true)
    expect("spaced anchor", link("com.apple.x", "a b/c")?.hasSuffix("?a%20b/c") == true)
    for (id, anchor) in [("", ""), ("a=b", ""), ("a b", ""), ("a?b", ""), ("//example.com", ""), ("a", "b&c"), ("a", "b\n")] { expect("bad link \(id) \(anchor)", link(id, anchor) == nil) }
    expect("not allowed", refusal("0:5: execution error: Not authorized to send Apple events to Finder. (-1743)\n") == "denied:automation")
    expect("canceled", refusal("execution error: User canceled. (-128)") == "failed:canceled")
    expect("other", refusal("execution error: x (-1712)\n") == "failed:execution error: x (-1712)")
}
