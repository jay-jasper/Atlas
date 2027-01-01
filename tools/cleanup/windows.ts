// Windows 上占地方的东西：能清的缓存、只看不清的，和认得出的各处。写法和 `spots.ts` 一样，用时由它按系统挑。
// `/` 开头的是系统盘。要管理员才动得了的只告诉用户去哪清，Atlas 不动。
import { say } from "atlas-sdk";
import { again, type Clearable, kept, type Spot, type Watched } from "./spots";

const pages = () => say("网页第一次打开会慢一点。登录、密码、历史都不动", "Pages load a little slower the first time. Sign-ins, passwords and history stay");
const pictures = () => say("下次打开会重新下载图片。登录和设置都不动", "Images download again next time. Sign-in and settings stay");
const storage = (what: string, en: string) => say(`到“设置 › 系统 › 存储 › 临时文件”里勾“${what}”再清`, `Tick “${en}” in Settings › System › Storage › Temporary files`);

/** 在哪、谁开着就不清都由 Atlas 定，见 `app/work/src/scan/caches.rs` 的 `WINDOWS`。每一项写明重来一次要付出什么。 */
export const onWindows = (): Clearable[] => [
  { id: "temp", kind: "cache", name: say("放了七天以上的临时文件", "Temporary files over a week old"), of: say("各个应用随手放的，常常用完忘了删", "Left behind by apps that forgot to clean up"), what: say("多半没人再用。你从邮件里直接打开改过的附件也可能在这里，先看一眼", "Mostly unused. Attachments you opened and edited straight from an email can be here too, so take a look first"), ask: true },
  { id: "npm", kind: "pkg", name: say("npm 下载的包", "npm downloads"), of: say("用 npm 装东西时下载的原件", "Originals of what npm downloaded"), what: again() },
  { id: "yarn", kind: "pkg", name: say("Yarn 下载的包", "Yarn downloads"), of: say("用 Yarn 装东西时下载的原件", "Originals of what Yarn downloaded"), what: again() },
  { id: "bun", kind: "pkg", name: say("Bun 下载的包", "Bun downloads"), of: say("用 Bun 装东西时下载的原件", "Originals of what Bun downloaded"), what: again() },
  { id: "pip", kind: "pkg", name: say("pip 和 uv 下载的包", "pip and uv downloads"), of: say("装 Python 包时下载的原件", "Originals of downloaded Python packages"), what: again() },
  { id: "cargo", kind: "pkg", name: say("Rust 下载的包", "Rust downloads"), of: say("编译 Rust 项目时下载的源码", "Source code downloaded for Rust projects"), what: again() },
  { id: "go", kind: "dev", name: say("Go 的编译缓存", "Go build cache"), of: say("Go 编译过的结果，留着下次快一点", "Compiled Go results kept to speed up the next build"), what: say("下次编译慢一次", "The next build is slower") },
  { id: "gradle", kind: "pkg", name: say("Gradle 的缓存", "Gradle cache"), of: say("编译安卓和 Java 项目时下载的东西", "Downloads for Android and Java projects"), what: say("下次编译会重新下载，要联网", "Downloads again on the next build, so you need to be online") },
  { id: "nuget", kind: "pkg", name: say("NuGet 下载的包", "NuGet packages"), of: say(".NET 项目共用的包", "Packages your .NET projects share"), what: say("下次编译前要重新下载，要联网；公司内部的源也得连得上", "Downloads again before the next build, so you need to be online and able to reach any private feeds"), ask: true },
  { id: "playwright", kind: "dev", name: say("Playwright 装的浏览器", "Playwright browsers"), of: say("自动测试网页用的几个浏览器", "Browsers used for automated web tests"), what: say("下次跑测试前要重新装", "Reinstall them before your next test run"), ask: true },
  { id: "jetbrains", kind: "dev", name: say("JetBrains 的缓存", "JetBrains cache"), of: say("IDEA、PyCharm 这些给项目建的索引", "Project indexes built by IDEA, PyCharm and others"), what: say("打开项目时重新建索引。“本地历史”不动", "Projects are indexed again when you open them. Local History stays") },
  { id: "vscode", kind: "cache", name: say("VS Code 的缓存", "VS Code cache"), of: kept(), what: pictures() },
  { id: "cursor", kind: "cache", name: say("Cursor 的缓存", "Cursor cache"), of: kept(), what: pictures() },
  { id: "chrome", kind: "cache", name: say("Chrome 的缓存", "Chrome cache"), of: kept(), what: pages() },
  { id: "edge", kind: "cache", name: say("Edge 的缓存", "Edge cache"), of: kept(), what: pages() },
  { id: "firefox", kind: "cache", name: say("Firefox 的缓存", "Firefox cache"), of: kept(), what: pages() },
  { id: "slack", kind: "cache", name: say("Slack 的缓存", "Slack cache"), of: kept(), what: pictures() },
  { id: "discord", kind: "cache", name: say("Discord 的缓存", "Discord cache"), of: kept(), what: pictures() },
  { id: "spotify", kind: "cache", name: say("Spotify 的缓存", "Spotify cache"), of: kept(), what: say("听过的歌重新加载，下载到本机的歌可能要重新下载", "Songs stream again. Songs you downloaded may need downloading again"), ask: true },
  { id: "shaders", kind: "cache", name: say("显卡的着色器缓存", "Graphics shader cache"), of: say("游戏和应用画面用的，显卡驱动编译好存着", "Compiled by your graphics driver for games and apps"), what: say("游戏第一次打开会慢，头几分钟可能卡一下", "Games start slower once and may stutter for the first few minutes") },
  { id: "reports", kind: "logs", name: say("崩溃报告", "Crash reports"), of: say("应用出错退出时系统写的报告", "Reports Windows writes when an app crashes"), what: say("排查以前的崩溃时会用到，平时没用", "Only useful for looking into past crashes") },
];

