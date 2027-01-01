// “系统数据”里认得出的东西：是什么、谁的、能不能动、要动该去哪动。只有字和位置，量和清都在 Atlas 那边。
import { say } from "atlas-sdk";
import { type Found, type Kind, windows } from "./data";
import { onWindows, spotsOnWindows, watchedOnWindows } from "./windows";

export const again = () => say("下次用到时自动重新下载", "Downloads again the next time it’s needed");
export const kept = () => say("它存下来的图片和网页，为了打开快一点", "Images and pages it keeps so things open faster");
const finder = () => say("在访达里打开，看过再决定", "Open it in Finder and look before deciding");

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
  { id: "derived", kind: "dev", name: say("Xcode 的编译结果", "Xcode build results"), of: say("Xcode 每次编译留下的中间文件", "Files Xcode leaves behind after each build"), what: say("下次编译要从头来，会慢一次", "The next build starts from scratch") },
  { id: "support", kind: "dev", name: say("旧 iPhone 系统的调试文件", "Debug files for old iOS versions"), of: say("Xcode 从你的 iPhone 上拷来的系统文件，调试时用", "System files Xcode copied from your iPhone for debugging"), what: say("再插上那台 iPhone 时重新拷一次，要几分钟", "Copied again when you connect that iPhone, which takes a few minutes") },
  { id: "simulator", kind: "sim", name: say("iPhone 仿真环境的缓存", "iPhone Simulator cache"), of: say("仿真的 iPhone 启动时攒下的", "Built up when a simulated iPhone starts"), what: say("下次启动会慢一点，里面装的应用不动", "Starts a little slower next time. Installed apps stay") },
  { id: "npm", kind: "pkg", name: say("npm 下载的包", "npm downloads"), of: say("用 npm 装东西时下载的原件", "Originals of what npm downloaded"), what: again() },
  { id: "yarn", kind: "pkg", name: say("Yarn 下载的包", "Yarn downloads"), of: say("用 Yarn 装东西时下载的原件", "Originals of what Yarn downloaded"), what: again() },
  { id: "bun", kind: "pkg", name: say("Bun 下载的包", "Bun downloads"), of: say("用 Bun 装东西时下载的原件", "Originals of what Bun downloaded"), what: again() },
  { id: "pip", kind: "pkg", name: say("pip 和 uv 下载的包", "pip and uv downloads"), of: say("装 Python 包时下载的原件", "Originals of downloaded Python packages"), what: again() },
  { id: "brew", kind: "pkg", name: say("Homebrew 下载的安装包", "Homebrew downloads"), of: say("Homebrew 装软件时下载的安装包", "Installers Homebrew downloaded"), what: say("装好的软件不受影响", "Installed software isn’t affected") },
  { id: "cargo", kind: "pkg", name: say("Rust 下载的包", "Rust downloads"), of: say("编译 Rust 项目时下载的源码", "Source code downloaded for Rust projects"), what: again() },
  { id: "go", kind: "dev", name: say("Go 的编译缓存", "Go build cache"), of: say("Go 编译过的结果，留着下次快一点", "Compiled Go results kept to speed up the next build"), what: say("下次编译慢一次", "The next build is slower") },
  { id: "gradle", kind: "pkg", name: say("Gradle 的缓存", "Gradle cache"), of: say("编译安卓和 Java 项目时下载的东西", "Downloads for Android and Java projects"), what: say("下次编译会重新下载，要联网", "Downloads again on the next build, so you need to be online") },
  { id: "pods", kind: "pkg", name: say("CocoaPods 的缓存", "CocoaPods cache"), of: say("iOS 项目用的 CocoaPods 下载的原件", "Originals of what CocoaPods downloaded for iOS projects"), what: again() },
  { id: "playwright", kind: "dev", name: say("Playwright 装的浏览器", "Playwright browsers"), of: say("自动测试网页用的几个浏览器", "Browsers used for automated web tests"), what: say("下次跑测试前要重新装", "Reinstall them before your next test run"), ask: true },
  { id: "jetbrains", kind: "dev", name: say("JetBrains 的缓存", "JetBrains cache"), of: say("IDEA、PyCharm 这些给项目建的索引", "Project indexes built by IDEA, PyCharm and others"), what: say("打开项目时重新建索引", "Projects are indexed again when you open them") },
  { id: "vscode", kind: "cache", name: say("VS Code 的缓存", "VS Code cache"), of: kept(), what: say("下次打开会重新下载图片。登录和设置都不动", "Images download again next time. Sign-in and settings stay") },
  { id: "cursor", kind: "cache", name: say("Cursor 的缓存", "Cursor cache"), of: kept(), what: say("下次打开会重新下载图片。登录和设置都不动", "Images download again next time. Sign-in and settings stay") },
  { id: "chrome", kind: "cache", name: say("Chrome 的缓存", "Chrome cache"), of: kept(), what: say("网页第一次打开会慢一点。登录、密码、历史都不动", "Pages load a little slower the first time. Sign-ins, passwords and history stay") },
  { id: "edge", kind: "cache", name: say("Edge 的缓存", "Edge cache"), of: kept(), what: say("网页第一次打开会慢一点。登录、密码、历史都不动", "Pages load a little slower the first time. Sign-ins, passwords and history stay") },
  { id: "firefox", kind: "cache", name: say("Firefox 的缓存", "Firefox cache"), of: kept(), what: say("网页第一次打开会慢一点。登录、密码、历史都不动", "Pages load a little slower the first time. Sign-ins, passwords and history stay") },
  { id: "arc", kind: "cache", name: say("Arc 的缓存", "Arc cache"), of: kept(), what: say("网页第一次打开会慢一点。登录、密码、历史都不动", "Pages load a little slower the first time. Sign-ins, passwords and history stay") },
  { id: "slack", kind: "cache", name: say("Slack 的缓存", "Slack cache"), of: kept(), what: say("下次打开会重新下载图片。登录和设置都不动", "Images download again next time. Sign-in and settings stay") },
  { id: "discord", kind: "cache", name: say("Discord 的缓存", "Discord cache"), of: kept(), what: say("下次打开会重新下载图片。登录和设置都不动", "Images download again next time. Sign-in and settings stay") },
  { id: "spotify", kind: "cache", name: say("Spotify 的缓存", "Spotify cache"), of: kept(), what: say("听过的歌重新加载，下载到本机的歌可能要重新下载", "Songs stream again. Songs you downloaded may need downloading again"), ask: true },
  { id: "reports", kind: "logs", name: say("崩溃报告", "Crash reports"), of: say("应用出错退出时系统写的报告", "Reports macOS writes when an app crashes"), what: say("排查以前的崩溃时会用到，平时没用", "Only useful for looking into past crashes") },
];
const watchedOnMac = (): Watched[] => [
  { id: "backup", name: say("iPhone 和 iPad 的备份", "iPhone and iPad backups"), what: say("删了就没有备份了。要删到访达里那台设备的页面删", "Deleting them leaves you with no backup. Manage them in Finder, on the device’s page"), paths: ["~/Library/Application Support/MobileSync/Backup"] },
  { id: "docker", name: say("Docker 的镜像和数据", "Docker images and data"), what: say("里面可能有你的数据库。用 docker system df 看，用 docker system prune 清", "May hold your databases. Check with docker system df and clean with docker system prune"), paths: ["~/Library/Containers/com.docker.docker/Data/vms"] },
  { id: "wechat", name: say("微信的聊天文件", "WeChat files"), what: say("是聊天记录，删了找不回来。到微信设置里清", "These are your chats and can’t be recovered. Clean them up in WeChat’s settings"), paths: ["~/Library/Containers/com.tencent.xinWeChat/Data"] },
  { id: "sessions", name: say("Claude Code 和 Codex 的会话", "Claude Code and Codex sessions"), what: say("是你和 AI 的对话，删了接不上", "Your conversations. You can’t resume them once they’re gone"), paths: ["~/.claude/projects", "~/.codex/sessions"] },
  { id: "models", name: say("本地 AI 模型", "Local AI models"), what: say("重新下载要很久。到 Ollama 或 LM Studio 里删", "Slow to download again. Remove them in Ollama or LM Studio"), paths: ["~/.ollama/models", "~/.lmstudio/models"] },
];

