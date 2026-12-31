// 别的应用的窗口：有哪些、叫到前面、小图。
import AppKit
import ScreenCaptureKit

@_silgen_name("_AXUIElementGetWindow") private func windowID(_: AXUIElement, _: UnsafeMutablePointer<CGWindowID>) -> AXError

struct AppWindow {
    let id: CGWindowID
    let app: NSRunningApplication
    let title: String
    let frame: CGRect
    let minimized: Bool
    let element: AXUIElement

    /// 叫到前面，准确到这一个窗口。
    func raise() {
        if app.isHidden { app.unhide() }
        if minimized { element.set(kAXMinimizedAttribute, kCFBooleanFalse) }
        element.set(kAXMainAttribute, kCFBooleanTrue)
        element.act(kAXRaiseAction)
        // 从后台直接 activate 会被系统拒绝，这样不会
        AXUIElement.of(app).set(kAXFrontmostAttribute, kCFBooleanTrue)
        app.activate()
    }
    func close() { element.element(kAXCloseButtonAttribute)?.act(kAXPressAction) }
    func minimize() { element.set(kAXMinimizedAttribute, kCFBooleanTrue) }
}
/// 用来找的字：原文、全拼、首字母，都是小写。“备忘录”能用 `beiwang` 和 `bwl` 找到。
func searchable(_ text: String) -> String {
    let latin = NSMutableString(string: text)
    CFStringTransform(latin, nil, kCFStringTransformMandarinLatin, false)
    CFStringTransform(latin, nil, kCFStringTransformStripCombiningMarks, false)
    let words = (latin as String).lowercased().split { !$0.isLetter && !$0.isNumber }
    return "\(text.lowercased())\n\(words.joined())\n\(words.compactMap(\.first).map(String.init).joined())"
}
func number(_ element: AXUIElement) -> CGWindowID {
    var id = CGWindowID(0)
    return windowID(element, &id) == .success ? id : 0
}
/// 一个应用的窗口，不算工具条、弹窗那些小的。
func windows(of app: NSRunningApplication) -> [AppWindow] {
    let list: [AXUIElement] = AXUIElement.of(app).read(kAXWindowsAttribute) ?? []
    return list.compactMap { one in
        let v = one.many([kAXTitleAttribute, kAXSubroleAttribute, kAXMinimizedAttribute])
        guard let frame = one.frame, frame.width > 80, frame.height > 60, [kAXStandardWindowSubrole, kAXDialogSubrole].contains(v[1] as? String ?? "") else { return nil }
        let id = number(one)
        guard id != 0 else { return nil }
        return AppWindow(id: id, app: app, title: v[0] as? String ?? "", frame: frame, minimized: v[2] as? Bool ?? false, element: one)
    }
}
/// 窗口的小图。没有录屏权限、最小化了，都没有图。
func shots(_ ids: [CGWindowID], longest: CGFloat, _ each: @escaping (CGWindowID, CGImage) -> Void) {
    guard CGPreflightScreenCaptureAccess(), !ids.isEmpty else { return }
    Task.detached {
        guard let content = try? await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false) else { return }
        await withTaskGroup(of: Void.self) { group in
            for window in content.windows where ids.contains(window.windowID) {
                group.addTask {
                    let scale = min(1, longest / max(window.frame.width, window.frame.height, 1)) * 2
                    let wanted = SCStreamConfiguration()
                    (wanted.width, wanted.height, wanted.showsCursor) = (max(1, Int(window.frame.width * scale)), max(1, Int(window.frame.height * scale)), false)
                    guard let image = try? await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: window), configuration: wanted) else { return }
                    await MainActor.run { each(window.windowID, image) }
                }
            }
        }
    }
}
