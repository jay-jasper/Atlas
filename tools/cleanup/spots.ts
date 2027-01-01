// “系统数据”里认得出的东西：是什么、谁的、能不能动、要动该去哪动。只有字和位置，量和清都在 Atlas 那边。
import { say } from "atlas-sdk";
import { type Found, type Kind, windows } from "./data";
import { onWindows, spotsOnWindows, watchedOnWindows } from "./windows";

export const again = () => say("下次用到时自动重新下载", "Downloads again the next time it’s needed");
export const kept = () => say("保存的图片和网页，用于加快打开速度", "Saved images and pages that make opening faster");
const finder = () => say("请先在访达中查看，再决定是否删除", "Look at it in Finder before deciding");

export interface Clearable {
  id: string;
  kind: Kind;
  name: string;
  /** 是什么。 */
  of: string;
  /** 删了会怎样。 */
  what: string;
  /** 能清，但重来一次麻烦，不替用户勾。 */
  ask?: boolean;
}
export interface Watched { id: string; name: string; what: string; paths: string[] }
/** 能清的缓存。编号是 Atlas 认得的，在哪、谁开着就不清都由 Atlas 定，见 `app/work/src/scan/caches.rs`。 */
export const clearable = () => (windows() ? onWindows() : onMac());
/** 清理页里只告诉用户占了多少，不给删。 */
export const watched = () => (windows() ? watchedOnWindows() : watchedOnMac());