/** 清理页里只告诉用户占了多少，不给删。 */
export const watchedOnWindows = (): Watched[] => [
  { id: "backup", name: say("iPhone 和 iPad 的备份", "iPhone and iPad backups"), what: say("删了就没有备份了。到 iTunes 或“Apple 设备”里删", "Deleting them leaves you with no backup. Manage them in iTunes or Apple Devices"), paths: ["~/AppData/Roaming/Apple Computer/MobileSync/Backup", "~/Apple/MobileSync/Backup"] },
  { id: "docker", name: say("Docker 的镜像和数据", "Docker images and data"), what: say("里面可能有你的数据库。用 docker system df 看，用 docker system prune 清", "May hold your databases. Check with docker system df and clean with docker system prune"), paths: ["~/AppData/Local/Docker/wsl"] },
  { id: "wechat", name: say("微信的聊天文件", "WeChat files"), what: say("是聊天记录，删了找不回来。到微信设置里清", "These are your chats and can’t be recovered. Clean them up in WeChat’s settings"), paths: ["~/Documents/WeChat Files", "~/Documents/xwechat_files"] },
  { id: "sessions", name: say("Claude Code 和 Codex 的会话", "Claude Code and Codex sessions"), what: say("是你和 AI 的对话，删了接不上", "Your conversations. You can’t resume them once they’re gone"), paths: ["~/.claude/projects", "~/.codex/sessions"] },
  { id: "models", name: say("本地 AI 模型", "Local AI models"), what: say("重新下载要很久。到 Ollama 或 LM Studio 里删", "Slow to download again. Remove them in Ollama or LM Studio"), paths: ["~/.ollama/models", "~/.lmstudio/models"] },
];

