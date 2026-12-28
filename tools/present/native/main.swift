import AppKit
import IOKit.pwr_mgt

/// 演示时改了什么记在文件里。程序意外没了，下次打开工具会照着还原。
let note = dataFolder.appendingPathComponent("changed.json")
let manager = "com.apple.WindowManager" as CFString
let focusNames = [true: ["Atlas 勿扰开", "Atlas Focus On"], false: ["Atlas 勿扰关", "Atlas Focus Off"]]

func iconsHidden() -> Bool { CFPreferencesAppSynchronize(manager); return CFPreferencesCopyAppValue("StandardHideDesktopIcons" as CFString, manager) as? Bool ?? false }
func hideIcons(_ on: Bool) -> Bool {
    CFPreferencesSetAppValue("StandardHideDesktopIcons" as CFString, on as CFBoolean, manager)
    CFPreferencesAppSynchronize(manager)
    return iconsHidden() == on
}
func shortcut(_ on: Bool) -> String? {
    guard let all = try? run("/usr/bin/shortcuts", ["list"]), all.code == 0 else { return nil }
    let names = Set(all.out.split(separator: "\n").map(String.init))
    return focusNames[on]!.first { names.contains($0) }
}
func focus(_ on: Bool) -> Bool { shortcut(on).map { (try? run("/usr/bin/shortcuts", ["run", $0]))?.code == 0 } ?? false }
func remember(_ changed: [String]) {
    try? FileManager.default.createDirectory(at: dataFolder, withIntermediateDirectories: true)
    if changed.isEmpty { try? FileManager.default.removeItem(at: note) } else { try? JSONSerialization.data(withJSONObject: changed).write(to: note) }
}
/// 只还原我们改过的。
func undo() -> [String] {
    guard let data = try? Data(contentsOf: note), let changed = try? JSONSerialization.jsonObject(with: data) as? [String] else { return [] }
    var failed: [String] = []
    if changed.contains("icons"), !hideIcons(false) { failed.append(say("桌面图标没能放回来", "Desktop icons couldn’t be brought back")) }
    if changed.contains("focus"), !focus(false) { failed.append(say("勿扰没能关掉", "Focus couldn’t be turned off")) }
    remember([])
    return failed
}
switch CommandLine.arguments.dropFirst().first {
case "recover": tell(undo()); exit(0)
case "focus": tell(["on": shortcut(true) != nil, "off": shortcut(false) != nil]); exit(0)
case "shortcuts": NSWorkspace.shared.open(URL(string: "shortcuts://create-shortcut")!); tell(true); exit(0)
default: break
}
var hold = IOPMAssertionID(0)
onLeave { _ = undo() }
listen { message in
    guard message["on"] as? Bool == true else {
        tell(["ended": undo()])
        exit(0)
    }
    var (done, failed, changed): ([String], [String], [String]) = ([], [], [])
    if message["awake"] as? Bool != false {
        if IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleDisplaySleep as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn), "Atlas" as CFString, &hold) == kIOReturnSuccess { done.append(say("屏幕不会自己变黑", "the screen stays on")) } else { failed.append(say("保持唤醒没成功", "staying awake failed")) }
    }
    if message["icons"] as? Bool != false {
        if iconsHidden() { done.append(say("桌面图标本来就藏着", "desktop icons were already hidden")) }
        else {
            // 先记下来再改，中间断了也还原得了
            changed.append("icons")
            remember(changed)
            if hideIcons(true) { done.append(say("桌面图标藏起来了", "desktop icons are hidden")) } else { failed.append(say("桌面图标没藏起来", "desktop icons couldn’t be hidden")) }
        }
    }
    if message["focus"] as? Bool == true {
        if shortcut(true) == nil || shortcut(false) == nil { failed.append(say("勿扰要先设一下", "Focus needs a quick setup")) }
        else {
            changed.append("focus")
            remember(changed)
            if focus(true) { done.append(say("勿扰打开了", "Focus is on")) } else { failed.append(say("勿扰没打开", "Focus couldn’t be turned on")) }
        }
    }
    tell(["done": done, "failed": failed])
}
stay()