const onMac = (): Clearable[] => [
  { id: "derived", kind: "dev", name: say("Xcode 编译结果", "Xcode build results"), of: say("Xcode 每次编译产生的中间文件", "Intermediate files from each Xcode build"), what: say("下次编译需要从头开始，会较慢", "The next build starts from scratch, so it’s slower") },
  { id: "support", kind: "dev", name: say("旧 iPhone 系统的调试文件", "Debug files for old iOS versions"), of: say("Xcode 从你的 iPhone 复制的系统文件，用于调试", "System files Xcode copied from your iPhone for debugging"), what: say("再次连接该 iPhone 时会重新复制，需要几分钟", "Copied again when you connect that iPhone, which takes a few minutes") },
  { id: "simulator", kind: "sim", name: say("iPhone 模拟器的缓存", "iPhone Simulator cache"), of: say("模拟器启动时产生的缓存", "Built up when a simulated iPhone starts"), what: say("下次启动会稍慢，已安装的应用不受影响", "Starts a little slower next time. Installed apps aren’t affected") },
  { id: "npm", kind: "pkg", name: say("npm 下载的包", "npm downloads"), of: say("npm 安装软件包时下载的文件", "Files npm downloaded to install packages"), what: again() },
  { id: "yarn", kind: "pkg", name: say("Yarn 下载的包", "Yarn downloads"), of: say("Yarn 安装软件包时下载的文件", "Files Yarn downloaded to install packages"), what: again() },
  { id: "bun", kind: "pkg", name: say("Bun 下载的包", "Bun downloads"), of: say("Bun 安装软件包时下载的文件", "Files Bun downloaded to install packages"), what: again() },
  { id: "pip", kind: "pkg", name: say("pip 和 uv 下载的包", "pip and uv downloads"), of: say("安装 Python 软件包时下载的文件", "Files downloaded to install Python packages"), what: again() },
  { id: "brew", kind: "pkg", name: say("Homebrew 下载的安装包", "Homebrew downloads"), of: say("Homebrew 安装软件时下载的安装包", "Installers Homebrew downloaded"), what: say("已安装的软件不受影响", "Installed software isn’t affected") },
  { id: "cargo", kind: "pkg", name: say("Rust 下载的包", "Rust downloads"), of: say("编译 Rust 项目时下载的源码", "Source code downloaded for Rust projects"), what: again() },
  { id: "go", kind: "dev", name: say("Go 的编译缓存", "Go build cache"), of: say("Go 保留的编译结果，用于加快下次编译", "Compiled Go results kept to speed up the next build"), what: say("下次编译会较慢", "The next build is slower") },
  { id: "gradle", kind: "pkg", name: say("Gradle 的缓存", "Gradle cache"), of: say("编译安卓和 Java 项目时下载的文件", "Files downloaded for Android and Java projects"), what: say("下次编译时重新下载，需要联网", "Downloads again on the next build, so you need to be online") },
  { id: "pods", kind: "pkg", name: say("CocoaPods 的缓存", "CocoaPods cache"), of: say("CocoaPods 为 iOS 项目下载的文件", "Files CocoaPods downloaded for iOS projects"), what: again() },
  { id: "playwright", kind: "dev", name: say("Playwright 安装的浏览器", "Playwright browsers"), of: say("用于自动测试网页的浏览器", "Browsers used for automated web tests"), what: say("下次运行测试前需要重新安装", "Reinstall them before your next test run"), ask: true },
  { id: "jetbrains", kind: "dev", name: say("JetBrains 的缓存", "JetBrains cache"), of: say("IDEA、PyCharm 等为项目建立的索引", "Project indexes built by IDEA, PyCharm and others"), what: say("打开项目时会重新建立索引", "Projects are indexed again when you open them") },
  { id: "vscode", kind: "cache", name: say("VS Code 的缓存", "VS Code cache"), of: kept(), what: say("下次打开时会重新下载图片，登录状态和设置不受影响", "Images download again next time. Sign-in and settings aren’t affected") },
  { id: "cursor", kind: "cache", name: say("Cursor 的缓存", "Cursor cache"), of: kept(), what: say("下次打开时会重新下载图片，登录状态和设置不受影响", "Images download again next time. Sign-in and settings aren’t affected") },
  { id: "chrome", kind: "cache", name: say("Chrome 的缓存", "Chrome cache"), of: kept(), what: say("网页首次打开会稍慢，登录状态、密码和历史记录不受影响", "Pages load a little slower the first time. Sign-ins, passwords and history aren’t affected") },
  { id: "edge", kind: "cache", name: say("Edge 的缓存", "Edge cache"), of: kept(), what: say("网页首次打开会稍慢，登录状态、密码和历史记录不受影响", "Pages load a little slower the first time. Sign-ins, passwords and history aren’t affected") },
  { id: "firefox", kind: "cache", name: say("Firefox 的缓存", "Firefox cache"), of: kept(), what: say("网页首次打开会稍慢，登录状态、密码和历史记录不受影响", "Pages load a little slower the first time. Sign-ins, passwords and history aren’t affected") },
  { id: "arc", kind: "cache", name: say("Arc 的缓存", "Arc cache"), of: kept(), what: say("网页首次打开会稍慢，登录状态、密码和历史记录不受影响", "Pages load a little slower the first time. Sign-ins, passwords and history aren’t affected") },
  { id: "slack", kind: "cache", name: say("Slack 的缓存", "Slack cache"), of: kept(), what: say("下次打开时会重新下载图片，登录状态和设置不受影响", "Images download again next time. Sign-in and settings aren’t affected") },
  { id: "discord", kind: "cache", name: say("Discord 的缓存", "Discord cache"), of: kept(), what: say("下次打开时会重新下载图片，登录状态和设置不受影响", "Images download again next time. Sign-in and settings aren’t affected") },
  { id: "spotify", kind: "cache", name: say("Spotify 的缓存", "Spotify cache"), of: kept(), what: say("听过的歌曲会重新加载，已下载的歌曲可能需要重新下载", "Songs stream again. Songs you downloaded may need downloading again"), ask: true },
  { id: "reports", kind: "logs", name: say("崩溃报告", "Crash reports"), of: say("应用意外退出时系统生成的报告", "Reports macOS writes when an app crashes"), what: say("仅在排查以前的崩溃时有用", "Only useful for looking into past crashes") },
];
const watchedOnMac = (): Watched[] => [
  { id: "backup", name: say("iPhone 和 iPad 的备份", "iPhone and iPad backups"), what: say("删除后将没有备份。请在访达中该设备的页面管理。", "Deleting them leaves you with no backup. Manage them in Finder, on the device’s page."), paths: ["~/Library/Application Support/MobileSync/Backup"] },
  { id: "docker", name: say("Docker 的镜像和数据", "Docker images and data"), what: say("可能包含你的数据库。用 docker system df 查看，用 docker system prune 清理。", "May hold your databases. Check with docker system df and clean with docker system prune."), paths: ["~/Library/Containers/com.docker.docker/Data/vms"] },
  { id: "wechat", name: say("微信的聊天文件", "WeChat files"), what: say("这些是聊天记录，删除后无法恢复。请在微信的设置中清理。", "These are your chats and can’t be recovered once deleted. Clean them up in WeChat’s settings."), paths: ["~/Library/Containers/com.tencent.xinWeChat/Data"] },
  { id: "sessions", name: say("Claude Code 和 Codex 的会话", "Claude Code and Codex sessions"), what: say("这些是你与 AI 的对话，删除后无法继续", "Your conversations with AI. You can’t resume them once they’re deleted"), paths: ["~/.claude/projects", "~/.codex/sessions"] },
  { id: "models", name: say("本地 AI 模型", "Local AI models"), what: say("重新下载耗时较长。请在 Ollama 或 LM Studio 中删除。", "Slow to download again. Remove them in Ollama or LM Studio."), paths: ["~/.ollama/models", "~/.lmstudio/models"] },
];

