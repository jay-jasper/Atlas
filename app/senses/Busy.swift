// 现在能不能打断用户。
import AppKit
import IOKit.pwr_mgt

/// 最前面的应用不让屏幕变黑：在放视频、在演示。
private func watching(_ front: pid_t) -> Bool {
    var found: Unmanaged<CFDictionary>?
    guard IOPMCopyAssertionsByProcess(&found) == kIOReturnSuccess, let all = found?.takeRetainedValue() as? [NSNumber: [[String: Any]]] else { return false }
    return all.contains { pid, rows in pid.int32Value == front && rows.contains { ["PreventUserIdleDisplaySleep", "NoDisplaySleepAssertion"].contains($0["AssertType"] as? String ?? "") } }
}
private func fullScreen(_ front: pid_t) -> Bool {
    let screens = DispatchQueue.main.sync { NSScreen.screens.map(\.frame.size) }
    return (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []).contains { one in
        guard one[kCGWindowOwnerPID as String] as? pid_t == front, one[kCGWindowLayer as String] as? Int == 0, let box = (one[kCGWindowBounds as String] as? NSDictionary).flatMap({ CGRect(dictionaryRepresentation: $0) }) else { return false }
        return screens.contains(box.size)
    }
}
func busy() -> String? {
    if microphone() || camera() { return "call" }
    guard let front = NSWorkspace.shared.frontmostApplication?.processIdentifier else { return nil }
    return watching(front) ? "watching" : fullScreen(front) ? "fullScreen" : nil
}
