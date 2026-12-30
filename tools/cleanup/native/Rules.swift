// 能清的缓存，和它们在哪。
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
    /// 能清，但重来一次麻烦，不替用户勾。
    var ask = false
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
    Rule(id: "playwright", zh: "Playwright 装的浏览器", en: "Playwright browsers", zhWhat: "下次跑测试前要重新装", enWhat: "Reinstall them before your next test run", paths: [library + "Caches/ms-playwright"], ask: true),
    Rule(id: "jetbrains", zh: "JetBrains 的缓存", en: "JetBrains cache", zhWhat: "打开项目时重新建索引", enWhat: "Projects are indexed again when you open them", paths: [library + "Caches/JetBrains/*"], apps: ["com.jetbrains.intellij", "com.jetbrains.WebStorm", "com.jetbrains.pycharm", "com.jetbrains.goland", "com.jetbrains.CLion", "com.jetbrains.rustrover", "com.jetbrains.intellij.ce", "com.jetbrains.pycharm.ce"]),
    electron("vscode", "VS Code", "Code", "com.microsoft.VSCode"),
    electron("cursor", "Cursor", "Cursor", "com.todesktop.230313mzl4w4u92"),
    browser("chrome", "Chrome", "Google/Chrome", "com.google.Chrome"),
    browser("edge", "Edge", "Microsoft Edge", "com.microsoft.edgemac"),
    browser("firefox", "Firefox", "Firefox/Profiles", "org.mozilla.firefox"),
    browser("arc", "Arc", "Arc", "company.thebrowser.Browser"),
    electron("slack", "Slack", "Slack", "com.tinyspeck.slackmacgap"),
    electron("discord", "Discord", "discord", "com.hnc.Discord"),
    Rule(id: "spotify", zh: "Spotify 的缓存", en: "Spotify cache", zhWhat: "听过的歌重新加载，下载到本机的歌可能要重新下载", enWhat: "Songs stream again. Songs you downloaded may need downloading again", paths: [library + "Caches/com.spotify.client"], apps: ["com.spotify.client"], ask: true),
    Rule(id: "reports", zh: "崩溃报告", en: "Crash reports", zhWhat: "排查以前的崩溃时会用到，平时没用", enWhat: "Only useful for looking into past crashes", paths: [library + "Logs/DiagnosticReports/*"]),
    // 只看，不给删
    Rule(id: "backup", zh: "iPhone 和 iPad 的备份", en: "iPhone and iPad backups", zhWhat: "删了就没有备份了。要删到访达里那台设备的页面删", enWhat: "Deleting them leaves you with no backup. Manage them in Finder, on the device’s page", paths: [library + "Application Support/MobileSync/Backup"], look: true),
    Rule(id: "docker", zh: "Docker 的镜像和数据", en: "Docker images and data", zhWhat: "里面可能有你的数据库。用 docker system df 看，用 docker system prune 清", enWhat: "May hold your databases. Check with docker system df and clean with docker system prune", paths: [library + "Containers/com.docker.docker/Data/vms"], look: true),
    Rule(id: "wechat", zh: "微信的聊天文件", en: "WeChat files", zhWhat: "是聊天记录，删了找不回来。到微信设置里清", enWhat: "These are your chats and can’t be recovered. Clean them up in WeChat’s settings", paths: [library + "Containers/com.tencent.xinWeChat/Data"], look: true),
    Rule(id: "sessions", zh: "Claude Code 和 Codex 的会话", en: "Claude Code and Codex sessions", zhWhat: "是你和 AI 的对话，删了接不上", enWhat: "Your conversations. You can’t resume them once they’re gone", paths: ["~/.claude/projects", "~/.codex/sessions"], look: true),
    Rule(id: "models", zh: "本地 AI 模型", en: "Local AI models", zhWhat: "重新下载要很久。到 Ollama 或 LM Studio 里删", enWhat: "Slow to download again. Remove them in Ollama or LM Studio", paths: ["~/.ollama/models", "~/.lmstudio/models"], look: true),
]

/// 自检时换成假的文件夹，平时不动。
var home = NSHomeDirectory()
var root = ""
func place(_ path: String) -> String { path.hasPrefix("~") ? home + path.dropFirst() : root + path }
func here(_ path: String) -> Bool { var s = stat(); return lstat(path, &s) == 0 }
func names(in folder: String) -> [String] { (try? FileManager.default.contentsOfDirectory(atPath: folder)) ?? [] }
func full(_ path: String) -> [URL] {
    guard !closedOff(place(path)) else { return [] }
    guard path.hasSuffix("/*") else { return here(place(path)) ? [URL(fileURLWithPath: place(path))] : [] }
    let folder = URL(fileURLWithPath: place(String(path.dropLast(2))))
    return names(in: folder.path).filter { $0 != ".DS_Store" }.map { folder.appendingPathComponent($0) }
}
/// 没有“完全磁盘访问”时，看别的应用的容器系统会弹窗，就不去看。只试着打开，不读内容。
var fullAccess: Bool = {
    let file = open(NSHomeDirectory() + "/Library/Application Support/com.apple.TCC/TCC.db", O_RDONLY)
    if file >= 0 { close(file) }
    return file >= 0
}()
/// 去看就会弹窗的地方。
func closedOff(_ path: String) -> Bool {
    !fullAccess && ["Containers", "Group Containers", "Daemon Containers", "Calendars", "Reminders", "Application Support/AddressBook"].contains { path == "\(home)/Library/\($0)" || path.hasPrefix("\(home)/Library/\($0)/") }
}
/// 读不到就是空的，不写 0。
func weigh(_ url: URL) -> Int64? { measure(url.path)?.size }
/// 在用它的应用或命令；没有就是空的。
func user(_ rule: Rule) -> String? {
    if let app = NSWorkspace.shared.runningApplications.first(where: { rule.apps.contains($0.bundleIdentifier ?? "") }) { return app.localizedName }
    guard !rule.tools.isEmpty, let all = try? run("/bin/ps", ["-axo", "comm="]).out else { return nil }
    let names = Set(all.split(separator: "\n").map { String($0.split(separator: "/").last ?? "") })
    return rule.tools.first { names.contains($0) }
}