export type Spot = Pick<Found, "id" | "kind" | "level" | "name" | "what" | "how" | "paths" | "command" | "clean">;
export const spots = (): Spot[] => [
  ...clearable().map((one): Spot => ({ id: one.id, kind: one.kind, level: one.ask ? "judge" : "free", name: one.name, what: one.of, how: one.what, paths: [`cache:${one.id}`], clean: one.id })),
  ...(windows() ? spotsOnWindows() : spotsOnMac()),
];
const spotsOnMac = (): Spot[] => [
  // 缓存和日志
  { id: "caches", kind: "cache", level: "judge", name: say("其他应用的缓存", "Other apps’ caches"), what: say("由各应用保存，大多可以重建，但有些应用会将重要数据放在这里", "Kept by each app. Most of it rebuilds, but some apps keep important data here"), how: say("请在应用的设置中清理；直接删除前先退出该应用", "Clear it in the app’s settings, or quit the app before deleting anything"), paths: ["~/Library/Caches"] },
  { id: "syscaches", kind: "cache", level: "keep", name: say("系统的缓存", "System caches"), what: say("由 macOS 和后台程序共用", "Shared by macOS and background programs"), how: say("系统会自动清理，无需处理", "macOS clears this automatically"), paths: ["/Library/Caches"] },
  { id: "logs", kind: "logs", level: "free", name: say("应用的日志", "App logs"), what: say("应用的运行记录，仅用于排查问题", "Records of how apps ran. Only used to look into problems"), how: say("在访达中打开，将旧日志移到废纸篓", "Open it in Finder and move old logs to the Trash"), paths: ["~/Library/Logs"] },
  { id: "syslogs", kind: "logs", level: "keep", name: say("系统的日志", "System logs"), what: say("macOS 和后台程序的运行记录", "Records written by macOS and background programs"), how: say("系统会定期删除旧日志", "macOS removes old ones automatically"), paths: ["/Library/Logs", "/private/var/log", "/private/var/db/diagnostics", "/private/var/db/uuidtext"] },
  // 系统自己的
  { id: "assets", kind: "system", level: "keep", name: say("系统下载的资源", "Assets macOS downloaded"), what: say("听写、朗读声音、字体和 Apple 智能模型", "Dictation, voices, fonts and Apple Intelligence models"), how: say("如需减少占用，可在系统设置中关闭不需要的语言、声音和 Apple 智能", "To shrink it, turn off languages and voices you don’t need, or Apple Intelligence, in System Settings"), paths: ["/System/Library/AssetsV2"] },
  { id: "aerials", kind: "system", level: "judge", name: say("航拍墙纸和屏保", "Aerial wallpapers and screen savers"), what: say("系统下载的高清风景视频", "High-resolution landscape videos macOS downloaded"), how: say("请在“系统设置 › 墙纸”中更换，并移除已下载的视频", "Switch in System Settings › Wallpaper, where downloaded ones can be removed"), paths: ["/Library/Application Support/com.apple.idleassetsd"] },
  { id: "temp", kind: "system", level: "keep", name: say("临时文件", "Temporary files"), what: say("由正在运行的应用产生", "Created by apps that are running"), how: say("重新启动后，系统会清理其中一部分", "Restart your Mac and macOS clears some of it"), paths: ["/private/var/folders", "/private/tmp"] },
  { id: "search", kind: "system", level: "keep", name: say("聚焦搜索的索引", "Spotlight index"), what: say("用于快速显示搜索结果", "It’s what makes search instant"), how: say("删除后会重新建立，速度变慢且不会节省空间", "It rebuilds if removed, which is slow and saves no space"), paths: ["/System/Volumes/Data/.Spotlight-V100"] },
  { id: "versions", kind: "system", level: "keep", name: say("文稿的历史版本", "Document versions"), what: say("可通过“复原到”恢复的旧版本", "Older versions you can bring back with Revert To"), how: say("删除后无法恢复旧版本", "Old versions can’t be recovered once removed"), paths: ["/System/Volumes/Data/.DocumentRevisions-V100"] },
  // 开发工具
  { id: "archives", kind: "dev", level: "judge", name: say("Xcode 归档", "Xcode archives"), what: say("每次发布应用时保留的归档，用于分析旧版本的崩溃", "One for each release you built, needed to read crashes from that version"), how: say("请在 Xcode 的“窗口 › Organizer”中删除旧归档", "Delete old ones in Xcode, Window › Organizer"), paths: ["~/Library/Developer/Xcode/Archives"] },
  { id: "xcode", kind: "dev", level: "judge", name: say("Xcode 的其他数据", "Other Xcode data"), what: say("预览、文档和设置", "Previews, documentation and settings"), how: finder(), paths: ["~/Library/Developer"] },
  { id: "tools", kind: "dev", level: "keep", name: say("苹果的命令行工具", "Apple command line tools"), what: say("包含 git 和编译器", "Includes git and the compilers"), how: say("许多开发工具依赖于此", "Many developer tools depend on it"), paths: ["/Library/Developer/CommandLineTools"] },
  { id: "android", kind: "dev", level: "judge", name: say("安卓开发包", "Android SDK"), what: say("Android Studio 下载的各个系统版本", "System versions Android Studio downloaded"), how: say("请在 Android Studio 的 SDK Manager 中删除不需要的版本", "Remove unused ones in Android Studio’s SDK Manager"), paths: ["~/Library/Android"] },
  { id: "rustup", kind: "dev", level: "judge", name: say("Rust 的编译器", "Rust toolchains"), what: say("每个已安装的版本各有一份", "One copy of every version you installed"), how: say("先查看已安装的版本，再用 rustup toolchain uninstall 删除旧版本", "List them first, then remove old ones with rustup toolchain uninstall"), paths: ["~/.rustup"], command: "rustup toolchain list" },
  { id: "runtimes", kind: "dev", level: "judge", name: say("Node、Python、Ruby 的各个版本", "Node, Python and Ruby versions"), what: say("由 nvm、pyenv 等工具安装，旧版本会一直保留", "Installed by tools like nvm and pyenv. Old versions stay until you remove them"), how: say("请用当初安装的工具卸载旧版本", "Uninstall old versions with the tool that installed them"), paths: ["~/.nvm", "~/.volta", "~/.fnm", "~/Library/Application Support/fnm", "~/.local/share/fnm", "~/.local/share/mise", "~/.asdf", "~/.pyenv", "~/.rbenv", "~/.local/share/uv"] },
  { id: "ideas", kind: "dev", level: "judge", name: say("JetBrains 的设置和插件", "JetBrains settings and plugins"), what: say("IDEA 等应用每升级一个大版本就会多一份", "Each major version of IDEA and others adds another copy"), how: say("请在“Help › Delete Leftover IDE Directories”中删除旧数据", "Remove old ones with Help › Delete Leftover IDE Directories"), paths: ["~/Library/Application Support/JetBrains"] },
  { id: "extensions", kind: "dev", level: "judge", name: say("VS Code 和 Cursor 的扩展", "VS Code and Cursor extensions"), what: say("你安装的扩展", "The extensions you installed"), how: say("请在扩展页面卸载不需要的扩展", "Uninstall unused ones on their Extensions page"), paths: ["~/.vscode/extensions", "~/.cursor/extensions"] },
  { id: "sessions", kind: "dev", level: "judge", name: say("Claude Code 和 Codex 的会话", "Claude Code and Codex sessions"), what: say("你与 AI 的对话", "Your conversations with AI"), how: say("删除后无法继续以前的对话", "You can’t resume old conversations once they’re deleted"), paths: ["~/.claude/projects", "~/.codex/sessions"] },
  // 模拟器
  { id: "phones", kind: "sim", level: "judge", name: say("iPhone 和 iPad 模拟器", "Simulated iPhones and iPads"), what: say("Xcode 中的所有模拟设备及其中安装的应用", "Every simulated device in Xcode, with the apps inside"), how: say("此命令仅删除当前 Xcode 无法再使用的设备", "This command removes only the ones your Xcode can no longer use"), paths: ["~/Library/Developer/CoreSimulator/Devices"], command: "xcrun simctl delete unavailable" },
  { id: "systems", kind: "sim", level: "judge", name: say("模拟器使用的 iOS 系统", "Simulator systems"), what: say("每个 iOS 或 watchOS 版本占用数 GB", "Several GB for each iOS or watchOS version"), how: say("请在 Xcode 的“设置 › Components”中删除不需要的版本。此命令仅列出版本，不会删除。", "Remove unused versions in Xcode, Settings › Components. The command only lists them."), paths: ["/Library/Developer/CoreSimulator", "/System/Library/AssetsV2/com_apple_MobileAsset_iOSSimulatorRuntime", "/System/Library/AssetsV2/com_apple_MobileAsset_watchOSSimulatorRuntime", "/System/Library/AssetsV2/com_apple_MobileAsset_appleTVOSSimulatorRuntime", "/System/Library/AssetsV2/com_apple_MobileAsset_xrOSSimulatorRuntime"], command: "xcrun simctl runtime list" },
  { id: "droids", kind: "sim", level: "judge", name: say("安卓手机模拟器", "Simulated Android phones"), what: say("Android Studio 中的所有模拟设备", "Every simulated device in Android Studio"), how: say("请在 Android Studio 的 Device Manager 中删除", "Remove them in Android Studio’s Device Manager"), paths: ["~/.android/avd"] },
  // 包管理器
  { id: "homebrew", kind: "pkg", level: "judge", name: say("用 Homebrew 安装的软件", "Software from Homebrew"), what: say("软件本身，可能包含旧版本", "The programs themselves, possibly with old versions"), how: say("此命令仅列出可清理的旧版本，去掉 -n 才会删除", "This only lists old versions it could remove. Drop -n to remove them"), paths: ["/opt/homebrew", "/usr/local/Cellar", "/usr/local/Caskroom", "/usr/local/Homebrew"], command: "brew cleanup -n" },
  { id: "pnpm", kind: "pkg", level: "judge", name: say("pnpm 共享仓库", "pnpm store"), what: say("各项目共用的软件包，与项目中的是同一份文件", "Packages your projects share. The copies in your projects are the same files"), how: say("此命令仅清理没有项目使用的软件包", "This command clears only what no project uses"), paths: ["~/Library/pnpm", "~/.pnpm-store", "~/.local/share/pnpm"], command: "pnpm store prune" },
  { id: "cargohome", kind: "pkg", level: "keep", name: say("Rust 安装的命令和索引", "Rust commands and index"), what: say("包含用 cargo 安装的程序", "Includes programs you installed with cargo"), how: say("可清理的下载文件已在清理页面单独列出", "The downloads you can clear are listed separately"), paths: ["~/.cargo"] },
  { id: "gomods", kind: "pkg", level: "judge", name: say("Go 下载的包", "Go modules"), what: say("编译 Go 项目时下载的源码", "Source code downloaded for Go projects"), how: say("此命令会全部清除，下次编译时重新下载，需要联网", "This command clears all of it. It downloads again on the next build, so you need to be online"), paths: ["~/go/pkg/mod"], command: "go clean -modcache" },
  { id: "maven", kind: "pkg", level: "judge", name: say("Maven 的本地仓库", "Maven local repository"), what: say("Java 项目下载的软件包，也包含你发布到本机的", "Packages for Java projects, including any you published locally"), how: say("下载的可以重新获取，自己发布的无法恢复", "Downloads can be fetched again. Ones you published can’t"), paths: ["~/.m2"] },
  { id: "conda", kind: "pkg", level: "judge", name: say("Conda 及其环境", "Conda and its environments"), what: say("Python 环境，每个都是完整的一套", "Python environments, each a full set"), how: say("此命令仅列出可清理的下载文件，不会删除环境", "This only lists downloads it could clear, not environments"), paths: ["~/miniconda3", "~/anaconda3", "~/miniforge3", "/opt/anaconda3", "/opt/miniconda3", "/opt/homebrew/Caskroom/miniconda", "/opt/homebrew/Caskroom/miniforge", "~/.conda"], command: "conda clean --all --dry-run" },
  { id: "gems", kind: "pkg", level: "judge", name: say("Ruby 的包", "Ruby gems"), what: say("用 gem 和 bundler 安装", "Installed with gem and bundler"), how: say("此命令仅列出可清理的旧版本", "This only lists old versions it could remove"), paths: ["~/.gem", "~/.bundle"], command: "gem cleanup --dry-run" },
  { id: "dart", kind: "pkg", level: "judge", name: say("Flutter 下载的包", "Flutter packages"), what: say("由各 Flutter 项目共用", "Shared by your Flutter projects"), how: say("此命令会全部清除，每个项目需要重新下载", "This command clears all of it. Each project has to download again"), paths: ["~/.pub-cache"], command: "dart pub cache clean" },
  // 容器和虚拟机
  { id: "docker", kind: "vm", level: "judge", name: say("Docker 的镜像和数据", "Docker images and data"), what: say("保存在一个大文件中，可能包含你的数据库", "All in one big file, which may hold your databases"), how: say("先查看占用情况，再用 docker system prune 清理未使用的项目", "See what takes space first, then clear unused items with docker system prune"), paths: ["~/Library/Containers/com.docker.docker", "~/.docker"], command: "docker system df" },
  { id: "orbstack", kind: "vm", level: "judge", name: say("OrbStack 的容器和 Linux", "OrbStack containers and Linux"), what: say("包含容器、镜像和虚拟机", "Holds containers, images and machines"), how: say("请在 OrbStack 中删除不需要的项目", "Remove unused ones in OrbStack"), paths: ["~/.orbstack", "~/Library/Group Containers/HUAQ24HBR6.dev.orbstack"], command: "docker system df" },
  { id: "colima", kind: "vm", level: "judge", name: say("Colima 和 Lima 的虚拟机", "Colima and Lima machines"), what: say("用于运行容器的 Linux 及其数据", "Linux machines for containers, with their data"), how: say("先查看列表，再删除不需要的虚拟机", "List them first, then remove ones you don’t use"), paths: ["~/.colima", "~/.lima"], command: "colima list" },
  { id: "podman", kind: "vm", level: "judge", name: say("Podman 的容器", "Podman containers"), what: say("镜像、容器及其数据", "Images, containers and their data"), how: say("先查看占用情况，再决定", "See what takes space before deciding"), paths: ["~/.local/share/containers"], command: "podman system df" },
  { id: "machines", kind: "vm", level: "judge", name: say("虚拟机", "Virtual machines"), what: say("Parallels、VMware、VirtualBox 或 UTM 中的完整系统", "Whole computers in Parallels, VMware, VirtualBox or UTM"), how: say("请在对应的应用中删除，其中的文件会一并删除", "Delete them in that app. Files inside are deleted too"), paths: ["~/Parallels", "~/Virtual Machines.localized", "~/VirtualBox VMs", "~/Library/Containers/com.utmapp.UTM", "~/.vagrant.d"] },
  // 本地 AI 模型
  { id: "ollama", kind: "model", level: "judge", name: say("Ollama 的模型", "Ollama models"), what: say("你下载到本机的 AI 模型", "AI models you downloaded"), how: say("先查看列表，再用 ollama rm 加模型名称删除", "List them first, then remove one with ollama rm and its name"), paths: ["~/.ollama"], command: "ollama list" },
  { id: "lmstudio", kind: "model", level: "judge", name: say("LM Studio 的模型", "LM Studio models"), what: say("你下载到本机的 AI 模型", "AI models you downloaded"), how: say("请在 LM Studio 的 My Models 中删除", "Remove them in LM Studio, under My Models"), paths: ["~/.lmstudio", "~/.cache/lm-studio"] },
  { id: "hugging", kind: "model", level: "judge", name: say("Hugging Face 下载的模型", "Hugging Face models"), what: say("由 Python 程序在需要时自动下载", "Downloaded by Python programs when they needed them"), how: say("下次使用时会重新下载，耗时可能较长", "Downloads again when needed, which can take a long time"), paths: ["~/.cache/huggingface", "~/.cache/torch", "~/.cache/whisper"], command: "hf cache ls" },
  // 手机备份
  { id: "phonebackup", kind: "backup", level: "judge", name: say("iPhone 和 iPad 的备份", "iPhone and iPad backups"), what: say("通过线缆备份到这台 Mac 的数据，每台设备一份", "Backups made to this Mac by cable, one for each device"), how: say("请在访达中选择该设备，点击“管理备份”后删除。删除后无法恢复。", "Select the device in Finder and click Manage Backups. Once deleted, a backup can’t be recovered."), paths: ["~/Library/Application Support/MobileSync"] },
  { id: "firmware", kind: "backup", level: "judge", name: say("iPhone 的系统安装包", "iPhone system installers"), what: say("用这台 Mac 更新手机时下载", "Downloaded when you updated a phone with this Mac"), how: say("更新后不再需要，可在访达中移到废纸篓", "Not needed after the update. Move them to the Trash in Finder"), paths: ["~/Library/iTunes/iPhone Software Updates", "~/Library/iTunes/iPad Software Updates"] },
  // 应用的数据
  { id: "wechat", kind: "app", level: "judge", name: say("微信的聊天文件", "WeChat files"), what: say("聊天记录、图片和收到的文件", "Chats, photos and files you received"), how: say("请在微信的设置中清理。直接删除文件后无法恢复。", "Clean up in WeChat’s settings. Deleting files directly can’t be undone."), paths: ["~/Library/Containers/com.tencent.xinWeChat"] },
  { id: "steam", kind: "app", level: "judge", name: say("Steam 的游戏", "Steam games"), what: say("已安装的游戏，部分游戏的存档也在其中", "Installed games, and saves for some of them"), how: say("请在 Steam 的库中卸载不需要的游戏", "Uninstall games you don’t play from your Steam library"), paths: ["~/Library/Application Support/Steam"] },
  { id: "loops", kind: "app", level: "judge", name: say("库乐队和 Logic 的音色", "GarageBand and Logic sounds"), what: say("乐器和循环乐段，不制作音乐时不需要", "Instruments and loops. Not needed if you don’t make music"), how: say("需要时可在库乐队中重新下载", "You can download them again in GarageBand"), paths: ["/Library/Application Support/GarageBand", "/Library/Application Support/Logic", "/Library/Audio/Apple Loops"] },
  { id: "mail", kind: "app", level: "keep", name: say("邮件", "Mail"), what: say("“邮件”保存在本机的邮件和附件", "Messages and attachments Mail keeps on this Mac"), how: say("请在“邮件”中删除，不要直接更改此文件夹", "Delete messages in Mail, not in this folder"), paths: ["~/Library/Mail"] },
  { id: "messages", kind: "app", level: "keep", name: say("信息", "Messages"), what: say("短信、iMessage 和收到的照片", "Texts, iMessages and photos you received"), how: say("可在“系统设置 › 通用 › 储存空间”的“信息”中查看大附件", "Review large attachments in System Settings › General › Storage › Messages"), paths: ["~/Library/Messages"] },
];
