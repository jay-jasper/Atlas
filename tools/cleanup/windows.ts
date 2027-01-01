// Windows 上占地方的东西：能清的缓存、只看不清的，和认得出的各处。写法和 `spots.ts` 一样，用时由它按系统挑。
// `/` 开头的是系统盘。要管理员才动得了的只告诉用户去哪清，Atlas 不动。
import { say } from "atlas-sdk";
import { again, type Clearable, kept, type Spot, type Watched } from "./spots";

const pages = () => say("网页首次打开会稍慢，登录状态、密码和历史记录不受影响", "Pages load a little slower the first time. Sign-ins, passwords and history aren’t affected");
const pictures = () => say("下次打开时会重新下载图片，登录状态和设置不受影响", "Images download again next time. Sign-in and settings aren’t affected");
const storage = (what: string, en: string) => say(`请在“设置 › 系统 › 存储 › 临时文件”中勾选“${what}”后清理`, `Select “${en}” in Settings › System › Storage › Temporary files`);

/** 在哪、谁开着就不清都由 Atlas 定，见 `app/work/src/scan/caches.rs` 的 `WINDOWS`。每一项写明重来一次要付出什么。 */
export const onWindows = (): Clearable[] => [
  { id: "temp", kind: "cache", name: say("超过 7 天的临时文件", "Temporary files over 7 days old"), of: say("各应用使用后未清理的文件", "Left behind by apps that didn’t clean up"), what: say("大多不再使用。从邮件中直接打开并修改过的附件也可能在这里，请先查看。", "Mostly unused. Attachments you opened and edited straight from an email can be here too, so check first."), ask: true },
  { id: "npm", kind: "pkg", name: say("npm 下载的包", "npm downloads"), of: say("npm 安装软件包时下载的文件", "Files npm downloaded to install packages"), what: again() },
  { id: "yarn", kind: "pkg", name: say("Yarn 下载的包", "Yarn downloads"), of: say("Yarn 安装软件包时下载的文件", "Files Yarn downloaded to install packages"), what: again() },
  { id: "bun", kind: "pkg", name: say("Bun 下载的包", "Bun downloads"), of: say("Bun 安装软件包时下载的文件", "Files Bun downloaded to install packages"), what: again() },
  { id: "pip", kind: "pkg", name: say("pip 和 uv 下载的包", "pip and uv downloads"), of: say("安装 Python 软件包时下载的文件", "Files downloaded to install Python packages"), what: again() },
  { id: "cargo", kind: "pkg", name: say("Rust 下载的包", "Rust downloads"), of: say("编译 Rust 项目时下载的源码", "Source code downloaded for Rust projects"), what: again() },
  { id: "go", kind: "dev", name: say("Go 的编译缓存", "Go build cache"), of: say("Go 保留的编译结果，用于加快下次编译", "Compiled Go results kept to speed up the next build"), what: say("下次编译会较慢", "The next build is slower") },
  { id: "gradle", kind: "pkg", name: say("Gradle 的缓存", "Gradle cache"), of: say("编译安卓和 Java 项目时下载的文件", "Files downloaded for Android and Java projects"), what: say("下次编译时重新下载，需要联网", "Downloads again on the next build, so you need to be online") },
  { id: "nuget", kind: "pkg", name: say("NuGet 下载的包", "NuGet packages"), of: say(".NET 项目共用的包", "Packages your .NET projects share"), what: say("下次编译前需要重新下载，请确保可以联网并访问内部软件源", "Downloads again before the next build, so you need to be online and able to reach any private feeds"), ask: true },
  { id: "playwright", kind: "dev", name: say("Playwright 安装的浏览器", "Playwright browsers"), of: say("用于自动测试网页的浏览器", "Browsers used for automated web tests"), what: say("下次运行测试前需要重新安装", "Reinstall them before your next test run"), ask: true },
  { id: "jetbrains", kind: "dev", name: say("JetBrains 的缓存", "JetBrains cache"), of: say("IDEA、PyCharm 等为项目建立的索引", "Project indexes built by IDEA, PyCharm and others"), what: say("打开项目时会重新建立索引，“本地历史”不受影响", "Projects are indexed again when you open them. Local History isn’t affected") },
  { id: "vscode", kind: "cache", name: say("VS Code 的缓存", "VS Code cache"), of: kept(), what: pictures() },
  { id: "cursor", kind: "cache", name: say("Cursor 的缓存", "Cursor cache"), of: kept(), what: pictures() },
  { id: "chrome", kind: "cache", name: say("Chrome 的缓存", "Chrome cache"), of: kept(), what: pages() },
  { id: "edge", kind: "cache", name: say("Edge 的缓存", "Edge cache"), of: kept(), what: pages() },
  { id: "firefox", kind: "cache", name: say("Firefox 的缓存", "Firefox cache"), of: kept(), what: pages() },
  { id: "slack", kind: "cache", name: say("Slack 的缓存", "Slack cache"), of: kept(), what: pictures() },
  { id: "discord", kind: "cache", name: say("Discord 的缓存", "Discord cache"), of: kept(), what: pictures() },
  { id: "spotify", kind: "cache", name: say("Spotify 的缓存", "Spotify cache"), of: kept(), what: say("听过的歌曲会重新加载，已下载的歌曲可能需要重新下载", "Songs stream again. Songs you downloaded may need downloading again"), ask: true },
  { id: "shaders", kind: "cache", name: say("显卡的着色器缓存", "Graphics shader cache"), of: say("显卡驱动为游戏和应用编译的缓存", "Compiled by your graphics driver for games and apps"), what: say("游戏首次打开会较慢，最初几分钟可能卡顿", "Games start slower once and may stutter for the first few minutes") },
  { id: "reports", kind: "logs", name: say("崩溃报告", "Crash reports"), of: say("应用意外退出时系统生成的报告", "Reports Windows writes when an app crashes"), what: say("仅在排查以前的崩溃时有用", "Only useful for looking into past crashes") },
];

