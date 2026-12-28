import AppKit

struct Rule {
    let (id, zh, en, zhWhat, enWhat): (String, String, String, String, String)
    /// 最后一段可以是 `*`。
    let paths: [String]
    /// 这些应用开着就跳过。
    var apps: [String] = []
    /// 这些命令在跑就跳过。
    var tools: [String] = []
    /// 只告诉用户占了多少，不给删。
    var look = false
}
let library = "~/Library/"
let chrome = ["Cache", "Code Cache", "GPUCache", "Service Worker/CacheStorage"]
func browser(_ id: String, _ name: String, _ folder: String, _ app: String) -> Rule {
    Rule(id: id, zh: "\(name) 的缓存", en: "\(name) cache", zhWhat: "网页第一次打开会慢一点。登录、密码、历史都不动", enWhat: "Pages load a little slower the first time. Sign-ins, passwords and history stay", paths: [library + "Caches/\(folder)/*"], apps: [app])
}
func electron(_ id: String, _ name: String, _ folder: String, _ app: String) -> Rule {
    Rule(id: id, zh: "\(name) 的缓存", en: "\(name) cache", zhWhat: "下次打开会重新下载图片。登录和设置都不动", enWhat: "Images download again next time. Sign-in and settings stay", paths: chrome.map { library + "Application Support/\(folder)/\($0)" }, apps: [app])
}
let again = ("下次用到时自动重新下载", "Downloads again the next time it’s needed")
let rules: [Rule] = [
    Rule(id: "derived", zh: "Xcode 的编译结果", en: "Xcode build results", zhWhat: "下次编译要从头来，会慢一次", enWhat: "The next build starts from scratch", paths: [library + "Developer/Xcode/DerivedData/*"], apps: ["com.apple.dt.Xcode"], tools: ["xcodebuild"]),
    Rule(id: "support", zh: "旧 iPhone 系统的调试文件", en: "Debug files for old iOS versions", zhWhat: "再插上那台 iPhone 时重新拷一次，要几分钟", enWhat: "Copied again when you connect that iPhone, which takes a few minutes", paths: [library + "Developer/Xcode/iOS DeviceSupport/*", library + "Developer/Xcode/watchOS DeviceSupport/*"], apps: ["com.apple.dt.Xcode"]),
    Rule(id: "simulator", zh: "iPhone 仿真环境的缓存", en: "iPhone Simulator cache", zhWhat: "下次启动会慢一点，里面装的应用不动", enWhat: "Starts a little slower next time. Installed apps stay", paths: [library + "Developer/CoreSimulator/Caches/*"], apps: ["com.apple.iphonesimulator"]),
    Rule(id: "npm", zh: "npm 下载的包", en: "npm downloads", zhWhat: again.0, enWhat: again.1, paths: ["~/.npm/_cacache", "~/.npm/_npx"], tools: ["npm", "npx"]),
    Rule(id: "yarn", zh: "Yarn 下载的包", en: "Yarn downloads", zhWhat: again.0, enWhat: again.1, paths: [library + "Caches/Yarn", "~/.yarn/berry/cache"], tools: ["yarn"]),
    Rule(id: "bun", zh: "Bun 下载的包", en: "Bun downloads", zhWhat: again.0, enWhat: again.1, paths: ["~/.bun/install/cache"], tools: ["bun"]),
    Rule(id: "pip", zh: "pip 和 uv 下载的包", en: "pip and uv downloads", zhWhat: again.0, enWhat: again.1, paths: [library + "Caches/pip", "~/.cache/pip", "~/.cache/uv"], tools: ["pip", "pip3", "uv"]),
    Rule(id: "brew", zh: "Homebrew 下载的安装包", en: "Homebrew downloads", zhWhat: "装好的软件不受影响", enWhat: "Installed software isn’t affected", paths: [library + "Caches/Homebrew/*"], tools: ["brew"]),
    Rule(id: "cargo", zh: "Rust 下载的包", en: "Rust downloads", zhWhat: again.0, enWhat: again.1, paths: ["~/.cargo/registry/cache", "~/.cargo/registry/src"], tools: ["cargo", "rustc"]),
    Rule(id: "go", zh: "Go 的编译缓存", en: "Go build cache", zhWhat: "下次编译慢一次", enWhat: "The next build is slower", paths: [library + "Caches/go-build"], tools: ["go"]),
    Rule(id: "gradle", zh: "Gradle 的缓存", en: "Gradle cache", zhWhat: "下次编译会重新下载，要联网", enWhat: "Downloads again on the next build, so you need to be online", paths: ["~/.gradle/caches"], apps: ["com.google.android.studio"], tools: ["gradle"]),
    Rule(id: "pods", zh: "CocoaPods 的缓存", en: "CocoaPods cache", zhWhat: again.0, enWhat: again.1, paths: [library + "Caches/CocoaPods"], tools: ["pod"]),
    Rule(id: "playwright", zh: "Playwright 装的浏览器", en: "Playwright browsers", zhWhat: "下次跑测试前要重新装", enWhat: "Reinstall them before your next test run", paths: [library + "Caches/ms-playwright"]),
    Rule(id: "jetbrains", zh: "JetBrains 的缓存", en: "JetBrains cache", zhWhat: "打开项目时重新建索引", enWhat: "Projects are indexed again when you open them", paths: [library + "Caches/JetBrains/*"], apps: ["com.jetbrains.intellij", "com.jetbrains.WebStorm", "com.jetbrains.pycharm", "com.jetbrains.goland", "com.jetbrains.CLion", "com.jetbrains.rustrover", "com.jetbrains.intellij.ce", "com.jetbrains.pycharm.ce"]),
    electron("vscode", "VS Code", "Code", "com.microsoft.VSCode"),
    electron("cursor", "Cursor", "Cursor", "com.todesktop.230313mzl4w4u92"),
    browser("chrome", "Chrome", "Google/Chrome", "com.google.Chrome"),
    browser("edge", "Edge", "Microsoft Edge", "com.microsoft.edgemac"),
    browser("firefox", "Firefox", "Firefox/Profiles", "org.mozilla.firefox"),
    browser("arc", "Arc", "Arc", "company.thebrowser.Browser"),
    electron("slack", "Slack", "Slack", "com.tinyspeck.slackmacgap"),
    electron("discord", "Discord", "discord", "com.hnc.Discord"),
    Rule(id: "spotify", zh: "Spotify 的缓存", en: "Spotify cache", zhWhat: "听过的歌重新加载，下载的歌不动", enWhat: "Songs stream again. Downloads stay", paths: [library + "Caches/com.spotify.client"], apps: ["com.spotify.client"]),
    Rule(id: "reports", zh: "崩溃报告", en: "Crash reports", zhWhat: "排查以前的崩溃时会用到，平时没用", enWhat: "Only useful for looking into past crashes", paths: [library + "Logs/DiagnosticReports/*"]),
    // 只看，不给删
    Rule(id: "backup", zh: "iPhone 和 iPad 的备份", en: "iPhone and iPad backups", zhWhat: "删了就没有备份了。要删到访达里那台设备的页面删", enWhat: "Deleting them leaves you with no backup. Manage them in Finder, on the device’s page", paths: [library + "Application Support/MobileSync/Backup"], look: true),
    Rule(id: "docker", zh: "Docker 的镜像和数据", en: "Docker images and data", zhWhat: "里面可能有你的数据库。用 docker system df 看，用 docker system prune 清", enWhat: "May hold your databases. Check with docker system df and clean with docker system prune", paths: [library + "Containers/com.docker.docker/Data/vms"], look: true),
    Rule(id: "wechat", zh: "微信的聊天文件", en: "WeChat files", zhWhat: "是聊天记录，删了找不回来。到微信设置里清", enWhat: "These are your chats and can’t be recovered. Clean them up in WeChat’s settings", paths: [library + "Containers/com.tencent.xinWeChat/Data"], look: true),
    Rule(id: "sessions", zh: "Claude Code 和 Codex 的会话", en: "Claude Code and Codex sessions", zhWhat: "是你和 AI 的对话，删了接不上", enWhat: "Your conversations. You can’t resume them once they’re gone", paths: ["~/.claude/projects", "~/.codex/sessions"], look: true),
    Rule(id: "models", zh: "本地 AI 模型", en: "Local AI models", zhWhat: "重新下载要很久。到 Ollama 或 LM Studio 里删", enWhat: "Slow to download again. Remove them in Ollama or LM Studio", paths: ["~/.ollama/models", "~/.lmstudio/models"], look: true),
]
func full(_ path: String) -> [URL] {
    let path = path.replacingOccurrences(of: "~", with: NSHomeDirectory(), options: .anchored)
    guard path.hasSuffix("/*") else { return FileManager.default.fileExists(atPath: path) ? [URL(fileURLWithPath: path)] : [] }
    let folder = URL(fileURLWithPath: String(path.dropLast(2)))
    return ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []).filter { $0 != ".DS_Store" }.map { folder.appendingPathComponent($0) }
}
/// 读不到就是空的，不写 0。
func weigh(_ url: URL) -> Int64? {
    var s = stat()
    guard lstat(url.path, &s) == 0 else { return nil }
    guard s.st_mode & S_IFMT == S_IFDIR else { return Int64(s.st_blocks) * 512 }
    guard let list = fts_open([strdup(url.path), nil], FTS_PHYSICAL | FTS_NOCHDIR | FTS_XDEV, nil) else { return nil }
    defer { fts_close(list) }
    var total: Int64 = 0
    while let one = fts_read(list) {
        if one.pointee.fts_info == FTS_DNR, one.pointee.fts_level == 0 { return nil }
        if one.pointee.fts_info != FTS_DP, let s = one.pointee.fts_statp { total += Int64(s.pointee.st_blocks) * 512 }
    }
    return total
}
/// 在用它的应用或命令；没有就是空的。
func user(_ rule: Rule) -> String? {
    if let app = NSWorkspace.shared.runningApplications.first(where: { rule.apps.contains($0.bundleIdentifier ?? "") }) { return app.localizedName }
    guard !rule.tools.isEmpty, let all = try? run("/bin/ps", ["-axo", "comm="]).out else { return nil }
    let names = Set(all.split(separator: "\n").map { String($0.split(separator: "/").last ?? "") })
    return rule.tools.first { names.contains($0) }
}
if CommandLine.arguments.dropFirst().first == "look" {
    // 边量边报，不等最慢的那个
    DispatchQueue.concurrentPerform(iterations: rules.count) { n in
        let rule = rules[n]
        let urls = rule.paths.flatMap(full)
        guard !urls.isEmpty else { return }
        let sizes = urls.map(weigh)
        var one: [String: Any] = ["id": rule.id, "name": say(rule.zh, rule.en), "what": say(rule.zhWhat, rule.enWhat), "look": rule.look, "paths": rule.paths, "missed": sizes.filter { $0 == nil }.count, "size": sizes.compactMap { $0 }.reduce(0, +)]
        if let busy = user(rule) { one["busy"] = busy }
        tell(["rule": one])
    }
    tell(["done": true])
    exit(0)
}
once([
    "clean": { args in
        var (freed, done, skipped): (Int64, Int, [String]) = (0, 0, [])
        for rule in rules where args.contains(rule.id) && !rule.look {
            if let busy = user(rule) { skipped.append(say("\(rule.zh)：\(busy) 开着", "\(rule.en): \(busy) is open")); continue }
            var bad = 0
            for url in rule.paths.flatMap(full) {
                let bytes = weigh(url) ?? 0
                do { try FileManager.default.trashItem(at: url, resultingItemURL: nil); freed += bytes; done += 1 } catch { bad += 1 }
            }
            if bad > 0 { skipped.append(say("\(rule.zh)：\(bad) 项系统不让动", "\(rule.en): macOS protected \(bad) items")) }
        }
        return ["freed": freed, "done": done, "skipped": skipped]
    },
    "reveal": { args in
        guard let rule = rules.first(where: { $0.id == args.first }) else { return false }
        NSWorkspace.shared.activateFileViewerSelecting(Array(rule.paths.flatMap(full).prefix(1)))
        return true
    },
    "trash": { _ in NSWorkspace.shared.open(URL(fileURLWithPath: NSHomeDirectory() + "/.Trash")) },
])