export type Spot = Pick<Found, "id" | "kind" | "level" | "name" | "what" | "how" | "paths" | "command" | "clean">;
export const spots = (): Spot[] => [
  ...clearable().map((one): Spot => ({ id: one.id, kind: one.kind, level: one.ask ? "judge" : "free", name: one.name, what: one.of, how: one.what, paths: [`cache:${one.id}`], clean: one.id })),
  ...(windows() ? spotsOnWindows() : spotsOnMac()),
];
const spotsOnMac = (): Spot[] => [
  // 缓存和日志
  { id: "caches", kind: "cache", level: "judge", name: say("其他应用的缓存", "Other apps’ caches"), what: say("各个应用自己存的，多半能重建，也有应用把要紧的放在这里", "Kept by each app. Most of it rebuilds, but some apps put things here that don’t"), how: say("先退出那个应用，再到它的设置里清", "Quit the app first, or clear it in the app’s own settings"), paths: ["~/Library/Caches"] },
  { id: "syscaches", kind: "cache", level: "keep", name: say("系统的缓存", "System caches"), what: say("macOS 和后台程序共用的", "Shared by macOS and background programs"), how: say("系统会自己收拾，不用管", "macOS tidies this up itself"), paths: ["/Library/Caches"] },
  { id: "logs", kind: "logs", level: "free", name: say("应用的日志", "App logs"), what: say("应用记下的运行经过，查问题时才用", "What apps wrote down as they ran. Only used to look into problems"), how: say("在访达里打开，旧的移到废纸篓就行", "Open it in Finder and move old ones to the Trash"), paths: ["~/Library/Logs"] },
  { id: "syslogs", kind: "logs", level: "keep", name: say("系统的日志", "System logs"), what: say("macOS 和后台程序写的运行记录", "Records written by macOS and background programs"), how: say("系统到时候会删旧的", "macOS removes old ones on its own"), paths: ["/Library/Logs", "/private/var/log", "/private/var/db/diagnostics", "/private/var/db/uuidtext"] },
  // 系统自己的
  { id: "assets", kind: "system", level: "keep", name: say("系统下载的素材", "Assets macOS downloaded"), what: say("听写、朗读的声音、字体、Apple 智能的模型", "Dictation, voices, fonts and Apple Intelligence models"), how: say("要少占一点，到系统设置里关掉不用的语言、声音和 Apple 智能", "To shrink it, turn off languages, voices or Apple Intelligence in System Settings"), paths: ["/System/Library/AssetsV2"] },
  { id: "aerials", kind: "system", level: "judge", name: say("航拍墙纸和屏保", "Aerial wallpapers and screen savers"), what: say("系统下载的高清风景视频", "High-resolution landscape videos macOS downloaded"), how: say("到“系统设置 › 墙纸”里换掉，不用的那几段能移除", "Switch in System Settings › Wallpaper, where downloaded ones can be removed"), paths: ["/Library/Application Support/com.apple.idleassetsd"] },
  { id: "temp", kind: "system", level: "keep", name: say("临时文件", "Temporary files"), what: say("正开着的应用随手放的", "Put there by apps that are running"), how: say("重新启动电脑，系统会清掉一部分", "Restart your Mac and macOS clears some of it"), paths: ["/private/var/folders", "/private/tmp"] },
  { id: "search", kind: "system", level: "keep", name: say("聚焦搜索的索引", "Spotlight index"), what: say("靠它才能一搜就有", "It’s what makes search instant"), how: say("删了会重新建，更占地方也更慢", "It rebuilds if removed, which is slow and saves nothing"), paths: ["/System/Volumes/Data/.Spotlight-V100"] },
  { id: "versions", kind: "system", level: "keep", name: say("文稿的历史版本", "Document versions"), what: say("“复原到”里能找回的旧版本", "Older versions you can bring back with Revert To"), how: say("删了就找不回旧版本", "Old versions can’t be recovered once removed"), paths: ["/System/Volumes/Data/.DocumentRevisions-V100"] },
  // 开发工具
  { id: "archives", kind: "dev", level: "judge", name: say("Xcode 打过的包", "Xcode archives"), what: say("你每次发布应用留下的一份，查旧版本的崩溃要用", "One for each release you built, needed to read crashes from that version"), how: say("到 Xcode 的“窗口 › Organizer”里删旧的", "Delete old ones in Xcode, Window › Organizer"), paths: ["~/Library/Developer/Xcode/Archives"] },
  { id: "xcode", kind: "dev", level: "judge", name: say("Xcode 的其他数据", "Other Xcode data"), what: say("预览、文档和设置", "Previews, documentation and settings"), how: finder(), paths: ["~/Library/Developer"] },
  { id: "tools", kind: "dev", level: "keep", name: say("苹果的命令行工具", "Apple command line tools"), what: say("git 和编译器都在里面", "git and the compilers live here"), how: say("很多开发工具离不开它", "Many developer tools depend on it"), paths: ["/Library/Developer/CommandLineTools"] },
  { id: "android", kind: "dev", level: "judge", name: say("安卓开发包", "Android SDK"), what: say("Android Studio 下载的各个系统版本", "System versions Android Studio downloaded"), how: say("到 Android Studio 的 SDK Manager 里删不用的", "Remove unused ones in Android Studio’s SDK Manager"), paths: ["~/Library/Android"] },
  { id: "rustup", kind: "dev", level: "judge", name: say("Rust 的编译器", "Rust toolchains"), what: say("装过的每个版本各一份", "One copy of every version you installed"), how: say("先看装了哪几个，再用 rustup toolchain uninstall 删旧的", "List them first, then remove old ones with rustup toolchain uninstall"), paths: ["~/.rustup"], command: "rustup toolchain list" },
  { id: "runtimes", kind: "dev", level: "judge", name: say("Node、Python、Ruby 的各个版本", "Node, Python and Ruby versions"), what: say("nvm、pyenv 这类工具装的，旧版本会一直留着", "Installed by tools like nvm and pyenv. Old versions stay until you remove them"), how: say("用当初装它的那个工具卸旧版本", "Uninstall old versions with the tool that installed them"), paths: ["~/.nvm", "~/.volta", "~/.fnm", "~/Library/Application Support/fnm", "~/.local/share/fnm", "~/.local/share/mise", "~/.asdf", "~/.pyenv", "~/.rbenv", "~/.local/share/uv"] },
  { id: "ideas", kind: "dev", level: "judge", name: say("JetBrains 的设置和插件", "JetBrains settings and plugins"), what: say("IDEA 这些每升一个大版本就多一份", "Each major version of IDEA and others adds another copy"), how: say("到它的“Help › Delete Leftover IDE Directories”里删旧的", "Remove old ones with Help › Delete Leftover IDE Directories"), paths: ["~/Library/Application Support/JetBrains"] },
  { id: "extensions", kind: "dev", level: "judge", name: say("VS Code 和 Cursor 的扩展", "VS Code and Cursor extensions"), what: say("你装的扩展", "The extensions you installed"), how: say("到它们的扩展页里卸不用的", "Uninstall unused ones on their Extensions page"), paths: ["~/.vscode/extensions", "~/.cursor/extensions"] },
  { id: "sessions", kind: "dev", level: "judge", name: say("Claude Code 和 Codex 的会话", "Claude Code and Codex sessions"), what: say("你和 AI 的对话", "Your conversations with AI"), how: say("删了就接不上以前的对话", "You can’t resume old conversations once they’re gone"), paths: ["~/.claude/projects", "~/.codex/sessions"] },
  // 模拟器
  { id: "phones", kind: "sim", level: "judge", name: say("仿真的 iPhone 和 iPad", "Simulated iPhones and iPads"), what: say("Xcode 里每台仿真设备，连同里面装的应用", "Every simulated device in Xcode, with the apps inside"), how: say("这条命令只删现在的 Xcode 已经用不了的", "This command removes only the ones your Xcode can no longer use"), paths: ["~/Library/Developer/CoreSimulator/Devices"], command: "xcrun simctl delete unavailable" },
  { id: "systems", kind: "sim", level: "judge", name: say("仿真用的 iOS 系统", "Simulator systems"), what: say("每个 iOS、watchOS 版本好几个 GB", "Several GB for each iOS or watchOS version"), how: say("到 Xcode 的“设置 › Components”里删不用的版本。命令只列出来，不删", "Remove unused versions in Xcode, Settings › Components. The command only lists them"), paths: ["/Library/Developer/CoreSimulator", "/System/Library/AssetsV2/com_apple_MobileAsset_iOSSimulatorRuntime", "/System/Library/AssetsV2/com_apple_MobileAsset_watchOSSimulatorRuntime", "/System/Library/AssetsV2/com_apple_MobileAsset_appleTVOSSimulatorRuntime", "/System/Library/AssetsV2/com_apple_MobileAsset_xrOSSimulatorRuntime"], command: "xcrun simctl runtime list" },
  { id: "droids", kind: "sim", level: "judge", name: say("仿真的安卓手机", "Simulated Android phones"), what: say("Android Studio 里每台仿真设备", "Every simulated device in Android Studio"), how: say("到 Android Studio 的 Device Manager 里删", "Remove them in Android Studio’s Device Manager"), paths: ["~/.android/avd"] },
  // 包管理器
  { id: "homebrew", kind: "pkg", level: "judge", name: say("用 Homebrew 装的软件", "Software from Homebrew"), what: say("命令行程序本身，旧版本可能还留着", "The programs themselves, maybe with old versions"), how: say("这条命令只列出能清的旧版本，去掉 -n 才真的清", "This only lists old versions it could remove. Drop -n to remove them"), paths: ["/opt/homebrew", "/usr/local/Cellar", "/usr/local/Caskroom", "/usr/local/Homebrew"], command: "brew cleanup -n" },
  { id: "pnpm", kind: "pkg", level: "judge", name: say("pnpm 的公用仓库", "pnpm store"), what: say("各个项目共用的包，项目里的是同一份", "Packages your projects share. The copies in your projects are the same files"), how: say("这条命令只清没有项目在用的", "This command clears only what no project uses"), paths: ["~/Library/pnpm", "~/.pnpm-store", "~/.local/share/pnpm"], command: "pnpm store prune" },
  { id: "cargohome", kind: "pkg", level: "keep", name: say("Rust 装的命令和索引", "Rust commands and index"), what: say("用 cargo 装的程序也在里面", "Includes programs you installed with cargo"), how: say("能清的下载，清理页里另有一项", "The downloads you can clear are listed separately"), paths: ["~/.cargo"] },
  { id: "gomods", kind: "pkg", level: "judge", name: say("Go 下载的包", "Go modules"), what: say("编译 Go 项目时下载的源码", "Source code downloaded for Go projects"), how: say("这条命令会全部清掉，下次编译重新下载，要联网", "This command clears all of it. It downloads again on the next build, so you need to be online"), paths: ["~/go/pkg/mod"], command: "go clean -modcache" },
  { id: "maven", kind: "pkg", level: "judge", name: say("Maven 的本地仓库", "Maven local repository"), what: say("Java 项目下载的包，也有你自己发布到本机的", "Packages for Java projects, including any you published locally"), how: say("下载的能重来，自己发布的不能", "Downloads come back. Ones you published don’t"), paths: ["~/.m2"] },
  { id: "conda", kind: "pkg", level: "judge", name: say("Conda 和它的环境", "Conda and its environments"), what: say("Python 的各个环境，每个都是完整的一套", "Python environments, each a full set"), how: say("这条命令只列出能清的下载，不删环境", "This only lists downloads it could clear, not environments"), paths: ["~/miniconda3", "~/anaconda3", "~/miniforge3", "/opt/anaconda3", "/opt/miniconda3", "/opt/homebrew/Caskroom/miniconda", "/opt/homebrew/Caskroom/miniforge", "~/.conda"], command: "conda clean --all --dry-run" },
  { id: "gems", kind: "pkg", level: "judge", name: say("Ruby 的包", "Ruby gems"), what: say("用 gem 和 bundler 装的", "Installed with gem and bundler"), how: say("这条命令只列出能清的旧版本", "This only lists old versions it could remove"), paths: ["~/.gem", "~/.bundle"], command: "gem cleanup --dry-run" },
  { id: "dart", kind: "pkg", level: "judge", name: say("Flutter 下载的包", "Flutter packages"), what: say("各个 Flutter 项目共用的", "Shared by your Flutter projects"), how: say("这条命令会全部清掉，每个项目要重新取一次", "This command clears all of it. Each project has to fetch again"), paths: ["~/.pub-cache"], command: "dart pub cache clean" },
  // 容器和虚拟机
  { id: "docker", kind: "vm", level: "judge", name: say("Docker 的镜像和数据", "Docker images and data"), what: say("都在一个大文件里，可能有你的数据库", "All in one big file, which may hold your databases"), how: say("先看各占多少，再用 docker system prune 清没在用的", "See what takes space first, then clear unused items with docker system prune"), paths: ["~/Library/Containers/com.docker.docker", "~/.docker"], command: "docker system df" },
  { id: "orbstack", kind: "vm", level: "judge", name: say("OrbStack 的容器和 Linux", "OrbStack containers and Linux"), what: say("容器、镜像和虚拟机都在里面", "Holds containers, images and machines"), how: say("到 OrbStack 里删不用的", "Remove unused ones in OrbStack"), paths: ["~/.orbstack", "~/Library/Group Containers/HUAQ24HBR6.dev.orbstack"], command: "docker system df" },
  { id: "colima", kind: "vm", level: "judge", name: say("Colima 和 Lima 的虚拟机", "Colima and Lima machines"), what: say("跑容器用的 Linux，数据也在里面", "Linux machines for containers, with their data"), how: say("先看有哪几台，不用的再删", "List them first, then remove ones you don’t use"), paths: ["~/.colima", "~/.lima"], command: "colima list" },
  { id: "podman", kind: "vm", level: "judge", name: say("Podman 的容器", "Podman containers"), what: say("镜像、容器和它们的数据", "Images, containers and their data"), how: say("先看各占多少，再决定", "See what takes space before deciding"), paths: ["~/.local/share/containers"], command: "podman system df" },
  { id: "machines", kind: "vm", level: "judge", name: say("虚拟机", "Virtual machines"), what: say("Parallels、VMware、VirtualBox、UTM 里的整台电脑", "Whole computers in Parallels, VMware, VirtualBox or UTM"), how: say("到那个应用里删，里面的文件会一起没了", "Delete them in that app. Files inside go with them"), paths: ["~/Parallels", "~/Virtual Machines.localized", "~/VirtualBox VMs", "~/Library/Containers/com.utmapp.UTM", "~/.vagrant.d"] },
  // 本地 AI 模型
  { id: "ollama", kind: "model", level: "judge", name: say("Ollama 的模型", "Ollama models"), what: say("你下载到本机的 AI 模型", "AI models you downloaded"), how: say("先看有哪几个，再用 ollama rm 加名字删", "List them first, then remove one with ollama rm and its name"), paths: ["~/.ollama"], command: "ollama list" },
  { id: "lmstudio", kind: "model", level: "judge", name: say("LM Studio 的模型", "LM Studio models"), what: say("你下载到本机的 AI 模型", "AI models you downloaded"), how: say("到 LM Studio 的 My Models 里删", "Remove them in LM Studio, under My Models"), paths: ["~/.lmstudio", "~/.cache/lm-studio"] },
  { id: "hugging", kind: "model", level: "judge", name: say("Hugging Face 下载的模型", "Hugging Face models"), what: say("Python 程序用到时自动下载的", "Downloaded by Python programs when they needed them"), how: say("下次用到会重新下载，常常要很久", "Downloads again when needed, which can take long"), paths: ["~/.cache/huggingface", "~/.cache/torch", "~/.cache/whisper"], command: "hf cache ls" },
  // 手机备份
  { id: "phonebackup", kind: "backup", level: "judge", name: say("iPhone 和 iPad 的备份", "iPhone and iPad backups"), what: say("插线备份到这台电脑的，每台设备一份", "Backups made to this Mac by cable, one for each device"), how: say("在访达里选中那台设备，点“管理备份”再删。删了就没有这份备份了", "Select the device in Finder and click Manage Backups. Once deleted, that backup is gone"), paths: ["~/Library/Application Support/MobileSync"] },
  { id: "firmware", kind: "backup", level: "judge", name: say("iPhone 的系统安装包", "iPhone system installers"), what: say("用这台电脑更新手机时下载的", "Downloaded when you updated a phone with this Mac"), how: say("更新完就没用了，在访达里移到废纸篓", "Not needed after the update. Move them to the Trash in Finder"), paths: ["~/Library/iTunes/iPhone Software Updates", "~/Library/iTunes/iPad Software Updates"] },
  // 应用的数据
  { id: "wechat", kind: "app", level: "judge", name: say("微信的聊天文件", "WeChat files"), what: say("聊天记录、图片和收到的文件", "Chats, photos and files you received"), how: say("到微信的设置里清。在这里删了找不回来", "Clean up in WeChat’s settings. Deleting files directly can’t be undone"), paths: ["~/Library/Containers/com.tencent.xinWeChat"] },
  { id: "steam", kind: "app", level: "judge", name: say("Steam 的游戏", "Steam games"), what: say("装的游戏，有的存档也在里面", "Installed games, and saves for some of them"), how: say("到 Steam 的库里卸不玩的", "Uninstall games from your Steam library"), paths: ["~/Library/Application Support/Steam"] },
  { id: "loops", kind: "app", level: "judge", name: say("库乐队和 Logic 的音色", "GarageBand and Logic sounds"), what: say("乐器和循环乐段，不做音乐用不着", "Instruments and loops. Not needed if you don’t make music"), how: say("要用时能在库乐队里重新下载", "You can download them again in GarageBand"), paths: ["/Library/Application Support/GarageBand", "/Library/Application Support/Logic", "/Library/Audio/Apple Loops"] },
  { id: "mail", kind: "app", level: "keep", name: say("邮件", "Mail"), what: say("“邮件”存在本机的信和附件", "Messages and attachments Mail keeps on this Mac"), how: say("到“邮件”里删，不要动这个文件夹", "Delete messages in Mail, not in this folder"), paths: ["~/Library/Mail"] },
  { id: "messages", kind: "app", level: "keep", name: say("信息", "Messages"), what: say("短信、iMessage 和收到的照片", "Texts, iMessages and photos you received"), how: say("到“系统设置 › 通用 › 储存空间”的“信息”里看大附件", "Review large attachments in System Settings › General › Storage › Messages"), paths: ["~/Library/Messages"] },
];