/** 清理页里只告诉用户占了多少，不给删。 */
export const watchedOnWindows = (): Watched[] => [
  { id: "backup", name: say("iPhone 和 iPad 的备份", "iPhone and iPad backups"), what: say("删除后将没有备份。请在 iTunes 或“Apple 设备”中管理。", "Deleting them leaves you with no backup. Manage them in iTunes or Apple Devices."), paths: ["~/AppData/Roaming/Apple Computer/MobileSync/Backup", "~/Apple/MobileSync/Backup"] },
  { id: "docker", name: say("Docker 的镜像和数据", "Docker images and data"), what: say("可能包含你的数据库。用 docker system df 查看，用 docker system prune 清理。", "May hold your databases. Check with docker system df and clean with docker system prune."), paths: ["~/AppData/Local/Docker/wsl"] },
  { id: "wechat", name: say("微信的聊天文件", "WeChat files"), what: say("这些是聊天记录，删除后无法恢复。请在微信的设置中清理。", "These are your chats and can’t be recovered once deleted. Clean them up in WeChat’s settings."), paths: ["~/Documents/WeChat Files", "~/Documents/xwechat_files"] },
  { id: "sessions", name: say("Claude Code 和 Codex 的会话", "Claude Code and Codex sessions"), what: say("这些是你与 AI 的对话，删除后无法继续", "Your conversations with AI. You can’t resume them once they’re deleted"), paths: ["~/.claude/projects", "~/.codex/sessions"] },
  { id: "models", name: say("本地 AI 模型", "Local AI models"), what: say("重新下载耗时较长。请在 Ollama 或 LM Studio 中删除。", "Slow to download again. Remove them in Ollama or LM Studio."), paths: ["~/.ollama/models", "~/.lmstudio/models"] },
];

