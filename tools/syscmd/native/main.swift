import AppKit

/// 用户自己开着的应用，不算访达和 Atlas。
func apps() -> [NSRunningApplication] {
    let atlas = getppid()
    return NSWorkspace.shared.runningApplications.filter {
        $0.activationPolicy == .regular && $0.bundleIdentifier != "com.apple.finder" && $0.processIdentifier != atlas
    }
}
func disks() -> [URL] {
    let keys: [URLResourceKey] = [.volumeIsEjectableKey, .volumeIsRemovableKey, .volumeIsInternalKey, .volumeIsLocalKey]
    let all = FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: keys, options: .skipHiddenVolumes) ?? []
    return all.filter { url in
        guard let v = try? url.resourceValues(forKeys: Set(keys)) else { return false }
        return v.volumeIsEjectable == true || v.volumeIsRemovable == true || (v.volumeIsInternal == false && v.volumeIsLocal == true)
    }
}
func lock() throws {
    // 苹果没有公开的锁屏接口，登录窗口自己用的就是它
    guard let library = dlopen("/System/Library/PrivateFrameworks/login.framework/Versions/Current/login", RTLD_LAZY),
          let found = dlsym(library, "SACLockScreenImmediate") else { throw Problem("这个系统版本锁不了屏", "Locking isn’t available on this version of macOS") }
    _ = unsafeBitCast(found, to: (@convention(c) () -> Int32).self)()
}

once([
    "lock": { _ in try lock(); return true },
    "sleep": { _ in try must("/usr/bin/pmset", ["sleepnow"]) },
    "display-off": { _ in try must("/usr/bin/pmset", ["displaysleepnow"]) },
    "screensaver": { _ in try must("/usr/bin/open", ["-a", "ScreenSaverEngine"]) },
    "trash-count": { _ in Int(try script("tell application \"Finder\" to count items of trash").int32Value) },
    "empty-trash": { _ in try script("tell application \"Finder\" to empty trash"); return true },
    "apps": { _ in apps().map { $0.localizedName ?? "" } },
    "quit-all": { _ in apps().filter { !$0.terminate() }.map { $0.localizedName ?? "" } },
    "hide-others": { _ in
        let front = NSWorkspace.shared.frontmostApplication
        for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular && app != front { app.hide() }
        return true
    },
    "eject": { _ in
        var (done, failed) = ([String](), [String]())
        for disk in disks() {
            do {
                try NSWorkspace.shared.unmountAndEjectDevice(at: disk)
                done.append(disk.lastPathComponent)
            } catch { failed.append("\(disk.lastPathComponent)：\(explain(error))") }
        }
        return ["done": done, "failed": failed]
    },
    "log-out": { _ in try script("tell application \"System Events\" to log out"); return true },
    "restart": { _ in try script("tell application \"System Events\" to restart"); return true },
    "shut-down": { _ in try script("tell application \"System Events\" to shut down"); return true },
])