export const spotsOnWindows = (): Spot[] => [
  // 系统自己的
  { id: "thumbs", kind: "system", level: "judge", name: say("缩略图", "Thumbnails"), what: say("文件夹里看到的小图，系统存着", "The small previews you see in folders"), how: storage("缩略图", "Thumbnails"), paths: ["~/AppData/Local/Microsoft/Windows/Explorer"] },
  { id: "update", kind: "system", level: "judge", name: say("Windows 更新下载的文件", "Windows Update downloads"), what: say("装过的和等着装的更新", "Updates already installed or waiting"), how: storage("Windows 更新清理", "Windows Update Cleanup"), paths: ["/Windows/SoftwareDistribution"] },
  { id: "before", kind: "system", level: "judge", name: say("以前的 Windows", "Previous Windows"), what: say("升级时留下的上一个系统，用来退回去", "The system you upgraded from, kept so you can go back"), how: say("十天左右系统会自己删。现在就清，到“设置 › 系统 › 存储 › 临时文件”里勾“以前的 Windows 安装”，清了就退不回去", "Windows removes it after about ten days. To do it now, tick “Previous Windows installation(s)” in Settings › System › Storage › Temporary files. You can’t go back after that"), paths: ["/Windows.old"] },
  { id: "components", kind: "system", level: "keep", name: say("Windows 的组件", "Windows components"), what: say("系统的各个部分和更新用的备份。和系统共用文件，看起来比实际大", "Parts of Windows and backups for updates. It shares files with Windows, so it looks bigger than it is"), how: say("不要自己删，系统会出问题", "Don’t delete it yourself. Windows depends on it"), paths: ["/Windows/WinSxS"] },
  { id: "installers", kind: "system", level: "keep", name: say("装过的软件的安装包", "Installers of installed software"), what: say("修复和卸载时要用", "Needed to repair or uninstall"), how: say("删了以后，那些软件可能更新不了、卸不掉", "Without them, that software may fail to update or uninstall"), paths: ["/Windows/Installer", "/ProgramData/Package Cache"] },
  { id: "systemp", kind: "system", level: "keep", name: say("系统的临时文件和日志", "System temporary files and logs"), what: say("系统和后台程序写的", "Written by Windows and background programs"), how: say("系统会自己收拾，不用管", "Windows tidies this up itself"), paths: ["/Windows/Temp", "/Windows/Logs", "/ProgramData/Microsoft/Windows/WER"] },
  { id: "search", kind: "system", level: "keep", name: say("搜索的索引", "Search index"), what: say("靠它才能一搜就有", "It’s what makes search instant"), how: say("删了会重新建，更慢", "It rebuilds if removed, which is slow"), paths: ["/ProgramData/Microsoft/Search"] },
  { id: "hibernate", kind: "system", level: "judge", name: say("休眠文件", "Hibernation file"), what: say("休眠和快速启动时，内存里的东西存在这里", "Holds what’s in memory for hibernation and Fast Startup"), how: say("不用休眠的话，用管理员身份打开终端，运行 powercfg /h off，它就没了；快速启动也会关掉", "If you don’t hibernate, run powercfg /h off in an administrator terminal. This also turns off Fast Startup"), paths: ["/hiberfil.sys"] },
  { id: "swap", kind: "system", level: "keep", name: say("内存不够时借用的空间", "Space borrowed when memory runs out"), what: say("开着的东西越多越大", "Grows with how much you have open"), how: say("退出占内存的应用，或者重新启动", "Quit apps that use a lot of memory, or restart"), paths: ["/pagefile.sys", "/swapfile.sys"] },
  { id: "bin", kind: "system", level: "judge", name: say("废纸篓", "The Recycle Bin"), what: say("删掉还没清空的", "Things you deleted that haven’t been emptied"), how: say("看过没有要留的，再清空", "Check for anything you want back, then empty it"), paths: ["/$Recycle.Bin"] },
  // 开发工具
  { id: "android", kind: "dev", level: "judge", name: say("安卓开发包", "Android SDK"), what: say("Android Studio 下载的各个系统版本", "System versions Android Studio downloaded"), how: say("到 Android Studio 的 SDK Manager 里删不用的", "Remove unused ones in Android Studio’s SDK Manager"), paths: ["~/AppData/Local/Android/Sdk"] },
  { id: "rustup", kind: "dev", level: "judge", name: say("Rust 的编译器", "Rust toolchains"), what: say("装过的每个版本各一份", "One copy of every version you installed"), how: say("先看装了哪几个，再用 rustup toolchain uninstall 删旧的", "List them first, then remove old ones with rustup toolchain uninstall"), paths: ["~/.rustup"], command: "rustup toolchain list" },
  { id: "runtimes", kind: "dev", level: "judge", name: say("Node 和 Python 的各个版本", "Node and Python versions"), what: say("nvm、pyenv 这类工具装的，旧版本会一直留着", "Installed by tools like nvm and pyenv. Old versions stay until you remove them"), how: say("用当初装它的那个工具卸旧版本", "Uninstall old versions with the tool that installed them"), paths: ["~/AppData/Roaming/nvm", "~/AppData/Local/nvm", "~/AppData/Local/Volta", "~/AppData/Roaming/fnm", "~/.pyenv", "~/AppData/Roaming/uv", "~/AppData/Local/mise"] },
  { id: "ideas", kind: "dev", level: "judge", name: say("JetBrains 的数据和装的应用", "JetBrains data and apps"), what: say("“本地历史”、日志，和 Toolbox 装的应用", "Local History, logs and apps installed by Toolbox"), how: say("到它的“Help › Delete Leftover IDE Directories”里删旧的", "Remove old ones with Help › Delete Leftover IDE Directories"), paths: ["~/AppData/Local/JetBrains", "~/AppData/Roaming/JetBrains"] },
  { id: "extensions", kind: "dev", level: "judge", name: say("VS Code 和 Cursor 的扩展", "VS Code and Cursor extensions"), what: say("你装的扩展", "The extensions you installed"), how: say("到它们的扩展页里卸不用的", "Uninstall unused ones on their Extensions page"), paths: ["~/.vscode/extensions", "~/.cursor/extensions"] },
  { id: "sessions", kind: "dev", level: "judge", name: say("Claude Code 和 Codex 的会话", "Claude Code and Codex sessions"), what: say("你和 AI 的对话", "Your conversations with AI"), how: say("删了就接不上以前的对话", "You can’t resume old conversations once they’re gone"), paths: ["~/.claude/projects", "~/.codex/sessions"] },
  { id: "droids", kind: "sim", level: "judge", name: say("仿真的安卓手机", "Simulated Android phones"), what: say("Android Studio 里每台仿真设备", "Every simulated device in Android Studio"), how: say("到 Android Studio 的 Device Manager 里删", "Remove them in Android Studio’s Device Manager"), paths: ["~/.android/avd"] },
  // 包管理器
  { id: "pnpm", kind: "pkg", level: "judge", name: say("pnpm 的公用仓库", "pnpm store"), what: say("各个项目共用的包，项目里的是同一份", "Packages your projects share. The copies in your projects are the same files"), how: say("这条命令只清没有项目在用的", "This command clears only what no project uses"), paths: ["~/AppData/Local/pnpm", "~/.pnpm-store"], command: "pnpm store prune" },
  { id: "scoop", kind: "pkg", level: "judge", name: say("用 Scoop 装的软件", "Software from Scoop"), what: say("软件本身，旧版本和安装包可能还留着", "The programs themselves, maybe with old versions and installers"), how: say("先看安装包占多少，再用 scoop cleanup 加名字清旧版本", "See what the installers take up, then remove old versions with scoop cleanup and a name"), paths: ["~/scoop"], command: "scoop cache show" },
  { id: "cargohome", kind: "pkg", level: "keep", name: say("Rust 装的命令和索引", "Rust commands and index"), what: say("用 cargo 装的程序也在里面", "Includes programs you installed with cargo"), how: say("能清的下载，清理页里另有一项", "The downloads you can clear are listed separately"), paths: ["~/.cargo"] },
  { id: "gomods", kind: "pkg", level: "judge", name: say("Go 下载的包", "Go modules"), what: say("编译 Go 项目时下载的源码", "Source code downloaded for Go projects"), how: say("这条命令会全部清掉，下次编译重新下载，要联网", "This command clears all of it. It downloads again on the next build, so you need to be online"), paths: ["~/go/pkg/mod"], command: "go clean -modcache" },
  { id: "maven", kind: "pkg", level: "judge", name: say("Maven 的本地仓库", "Maven local repository"), what: say("Java 项目下载的包，也有你自己发布到本机的", "Packages for Java projects, including any you published locally"), how: say("下载的能重来，自己发布的不能", "Downloads come back. Ones you published don’t"), paths: ["~/.m2"] },
  { id: "conda", kind: "pkg", level: "judge", name: say("Conda 和它的环境", "Conda and its environments"), what: say("Python 的各个环境，每个都是完整的一套", "Python environments, each a full set"), how: say("这条命令只列出能清的下载，不删环境", "This only lists downloads it could clear, not environments"), paths: ["~/miniconda3", "~/anaconda3", "~/miniforge3", "~/.conda", "/ProgramData/miniconda3", "/ProgramData/anaconda3"], command: "conda clean --all --dry-run" },
  { id: "dart", kind: "pkg", level: "judge", name: say("Flutter 下载的包", "Flutter packages"), what: say("各个 Flutter 项目共用的", "Shared by your Flutter projects"), how: say("这条命令会全部清掉，每个项目要重新取一次", "This command clears all of it. Each project has to fetch again"), paths: ["~/AppData/Local/Pub/Cache"], command: "dart pub cache clean" },
  // 容器和虚拟机
  { id: "docker", kind: "vm", level: "judge", name: say("Docker 的镜像和数据", "Docker images and data"), what: say("都在一个大文件里，可能有你的数据库", "All in one big file, which may hold your databases"), how: say("先看各占多少，再用 docker system prune 清没在用的", "See what takes space first, then clear unused items with docker system prune"), paths: ["~/AppData/Local/Docker", "~/.docker"], command: "docker system df" },
  { id: "wsl", kind: "vm", level: "judge", name: say("WSL 里的 Linux", "Linux in WSL"), what: say("整个 Linux，你在里面的文件也算。从商店装的在“应用的数据”里另有一项", "Whole Linux systems with your files in them. Ones from the Store are listed under app data"), how: say("先看有哪几个。用 wsl --unregister 加名字删，里面的文件会一起没了", "List them first. wsl --unregister and a name removes one, along with its files"), paths: ["~/AppData/Local/wsl"], command: "wsl --list --verbose" },
  { id: "podman", kind: "vm", level: "judge", name: say("Podman 的容器", "Podman containers"), what: say("镜像、容器和它们的数据", "Images, containers and their data"), how: say("先看各占多少，再决定", "See what takes space before deciding"), paths: ["~/.local/share/containers"], command: "podman system df" },
  { id: "machines", kind: "vm", level: "judge", name: say("虚拟机", "Virtual machines"), what: say("VMware、VirtualBox、Hyper-V 里的整台电脑", "Whole computers in VMware, VirtualBox or Hyper-V"), how: say("到那个应用里删，里面的文件会一起没了", "Delete them in that app. Files inside go with them"), paths: ["~/VirtualBox VMs", "~/Documents/Virtual Machines", "~/.vagrant.d", "/ProgramData/Microsoft/Windows/Virtual Hard Disks", "/Users/Public/Documents/Hyper-V"] },
  // 本地 AI 模型
  { id: "ollama", kind: "model", level: "judge", name: say("Ollama 的模型", "Ollama models"), what: say("你下载到本机的 AI 模型", "AI models you downloaded"), how: say("先看有哪几个，再用 ollama rm 加名字删", "List them first, then remove one with ollama rm and its name"), paths: ["~/.ollama"], command: "ollama list" },
  { id: "lmstudio", kind: "model", level: "judge", name: say("LM Studio 的模型", "LM Studio models"), what: say("你下载到本机的 AI 模型", "AI models you downloaded"), how: say("到 LM Studio 的 My Models 里删", "Remove them in LM Studio, under My Models"), paths: ["~/.lmstudio", "~/.cache/lm-studio"] },
  { id: "hugging", kind: "model", level: "judge", name: say("Hugging Face 下载的模型", "Hugging Face models"), what: say("Python 程序用到时自动下载的", "Downloaded by Python programs when they needed them"), how: say("下次用到会重新下载，常常要很久", "Downloads again when needed, which can take long"), paths: ["~/.cache/huggingface", "~/.cache/torch", "~/.cache/whisper"], command: "hf cache ls" },
  // 手机备份
  { id: "phonebackup", kind: "backup", level: "judge", name: say("iPhone 和 iPad 的备份", "iPhone and iPad backups"), what: say("插线备份到这台电脑的，每台设备一份", "Backups made to this computer by cable, one for each device"), how: say("到 iTunes 或“Apple 设备”里删。删了就没有这份备份了", "Remove them in iTunes or Apple Devices. Once deleted, that backup is gone"), paths: ["~/AppData/Roaming/Apple Computer/MobileSync", "~/Apple/MobileSync"] },
  // 应用的数据
  { id: "programs", kind: "app", level: "judge", name: say("只装给你自己用的应用", "Apps installed just for you"), what: say("VS Code 这类不用管理员就能装的", "Apps like VS Code that install without an administrator"), how: say("到“设置 › 应用”里卸载，不要直接删文件夹", "Uninstall them in Settings › Apps rather than deleting the folder"), paths: ["~/AppData/Local/Programs"] },
  { id: "wechat", kind: "app", level: "judge", name: say("微信的聊天文件", "WeChat files"), what: say("聊天记录、图片和收到的文件", "Chats, photos and files you received"), how: say("到微信的设置里清。在这里删了找不回来", "Clean up in WeChat’s settings. Deleting files directly can’t be undone"), paths: ["~/Documents/WeChat Files", "~/Documents/xwechat_files"] },
  { id: "steam", kind: "app", level: "judge", name: say("Steam 的游戏", "Steam games"), what: say("装在系统盘的游戏，有的存档也在里面", "Games on this disk, and saves for some of them"), how: say("到 Steam 的库里卸不玩的", "Uninstall games from your Steam library"), paths: ["/Program Files (x86)/Steam/steamapps"] },
  { id: "outlook", kind: "app", level: "keep", name: say("Outlook 的邮件", "Outlook mail"), what: say("存在本机的信和附件，有的只在这里有", "Messages and attachments kept on this computer. Some exist only here"), how: say("到 Outlook 里删，不要动这个文件夹", "Delete messages in Outlook, not in this folder"), paths: ["~/AppData/Local/Microsoft/Outlook", "~/Documents/Outlook Files"] },
];

/** 兜底要翻的地方：里面每个文件夹各算各的。上面单独列了的会绕开。 */
export const sweepOnWindows = [
  { inside: "~/AppData/Local", except: ["Packages"] }, { inside: "~/AppData/Local/Packages" }, { inside: "~/AppData/LocalLow" }, { inside: "~/AppData/Roaming" },
  // 个人文件夹里只看点开头的，摆在明面上的是用户自己的
  { inside: "~", hidden: true, except: [".cache", ".config", ".local"] },
  { inside: "~/.cache" }, { inside: "~/.config" }, { inside: "~/.local/share" },
  { inside: "/ProgramData", except: ["Microsoft"] }, { inside: "/ProgramData/Microsoft" },
];