export const spotsOnWindows = (): Spot[] => [
  // 系统自己的
  { id: "thumbs", kind: "system", level: "judge", name: say("缩略图", "Thumbnails"), what: say("系统保存的文件夹预览图", "The small previews you see in folders"), how: storage("缩略图", "Thumbnails"), paths: ["~/AppData/Local/Microsoft/Windows/Explorer"] },
  { id: "update", kind: "system", level: "judge", name: say("Windows 更新下载的文件", "Windows Update downloads"), what: say("已安装和等待安装的更新", "Updates already installed or waiting"), how: storage("Windows 更新清理", "Windows Update Cleanup"), paths: ["/Windows/SoftwareDistribution"] },
  { id: "before", kind: "system", level: "judge", name: say("以前的 Windows", "Previous Windows"), what: say("升级时保留的旧系统，用于回退", "The system you upgraded from, kept so you can go back"), how: say("系统会在约 10 天后自动删除。如需立即清理，请在“设置 › 系统 › 存储 › 临时文件”中勾选“以前的 Windows 安装”，清理后无法回退。", "Windows removes it after about 10 days. To do it now, select “Previous Windows installation(s)” in Settings › System › Storage › Temporary files. You can’t go back after that."), paths: ["/Windows.old"] },
  { id: "components", kind: "system", level: "keep", name: say("Windows 的组件", "Windows components"), what: say("系统组件和更新备份。与系统共用文件，显示的大小会大于实际占用。", "Parts of Windows and backups for updates. It shares files with Windows, so it looks bigger than it is."), how: say("请勿自行删除，否则系统可能出现问题", "Don’t delete it yourself. Windows depends on it"), paths: ["/Windows/WinSxS"] },
  { id: "installers", kind: "system", level: "keep", name: say("已安装软件的安装包", "Installers of installed software"), what: say("修复和卸载时需要使用", "Needed to repair or uninstall"), how: say("删除后，相关软件可能无法更新或卸载", "Without them, that software may fail to update or uninstall"), paths: ["/Windows/Installer", "/ProgramData/Package Cache"] },
  { id: "systemp", kind: "system", level: "keep", name: say("系统的临时文件和日志", "System temporary files and logs"), what: say("由系统和后台程序写入", "Written by Windows and background programs"), how: say("系统会自动清理，无需处理", "Windows clears this automatically"), paths: ["/Windows/Temp", "/Windows/Logs", "/ProgramData/Microsoft/Windows/WER"] },
  { id: "search", kind: "system", level: "keep", name: say("搜索的索引", "Search index"), what: say("用于快速显示搜索结果", "It’s what makes search instant"), how: say("删除后会重新建立，期间搜索变慢", "It rebuilds if removed, which is slow"), paths: ["/ProgramData/Microsoft/Search"] },
  { id: "hibernate", kind: "system", level: "judge", name: say("休眠文件", "Hibernation file"), what: say("休眠和快速启动时，用于保存内存中的内容", "Holds what’s in memory for hibernation and Fast Startup"), how: say("如果不使用休眠，请以管理员身份打开终端并运行 powercfg /h off 来移除此文件。这也会关闭快速启动。", "If you don’t hibernate, run powercfg /h off in an administrator terminal to remove it. This also turns off Fast Startup."), paths: ["/hiberfil.sys"] },
  { id: "swap", kind: "system", level: "keep", name: say("内存不足时使用的磁盘空间", "Disk space used when memory runs out"), what: say("打开的应用越多，占用越大", "Grows with how much you have open"), how: say("退出占用内存较多的应用，或重新启动", "Quit apps that use a lot of memory, or restart"), paths: ["/pagefile.sys", "/swapfile.sys"] },
  { id: "bin", kind: "system", level: "judge", name: say("废纸篓", "The Recycle Bin"), what: say("已删除但尚未清空的文件", "Deleted files that haven’t been emptied"), how: say("确认没有需要保留的文件后再清空", "Check for anything you want back, then empty it"), paths: ["/$Recycle.Bin"] },
  // 开发工具
  { id: "android", kind: "dev", level: "judge", name: say("安卓开发包", "Android SDK"), what: say("Android Studio 下载的各个系统版本", "System versions Android Studio downloaded"), how: say("请在 Android Studio 的 SDK Manager 中删除不需要的版本", "Remove unused ones in Android Studio’s SDK Manager"), paths: ["~/AppData/Local/Android/Sdk"] },
  { id: "rustup", kind: "dev", level: "judge", name: say("Rust 的编译器", "Rust toolchains"), what: say("每个已安装的版本各有一份", "One copy of every version you installed"), how: say("先查看已安装的版本，再用 rustup toolchain uninstall 删除旧版本", "List them first, then remove old ones with rustup toolchain uninstall"), paths: ["~/.rustup"], command: "rustup toolchain list" },
  { id: "runtimes", kind: "dev", level: "judge", name: say("Node 和 Python 的各个版本", "Node and Python versions"), what: say("由 nvm、pyenv 等工具安装，旧版本会一直保留", "Installed by tools like nvm and pyenv. Old versions stay until you remove them"), how: say("请用当初安装的工具卸载旧版本", "Uninstall old versions with the tool that installed them"), paths: ["~/AppData/Roaming/nvm", "~/AppData/Local/nvm", "~/AppData/Local/Volta", "~/AppData/Roaming/fnm", "~/.pyenv", "~/AppData/Roaming/uv", "~/AppData/Local/mise"] },
  { id: "ideas", kind: "dev", level: "judge", name: say("JetBrains 的数据和应用", "JetBrains data and apps"), what: say("“本地历史”、日志和 Toolbox 安装的应用", "Local History, logs and apps installed by Toolbox"), how: say("请在“Help › Delete Leftover IDE Directories”中删除旧数据", "Remove old ones with Help › Delete Leftover IDE Directories"), paths: ["~/AppData/Local/JetBrains", "~/AppData/Roaming/JetBrains"] },
  { id: "extensions", kind: "dev", level: "judge", name: say("VS Code 和 Cursor 的扩展", "VS Code and Cursor extensions"), what: say("你安装的扩展", "The extensions you installed"), how: say("请在扩展页面卸载不需要的扩展", "Uninstall unused ones on their Extensions page"), paths: ["~/.vscode/extensions", "~/.cursor/extensions"] },
  { id: "sessions", kind: "dev", level: "judge", name: say("Claude Code 和 Codex 的会话", "Claude Code and Codex sessions"), what: say("你与 AI 的对话", "Your conversations with AI"), how: say("删除后无法继续以前的对话", "You can’t resume old conversations once they’re deleted"), paths: ["~/.claude/projects", "~/.codex/sessions"] },
  { id: "droids", kind: "sim", level: "judge", name: say("安卓手机模拟器", "Simulated Android phones"), what: say("Android Studio 中的所有模拟设备", "Every simulated device in Android Studio"), how: say("请在 Android Studio 的 Device Manager 中删除", "Remove them in Android Studio’s Device Manager"), paths: ["~/.android/avd"] },
  // 包管理器
  { id: "pnpm", kind: "pkg", level: "judge", name: say("pnpm 共享仓库", "pnpm store"), what: say("各项目共用的软件包，与项目中的是同一份文件", "Packages your projects share. The copies in your projects are the same files"), how: say("此命令仅清理没有项目使用的软件包", "This command clears only what no project uses"), paths: ["~/AppData/Local/pnpm", "~/.pnpm-store"], command: "pnpm store prune" },
  { id: "scoop", kind: "pkg", level: "judge", name: say("用 Scoop 安装的软件", "Software from Scoop"), what: say("软件本身，可能包含旧版本和安装包", "The programs themselves, possibly with old versions and installers"), how: say("先查看安装包的占用，再用 scoop cleanup 加名称清理旧版本", "See what the installers take up, then remove old versions with scoop cleanup and a name"), paths: ["~/scoop"], command: "scoop cache show" },
  { id: "cargohome", kind: "pkg", level: "keep", name: say("Rust 安装的命令和索引", "Rust commands and index"), what: say("包含用 cargo 安装的程序", "Includes programs you installed with cargo"), how: say("可清理的下载文件已在清理页面单独列出", "The downloads you can clear are listed separately"), paths: ["~/.cargo"] },
  { id: "gomods", kind: "pkg", level: "judge", name: say("Go 下载的包", "Go modules"), what: say("编译 Go 项目时下载的源码", "Source code downloaded for Go projects"), how: say("此命令会全部清除，下次编译时重新下载，需要联网", "This command clears all of it. It downloads again on the next build, so you need to be online"), paths: ["~/go/pkg/mod"], command: "go clean -modcache" },
  { id: "maven", kind: "pkg", level: "judge", name: say("Maven 的本地仓库", "Maven local repository"), what: say("Java 项目下载的软件包，也包含你发布到本机的", "Packages for Java projects, including any you published locally"), how: say("下载的可以重新获取，自己发布的无法恢复", "Downloads can be fetched again. Ones you published can’t"), paths: ["~/.m2"] },
  { id: "conda", kind: "pkg", level: "judge", name: say("Conda 及其环境", "Conda and its environments"), what: say("Python 环境，每个都是完整的一套", "Python environments, each a full set"), how: say("此命令仅列出可清理的下载文件，不会删除环境", "This only lists downloads it could clear, not environments"), paths: ["~/miniconda3", "~/anaconda3", "~/miniforge3", "~/.conda", "/ProgramData/miniconda3", "/ProgramData/anaconda3"], command: "conda clean --all --dry-run" },
  { id: "dart", kind: "pkg", level: "judge", name: say("Flutter 下载的包", "Flutter packages"), what: say("由各 Flutter 项目共用", "Shared by your Flutter projects"), how: say("此命令会全部清除，每个项目需要重新下载", "This command clears all of it. Each project has to download again"), paths: ["~/AppData/Local/Pub/Cache"], command: "dart pub cache clean" },
  // 容器和虚拟机
  { id: "docker", kind: "vm", level: "judge", name: say("Docker 的镜像和数据", "Docker images and data"), what: say("保存在一个大文件中，可能包含你的数据库", "All in one big file, which may hold your databases"), how: say("先查看占用情况，再用 docker system prune 清理未使用的项目", "See what takes space first, then clear unused items with docker system prune"), paths: ["~/AppData/Local/Docker", "~/.docker"], command: "docker system df" },
  { id: "wsl", kind: "vm", level: "judge", name: say("WSL 中的 Linux", "Linux in WSL"), what: say("完整的 Linux 系统，包含你在其中的文件。从商店安装的列在“应用的数据”中。", "Whole Linux systems with your files in them. Ones from the Store are listed under App data."), how: say("先查看列表，再用 wsl --unregister 加名称删除，其中的文件会一并删除", "List them first. wsl --unregister and a name removes one, along with its files"), paths: ["~/AppData/Local/wsl"], command: "wsl --list --verbose" },
  { id: "podman", kind: "vm", level: "judge", name: say("Podman 的容器", "Podman containers"), what: say("镜像、容器及其数据", "Images, containers and their data"), how: say("先查看占用情况，再决定", "See what takes space before deciding"), paths: ["~/.local/share/containers"], command: "podman system df" },
  { id: "machines", kind: "vm", level: "judge", name: say("虚拟机", "Virtual machines"), what: say("VMware、VirtualBox 或 Hyper-V 中的完整系统", "Whole computers in VMware, VirtualBox or Hyper-V"), how: say("请在对应的应用中删除，其中的文件会一并删除", "Delete them in that app. Files inside are deleted too"), paths: ["~/VirtualBox VMs", "~/Documents/Virtual Machines", "~/.vagrant.d", "/ProgramData/Microsoft/Windows/Virtual Hard Disks", "/Users/Public/Documents/Hyper-V"] },
  // 本地 AI 模型
  { id: "ollama", kind: "model", level: "judge", name: say("Ollama 的模型", "Ollama models"), what: say("你下载到本机的 AI 模型", "AI models you downloaded"), how: say("先查看列表，再用 ollama rm 加模型名称删除", "List them first, then remove one with ollama rm and its name"), paths: ["~/.ollama"], command: "ollama list" },
  { id: "lmstudio", kind: "model", level: "judge", name: say("LM Studio 的模型", "LM Studio models"), what: say("你下载到本机的 AI 模型", "AI models you downloaded"), how: say("请在 LM Studio 的 My Models 中删除", "Remove them in LM Studio, under My Models"), paths: ["~/.lmstudio", "~/.cache/lm-studio"] },
  { id: "hugging", kind: "model", level: "judge", name: say("Hugging Face 下载的模型", "Hugging Face models"), what: say("由 Python 程序在需要时自动下载", "Downloaded by Python programs when they needed them"), how: say("下次使用时会重新下载，耗时可能较长", "Downloads again when needed, which can take a long time"), paths: ["~/.cache/huggingface", "~/.cache/torch", "~/.cache/whisper"], command: "hf cache ls" },
  // 手机备份
  { id: "phonebackup", kind: "backup", level: "judge", name: say("iPhone 和 iPad 的备份", "iPhone and iPad backups"), what: say("通过线缆备份到这台电脑的数据，每台设备一份", "Backups made to this computer by cable, one for each device"), how: say("请在 iTunes 或“Apple 设备”中删除。删除后无法恢复。", "Remove them in iTunes or Apple Devices. Once deleted, a backup can’t be recovered."), paths: ["~/AppData/Roaming/Apple Computer/MobileSync", "~/Apple/MobileSync"] },
  // 应用的数据
  { id: "programs", kind: "app", level: "judge", name: say("仅为你安装的应用", "Apps installed just for you"), what: say("VS Code 等无需管理员权限即可安装的应用", "Apps like VS Code that install without an administrator"), how: say("请在“设置 › 应用”中卸载，不要直接删除文件夹", "Uninstall them in Settings › Apps rather than deleting the folder"), paths: ["~/AppData/Local/Programs"] },
  { id: "wechat", kind: "app", level: "judge", name: say("微信的聊天文件", "WeChat files"), what: say("聊天记录、图片和收到的文件", "Chats, photos and files you received"), how: say("请在微信的设置中清理。直接删除文件后无法恢复。", "Clean up in WeChat’s settings. Deleting files directly can’t be undone."), paths: ["~/Documents/WeChat Files", "~/Documents/xwechat_files"] },
  { id: "steam", kind: "app", level: "judge", name: say("Steam 的游戏", "Steam games"), what: say("安装在系统盘的游戏，部分游戏的存档也在其中", "Games on this disk, and saves for some of them"), how: say("请在 Steam 的库中卸载不需要的游戏", "Uninstall games you don’t play from your Steam library"), paths: ["/Program Files (x86)/Steam/steamapps"] },
  { id: "outlook", kind: "app", level: "keep", name: say("Outlook 的邮件", "Outlook mail"), what: say("保存在本机的邮件和附件，部分内容仅存在于此", "Messages and attachments kept on this computer. Some exist only here"), how: say("请在 Outlook 中删除，不要直接更改此文件夹", "Delete messages in Outlook, not in this folder"), paths: ["~/AppData/Local/Microsoft/Outlook", "~/Documents/Outlook Files"] },
];

/** 兜底要翻的地方：里面每个文件夹各算各的。上面单独列了的会绕开。 */
export const sweepOnWindows = [
  { inside: "~/AppData/Local", except: ["Packages"] }, { inside: "~/AppData/Local/Packages" }, { inside: "~/AppData/LocalLow" }, { inside: "~/AppData/Roaming" },
  // 个人文件夹里只看点开头的，摆在明面上的是用户自己的
  { inside: "~", hidden: true, except: [".cache", ".config", ".local"] },
  { inside: "~/.cache" }, { inside: "~/.config" }, { inside: "~/.local/share" },
  { inside: "/ProgramData", except: ["Microsoft"] }, { inside: "/ProgramData/Microsoft" },
];
