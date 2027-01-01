// 和 Atlas 说话。工具里不直接用 `host`，用这里带类型的函数。
import { effect, host, platform, signal } from "nsh";
import { availableLocales, setLocale, t as translate } from "nsh/i18n";
import { words } from "./words";

/** Atlas 现在的样子，换主题和语言时会变。 */
export interface Look {
  chinese: boolean;
  /** 现在用哪种语言，是清单 `name` 里写的那几种之一，例如 `ja`。 */
  language: string;
  dark: boolean;
  /** `land` 是卡片的底，`fill` 是盖在玻璃上的底。 */
  colors: { panel: string; text: string; sub: string; selected: string; shore: string; land: string; fill: string };
  /** 大窗口用的，都不透明：`panel` 是底，`water` 是卡片，`land` 是输入框。 */
  page: { panel: string; text: string; sub: string; selected: string; water: string; shore: string; land: string };
  accent: string;
  /** 用户把这个工具的图标放在菜单栏里了。 */
  bar: boolean;
  /** 主图标以外，用户放着的那几个的编号。 */
  bars: string[];
  /** `own` 是用着工具自己配的；跟 Atlas 一样时是 Atlas 那套主题的编号，`system` 是跟系统。 */
  theme: string;
  /** 工具在清单 `looks` 里配的几套，和现在用的是哪套；`follow` 是跟 Atlas 一样。 */
  look: string;
  looks: { id: string; name: string; panel: string; text: string; selected: string; accent: string }[];
  /** 字体的 class，写在自己最外面的容器上。面板和大窗口里已经写好了。 */
  font: string;
}

const plain: Look = {
  chinese: true,
  language: "zh",
  dark: false,
  colors: { panel: "#ffffff", text: "#1d1d1f", sub: "#5c5c61", selected: "#e3e3e8", shore: "#f2f2f5", land: "#ffffff", fill: "#ffffff" },
  page: { panel: "#f4f4f6", text: "#1d1d1f", sub: "#5e5e65", selected: "#0000000f", water: "#ffffff", shore: "#e9e9ed", land: "#ffffff" },
  accent: "#0a66d0",
  bar: false,
  bars: [],
  theme: "system",
  look: "follow",
  looks: [],
  font: "",
};

/** Atlas 只给名字。class 要写在这里，打包工具时才会带上它的样式。 */
const FONTS: Record<string, string> = { rounded: "font-['Yuanti_SC',ui-rounded]", serif: "font-[ui-serif]", mono: "font-[ui-monospace]" };
const wear = (next: Partial<Look>): Look => ({ ...plain, ...next, font: FONTS[next.font ?? ""] ?? "" });

const current = signal<Look>(wear(host.params as Partial<Look>));
export const look = () => current();
export const colors = () => current().colors;
/** 按现在的语言选一句。中文以外都给英文；要三种以上，用 `t`。 */
export const say = (zh: string, en: string) => words(current().chinese ? zh : en);

/**
 * `locales/` 里的一句，跟着用户的语言换。`locales/` 里的语言要和清单 `name` 里写的一样。
 * 用法和 `nsh/i18n` 的 `t` 一样；按键和系统里东西的叫法，在 Windows 上会换成那边的。
 */
export const t = ((key: string, options?: object) => words((translate as (key: string, options?: object) => string)(key, options))) as typeof translate;
// 只有中英文、用 `say` 的工具没有 `locales/`，日期和数字照系统的写法
effect(() => {
  const { language } = current();
  if (availableLocales().includes(language)) setLocale(language);
});

/** Atlas 没答应做一件事。 */
export class AtlasError extends Error {
  constructor(
    /** `denied` 用户没给权限，`system` 系统没给 Atlas 权限，`gone` 东西不在了，`limit` 太大太多，`unsupported` 这个系统没有，`failed` 做了但没成。 */
    readonly code: "denied" | "system" | "gone" | "limit" | "unsupported" | "failed",
    /** 哪项权限，或者哪里没成。 */
    readonly detail: string,
  ) {
    super(sentence(code, detail) ?? `${code}: ${detail}`);
  }
}
/** 能直接给用户看的一句话。 */
export function sentence(code: string, detail: string): string | undefined {
  const there = platform.os === "windows" ? ofWindows(code, detail) : undefined;
  if (there) return there;
  const name = detail.split(/[\\/]/).at(-1) ?? "";
  const net = ofNet(code, detail) ?? ofDays(code, detail) ?? ofMade(code, detail);
  if (net) return net;
  if (code === "gone" && detail === "app") return say("此应用已退出", "That app quit");
  if (code === "gone" && detail === "window") return say("此窗口已关闭", "That window is closed");
  if (code === "gone" && detail === "shortcut") return say("此快捷键已关闭", "This shortcut is turned off");
  if (code === "gone" && detail === "shortcutItem") return say("“快捷指令”中已没有此项", "It’s no longer in Shortcuts");
  if (code === "denied" && detail === "print") return say("此 PDF 有密码，或作者不允许打印", "This PDF has a password, or its author doesn’t allow printing");
  if (code === "unsupported" && detail === "print") return say("此类文件无法直接打印，请先转换为 PDF", "This kind of file can’t be printed directly. Convert it to PDF first");
  if (code === "gone" && detail === "element") return say("窗口内容已更改，请重试", "The window has changed. Try again");
  if (code === "gone" && detail === "icon") return say("此图标已不存在", "That icon is no longer there");
  const sound = ofSound(code, detail);
  if (sound) return sound;
  if (code === "gone") return name ? say(`“${name}”已不存在`, `“${name}” is no longer there`) : say("项目已不存在", "It’s no longer there");
  if (code === "limit" && detail === "time") return say("等待时间过长，已停止", "It took too long and was stopped");
  if (code === "limit" && detail === "code") return say("内容过长，无法生成二维码", "Too long for a QR code");
  if (code === "limit") return detail === "disk" ? say("磁盘已满", "The disk is full") : say("内容过大，无法处理", "It’s too large");
  if (code === "unsupported") return say("无法在这台电脑上使用", "Not available on this computer");
  if (code === "denied" && detail === "system") return say("系统不允许 Atlas 使用此文件夹。请在“系统设置 › 隐私与安全性 › 文件与文件夹”中打开", "macOS isn’t letting Atlas use this folder. Turn it on in System Settings › Privacy & Security › Files & Folders");
  if (code === "denied" && detail === "process") return say("这是其他用户或系统的程序，无法结束", "This program belongs to another user or the system and can’t be ended");
  if (code === "denied" && detail === "automation") return say("系统不允许 Atlas 控制此应用。请在“系统设置 › 隐私与安全性 › 自动化”中打开", "macOS isn’t letting Atlas control that app. Turn it on in System Settings › Privacy & Security › Automation");
  if (code === "denied" && detail === "log") return say("无法读取系统日志，因此无法查看使用情况。只有管理员账号可以读取", "Can’t read the system log, so usage can’t be shown. Only admin accounts can read it");
  if (code === "denied" && detail === "files.scan") return say("此工具未获允许查看文件夹大小。请在 Atlas 中此工具的“权限”里打开", "This tool isn’t allowed to see folder sizes. Turn that on under its Permissions in Atlas");
  if (code === "denied" && detail === "files") return say("Atlas 不允许工具使用此文件。它不在授权范围内，或者可能包含密码、密钥", "Atlas doesn’t let tools use this file. It’s outside what you allowed, or it may contain passwords or keys");
  if (code === "denied" && detail.startsWith("files")) return say("没有使用此文件夹的权限", "Not allowed to use this folder");
  if (code === "denied" && detail === "appManagement") return say("系统阻止了此操作。请在“系统设置 › 隐私与安全性 › App 管理”中允许 Atlas，然后重试", "macOS blocked it. Allow Atlas in System Settings › Privacy & Security › App Management, then try again");
  if (code === "denied" && detail.startsWith("apps.")) return say("你没有允许此工具执行此操作，可以在 Atlas 的“工具”页更改", "You haven’t allowed this tool to do that. You can change it on the Tools page in Atlas");
  if (code === "denied" && detail === "now") return say("请先使用此工具，然后重试", "Use this tool first, then try again")
  if (code === "denied" && detail === "guarded") return say("为了安全，不能操作此应用", "For safety, this app can’t be controlled");
  if (code === "denied" && detail === "secret") return say("密码需要你自己输入", "Passwords have to be typed by you");
  if (code === "denied" && detail === "app") return say("其中一项位于不允许更改的位置", "One of the items is in a place that can’t be changed");
  if (code === "system" && detail === "accessibility") return say("没有权限。请在“系统设置 › 隐私与安全性 › 辅助功能”中允许 Atlas，然后重新打开", "Not allowed yet. Allow Atlas in System Settings › Privacy & Security › Accessibility, then open this again");
  if (code === "system" && detail === "camera") return say("系统不允许 Atlas 使用摄像头。请在“系统设置 › 隐私与安全性 › 摄像头”中打开", "macOS isn’t letting Atlas use the camera. Turn it on in System Settings › Privacy & Security › Camera");
  if (code === "system" && detail === "disk") return say("系统不允许 Atlas 读取此内容。请在“系统设置 › 隐私与安全性 › 完全磁盘访问权限”中打开", "macOS isn’t letting Atlas read this. Turn it on in System Settings › Privacy & Security › Full Disk Access");
  if (code === "system" && detail === "screen") return say("系统不允许 Atlas 录制屏幕。请在“系统设置 › 隐私与安全性 › 录屏与系统录音”中打开，然后重新打开 Atlas", "macOS isn’t letting Atlas record the screen. Turn it on in System Settings › Privacy & Security › Screen & System Audio Recording, then reopen Atlas");
  if (code !== "failed") return undefined;
  if (detail.startsWith("env ")) return ofEnv(detail);
  const app = ofApp(detail);
  if (app) return app;
  const place = ofSystem(detail) ?? ofInput(detail);
  if (place) return place;
  if (detail === "notPdf") return say("无法打开此 PDF，它可能已损坏", "This PDF can’t be opened. It may be damaged");
  if (detail === "notImage") return say("无法打开此图片", "This image can’t be opened");
  if (detail === "noSubject") return say("图片中没有找到主体", "No subject found in the image");
  if (detail === "intoItself") return say("无法将文件夹移到它自身内部", "A folder can’t be moved into itself");
  if (detail === "touched") return say("扫描后内容已更改，因此没有处理", "It changed since the scan, so it was left alone");
  if (detail === "tied") return say("此文件在其他位置还有硬链接，移走无法释放空间", "This file has a hard link elsewhere, so moving it frees no space");
  if (detail === "lastCopy") return say("没有保留其他相同的副本，因此没有处理", "No identical copy would be left, so it was left alone");
  if (detail === "notFolder") return say("请选择一个文件夹", "Choose a folder");
  if (detail === "appsPlace") return say("此处存放系统和应用的文件，移走会导致问题。请选择存放你自己文件的文件夹", "This is where the system and apps keep their files, and moving them breaks things. Choose a folder with your own files");
  if (detail === "readOnly") return say("此位置为只读，无法写入", "This location is read-only");
  if (/^line \d+$/.test(detail)) return say(`无法识别第 ${detail.slice(5)} 行`, `Can’t read line ${detail.slice(5)}`);
  if (detail.startsWith("menuItem")) return say("此菜单项无效，因此没有添加", "That menu item isn’t valid, so it wasn’t added");
  if (detail === "terminal.pane") return say("会话在 tmux 中，但找不到对应的窗格，因此没有切换", "It’s in tmux, but its pane couldn’t be found, so nothing was switched");
  if (detail.startsWith("terminal.detached ")) return say(`会话在 tmux 的“${detail.slice(18)}”中，目前没有窗口连接。请在终端中运行 tmux attach -t ${detail.slice(18)}`, `It’s in the tmux session “${detail.slice(18)}”, which no window is attached to. Run tmux attach -t ${detail.slice(18)} in a terminal`);
  if (detail === "terminal.background") return say("会话在后台运行，没有自己的窗口", "It’s running in the background without its own window");
  if (detail === "terminal.unknown") return say("找不到对应的窗口，会话可能在远程电脑或其他终端工具中", "Couldn’t find its window. It may be on another machine or inside another terminal tool");
  if (detail === "area") return say("区域太小，请选择更大的区域", "The area is too small. Choose a larger one");
  if (detail === "film.empty") return say("没有录到画面", "Nothing was recorded");
  if (detail === "film.write") return say("无法写入录像，已录制的部分会保留", "The recording couldn’t be written. What was recorded so far is kept");
  if (detail === "displays.open") return say("压暗需要工具保持运行", "Dimming needs the tool to keep running");
  if (detail === "spaces.stuck") return say("无法切换桌面。请在“系统设置 › 键盘 › 键盘快捷键 › 调度中心”中打开切换空间的快捷键", "Couldn’t switch desktops. Turn on the shortcuts for moving between spaces in System Settings › Keyboard › Keyboard Shortcuts › Mission Control");
  if (detail === "table.excel") return say("无法直接打开 Excel 文件，请先将它另存为 CSV", "Excel files can’t be opened directly. Save it as CSV first");
  if (detail === "table.empty") return say("文件中没有内容", "The file is empty");
  if (detail === "table.shape") return say("此内容无法显示为表格", "This content can’t be shown as a table");
  if (detail === "isFolder") return say("请选择一个文件，而不是文件夹", "Choose a file, not a folder");
  if (detail.startsWith("encoding ")) return say(`不支持此编码：${detail.slice(9)}`, `This encoding isn’t supported: ${detail.slice(9)}`);
  if (detail === "delimiter") return say("分隔符必须是一个英文符号", "The delimiter must be a single ASCII character");
  if (detail === "notText") return say("这不是文本文件", "This isn’t a text file");
  if (detail === "changed") return say("内容刚刚被更改，请查看后再运行", "It just changed. Review it before running");
  if (detail === "changedFile") return say("文件刚刚被更改，请重试", "The file just changed. Try again");
  if (detail === "notJson") return say("无法识别此文件，因此没有更改", "This file couldn’t be read, so it was left alone");
  if (detail === "link") return say("无法打开此网址", "This link can’t be opened");
  if (detail === "noRunner") return say("无法确定用什么运行此脚本。请在第一行写明，例如 #!/bin/zsh", "Can’t tell what to run this script with. Start the file with a line like #!/bin/zsh");
  if (detail === "firstLine") return say("第一行格式不正确", "The first line isn’t valid");
  if (detail === "canceled") return say("已取消，没有更改任何内容", "Canceled. Nothing was changed");
  if (detail === "notApplied") return say("系统没有应用此更改，可能有其他软件在管理此设置", "The system didn’t apply the change. Another app may be managing this setting");
  if (detail === "offline") return say("当前未连接网络", "You’re not connected to a network");
  if (detail === "pac") return say("PAC 网址无效", "The PAC address isn’t valid");
  if (detail === "hostsEnd") return say("Hosts 文件中 Atlas 部分的结尾缺失，请手动检查该文件", "The end of the Atlas section in the hosts file is missing. Check the file by hand");
  if (detail === "notPlaying") return say("当前没有播放内容", "Nothing is playing");
  if (detail === "noCamera") return say("没有找到摄像头", "No camera found");
  if (detail.startsWith("cameraBusy ")) return say(`“${detail.slice(11)}”当前不可用，可能正被其他应用使用，或电脑已合盖`, `“${detail.slice(11)}” isn’t available. Another app may be using it, or the lid is closed`);
  if (detail === "awake") return say("系统拒绝保持唤醒", "The system refused to stay awake");
  if (detail === "links.kept") return say("没有更改。系统询问时请选择“使用”", "Not changed. Choose “Use” when macOS asks");
  if (detail === "links.register") return say("系统未能完成登记", "macOS couldn’t register it");
  if (detail === "links.none") return say("找不到原来的浏览器", "Couldn’t find your previous browser");
  if (detail.startsWith("quiet ")) return say(`${detail.slice(6)}没有响应，请稍后再试`, `${detail.slice(6)} isn’t responding. Try again in a moment`);
  if (detail.startsWith("cantSwitch ")) return say(`系统不允许 Atlas 切换到 ${detail.slice(11)}`, `macOS didn’t let Atlas switch to ${detail.slice(11)}`);
  if (detail === "elsewhere") return say("窗口在其他桌面，请先切换过去再关闭", "It’s on another desktop. Switch to it before closing");
  if (detail === "menuChanged") return say("菜单已更改，请重新搜索", "The menu changed. Search again");
  if (detail === "covered") return say("此项被其他窗口挡住，无法点击", "Another window is covering it, so it can’t be clicked");
  if (detail === "cantFill") return say("无法在此处输入", "You can’t type here");
  if (detail === "notFilled") return say("内容未能完整填入，请检查", "The text wasn’t filled in correctly. Check it");
  if (detail === "cantFocus") return say("你切换到了其他位置，因此停止输入", "You moved somewhere else, so typing stopped");
  if (detail === "cantScroll") return say("无法滚动到此项", "Can’t scroll to this item");
  if (detail === "cantPress") return say("此项当前无法点击", "This item can’t be clicked right now");
  if (detail === "shelf") return say("无法读取暂存架上次的内容，已保留原有数据", "Couldn’t read what was on the shelf. The saved data was left alone");
  if (detail === "replaced") return say("已由另一个工具接管", "Another tool took over");
  if (detail === "share.address") return say("无法打开此地址，请换一个", "Couldn’t open that address. Try another one");
  if (detail === "share.offline") return say("这台电脑未连接网络。请连接与手机相同的 Wi-Fi 后重试", "This computer isn’t on a network. Join the same Wi-Fi as your phone and try again");
  if (detail === "stopped") return say("已停止", "Stopped");
  if (detail === "restarted" || detail === "broken") return say("操作中断，请重试", "It was interrupted. Try again");
  return undefined;
}

/** 只有 Windows 上会有的，和在那边要去别处打开的。 */
function ofWindows(code: string, detail: string): string | undefined {
  const [what = "", codec = ""] = detail.split(" ");
  switch (`${code}:${what}`) {
    case "system:camera": return say("系统不允许 Atlas 使用摄像头。请在“设置 › 隐私和安全性 › 相机”中打开", "Windows isn’t letting Atlas use the camera. Turn it on in Settings › Privacy & security › Camera");
    case "system:microphone": return say("系统不允许 Atlas 使用麦克风。请在“设置 › 隐私和安全性 › 麦克风”中打开", "Windows isn’t letting Atlas use the microphone. Turn it on in Settings › Privacy & security › Microphone");
    case "denied:system": return say("系统不允许 Atlas 更改此位置。可能需要管理员权限，或被“Windows 安全中心”的文件夹保护阻止", "Windows isn’t letting Atlas change this. It may need an administrator, or folder protection in Windows Security may be blocking it");
    case "failed:lock": return say("无法锁定屏幕", "Couldn’t lock the screen");
    case "unsupported:winget": return say("这台电脑未安装 winget。请从微软商店安装“应用安装程序”后重试", "winget isn’t on this PC. Install App Installer from the Microsoft Store, then try again");
    case "failed:winget.agree": return say("winget 需要你先同意它的协议。请在终端中运行一次 winget list，查看后再决定", "winget needs you to accept its terms first. Run winget list in Terminal and decide there");
    case "failed:winget.read": return say("无法识别 winget 返回的结果", "Couldn’t read what winget returned");
    case "failed:winget": return say(`winget 检查失败（${codec}）`, `winget couldn’t check (${codec})`);
    case "failed:uninstall.first": return say("应用尚未卸载，需要与它一起移除", "The app is still installed. Remove this together with it");
    case "failed:leftover.changed": return say("内容在查看后已更改，因此没有处理。请重新查看", "It changed after you looked, so it was left alone. Look again");
    case "failed:recycle": return say("无法放入回收站，因此没有删除", "It can’t go to the Recycle Bin, so it wasn’t deleted");
    case "unsupported:webview2": return say("请先安装 Microsoft Edge WebView2 运行库", "Install the Microsoft Edge WebView2 Runtime first");
    case "failed:links.choose": return say("没有更改。请在设置的“默认应用”中选择浏览器，然后重试", "Not changed. Choose the browser under Default apps in Settings, then try again");
    case "failed:uninstall.left": return say("卸载程序已关闭，但应用仍未卸载", "Its uninstaller closed, but the app is still installed");
    case "failed:uninstall.none": return say("此应用没有登记卸载程序，请在设置的“安装的应用”中检查", "This app has no uninstaller on record. Check Installed apps in Settings");
    case "failed:needsCodec": return codec === "Media" ? say("这台电脑未安装媒体功能包。请在设置的“可选功能”中添加后重试", "The Media Feature Pack isn’t installed on this PC. Add it under Optional features in Settings, then try again") : say(`这台电脑缺少处理${codec ? ` ${codec} ` : "此格式"}的组件。请从微软商店安装对应的扩展后重试`, `This PC is missing the component for ${codec || "this format"}. Install the matching extension from the Microsoft Store, then try again`);
    case "failed:ocr.none": return say("系统未安装文字识别。请在“设置 › 时间和语言 › 语言”中为你的语言添加“光学字符识别”", "Text recognition isn’t installed. Add optical character recognition for your language in Settings › Time & language › Language");
    case "failed:playerRefused": return say("正在播放的应用不支持此操作", "The app that’s playing doesn’t support this");
    case "failed:desktop": return say("无法显示在桌面图标后方", "Couldn’t place it behind the desktop icons");
    case "failed:capture": return say("无法截取屏幕", "Couldn’t capture the screen");
    case "failed:speech.download": return codec ? undefined : say("需要先下载语音识别模型（约 150 MB），之后可离线使用", "This needs a one-time download of the speech recognition model (about 150 MB). After that it works offline");
    case "failed:clipboard": return say("无法写入剪贴板，可能正被其他应用使用", "Couldn’t write to the clipboard. Another app may be using it");
    case "failed:hook": return say("系统不允许 Atlas 监听键盘和鼠标，可能被安全软件阻止", "Windows didn’t let Atlas listen to the keyboard and mouse. Security software may be blocking it");
    case "unsupported:audio.louder": return say("Windows 上无法将音量调得高于原始音量", "Windows can’t make an app louder than its original volume");
    case "unsupported:audio.device": return say("Windows 上无法为单个应用切换设备", "Windows can’t send one app to another device");
    case "unsupported:media.pack": return say("这台电脑未安装媒体功能包。请在设置的“可选功能”中添加后重试", "The Media Feature Pack isn’t installed on this PC. Add it under Optional features in Settings, then try again");
    case "unsupported:speech.voice": return say("未安装此语言的语音，请在设置的“语音”中添加", "No voice for this language is installed. Add one under Speech in Settings");
    case "unsupported:windows": return say(`需要 Windows ${detail.slice(8)} 或更高版本`, `Needs Windows ${detail.slice(8)} or later`);
    case "unsupported:speech.language": return say("目前只能识别中文和英文", "Only Chinese and English can be transcribed for now");
    case "unsupported:translate.pair": return say("目前只支持中文和英文互译", "Only Chinese and English can be translated for now");
    case "unsupported:vcruntime": return say("Atlas 缺少运行模型所需的文件，请重新安装", "Atlas is missing files it needs to run the model. Reinstall Atlas");
    case "failed:cutout.download": return say("需要先下载抠图模型（约 117 MB），之后可离线使用", "This needs a one-time model download (about 117 MB). After that it works offline");
    case "failed:model": return say("模型运行失败，请重试。如果仍然失败，可能是内存不足", "The model couldn’t run. Try again. If it keeps failing, this PC may be low on memory");
    case "gone:model": return say("模型文件不完整，请重新下载", "The model files are incomplete. Download them again");
    case "gone:speaker": return say("没有找到音频输出设备", "No sound output found");
    case "failed:sound.listen": return say("无法获取此声音，可能正被其他应用独占", "Couldn’t listen to this sound. Another app may have exclusive use of it");
    case "failed:atlas-menu": return say("Atlas 缺少一个文件，请重新安装", "Atlas is missing a file. Reinstall Atlas");
    case "failed:keyboard": return say("无法监听键盘", "Couldn’t listen to the keyboard");
  }
  return undefined;
}

/** 做图片、PDF、压缩包、视频没成的。`rest` 是后面带的：第几页、多大、哪个文件、系统自己的说法。 */
function ofMade(code: string, detail: string): string | undefined {
  const [what = "", ...more] = detail.split(" ");
  const rest = more.join(" ");
  if (code === "limit") {
    switch (what) {
      case "room": {
        const size = Number(rest) < 1e9 ? `${Math.ceil(Number(rest) / 1e6)} MB` : `${(Number(rest) / 1e9).toFixed(1)} GB`;
        return say(`解压需要 ${size}，磁盘空间不足`, `Extracting needs ${size}, and the disk doesn’t have that much free`);
      }
      case "bomb": return say("解压后的大小异常，可能会占满磁盘，因此没有解压", "It unpacks to an absurd size and may be made to fill your disk, so it wasn’t extracted");
      case "mark": return say("水印过大", "The watermark is too large");
      case "page": return say("此页过大", "This page is too large");
    }
    return undefined;
  }
  if (code !== "failed") return undefined;
  switch (what) {
    case "said": return rest;
    case "notWritten": return say("无法写入，请检查磁盘是否已满", "Couldn’t write it. Check that the disk isn’t full");
    case "imageKind": return say("系统无法写入此格式，请先转换为其他格式", "macOS can’t write this format. Convert it first");
    case "notSmallEnough": return say("无法压缩到此大小", "Can’t compress it to that size");
    case "markText": return say("请先输入水印文字", "Enter the watermark text first");
    case "notPDF": return say("无法打开此 PDF", "This PDF can’t be opened");
    case "locked": return say("此 PDF 有密码，请先输入", "This PDF has a password. Enter it first");
    case "password": return say("密码不正确", "Wrong password");
    case "pageNumbers": return say(`页码格式如 1-3, 5, 8-，共 ${rest} 页`, `Write pages like 1-3, 5, 8-. Total pages: ${rest}`);
    case "page": return say(`无法读取第 ${rest} 页`, `Couldn’t read page ${rest}`);
    case "newPassword": return say("请先输入新密码", "Enter a new password first");
    case "plainPassword": return say("密码只能使用英文字母、数字和符号", "Use only English letters, digits and symbols in the password");
    case "notLocked": return say("未能添加密码，因此没有保存", "The password couldn’t be added, so nothing was saved");
    case "stillLocked": return say("未能移除密码", "The password couldn’t be removed");
    case "noPicture": return say("文件中没有画面", "There’s no video in this file");
    case "noSound": return say("文件中没有声音", "There’s no sound in this file");
    case "tooLong": return say(`时长 ${rest} 秒，无法压缩到此大小`, `At ${rest} s long, it can’t be compressed to that size`);
    case "gifTooBig": return say("无法压缩到此大小，请缩短时长或降低帧率", "Can’t compress it to that size. Trim it or lower the frame rate");
    case "crop": return say("裁剪范围无效", "The crop area isn’t valid");
    case "unreadable": return say("读取中断，文件可能已损坏", "Reading stopped halfway. The file may be damaged");
    case "unfinished": return say("去噪未完成", "Noise removal didn’t finish");
    case "badLetter": return say("包含无法使用的字符", "It contains a character that can’t be used");
    case "notArchive": return say("无法打开此压缩包", "This archive can’t be opened");
    case "archiveLocked": return say("系统自带的解压功能不支持此加密方式（加密的 7z 和 RAR）", "The system’s own extractor can’t open this kind of encryption (encrypted 7z and RAR)");
    case "archiveDamaged": return say(`压缩包不完整或已损坏：${rest}`, `The archive is incomplete or damaged: ${rest}`);
    case "archiveOther": return rest || say("压缩包出错，原因未知", "Something went wrong with the archive, and no reason was given");
    case "archiveEmpty": return say("压缩包中没有可解压的文件", "There are no files to extract");
    case "zipOnly": return say("只有 zip 支持添加密码", "Only zip can have a password");
    case "cantRead": return say(`无法读取 ${rest}`, `Can’t read ${rest}`);
  }
  return undefined;
}

/** 日历、提醒事项，和量电脑的。 */
function ofDays(code: string, detail: string): string | undefined {
  if (detail.startsWith("calendar.save ")) return say(`未能保存：${detail.slice(14)}`, `Couldn’t save: ${detail.slice(14)}`);
  switch (`${code}:${detail}`) {
    case "system:calendar": return say("系统不允许 Atlas 读取日历。请在“系统设置 › 隐私与安全性 › 日历”中打开", "macOS isn’t letting Atlas read your calendars. Turn it on in System Settings › Privacy & Security › Calendars");
    case "system:reminders": return say("系统不允许 Atlas 使用提醒事项。请在“系统设置 › 隐私与安全性 › 提醒事项”中打开", "macOS isn’t letting Atlas use Reminders. Turn it on in System Settings › Privacy & Security › Reminders");
    case "denied:calendar.read": case "denied:calendar.write": return say("你没有允许此工具使用日历，可以在 Atlas 的“工具”页更改", "You haven’t allowed this tool to use your calendars. You can change it on the Tools page in Atlas");
    case "denied:reminders.read": case "denied:reminders.write": return say("你没有允许此工具使用提醒事项，可以在 Atlas 的“工具”页更改", "You haven’t allowed this tool to use Reminders. You can change it on the Tools page in Atlas");
    case "denied:calendar.locked": return say("无法更改此日历", "That calendar can’t be changed");
    case "gone:display": return say("此显示器已断开连接", "That display is no longer connected");
    case "gone:spaces.back": return say("还没有切换过桌面", "You haven’t switched desktops yet");
    case "gone:spaces.space": return say("此桌面已不存在", "That desktop no longer exists");
    case "gone:calendar.event": return say("此日程已不存在", "That event no longer exists");
    case "gone:calendar.undo": return say("此操作已无法撤销", "That can’t be undone any more");
    case "gone:calendar.link": return say("此日程中没有会议链接", "That event has no meeting link");
    case "gone:reminders.item": return say("提醒事项中已没有此项", "It’s no longer in Reminders");
    case "failed:calendar.none": return say("没有可写入的日历", "No calendar can be written to");
    case "failed:calendar.pattern": return say("此日程的重复规则较复杂，改到其他日期时只能更改这一次", "This event’s repeat pattern is too specific to move. Change only this one");
    case "failed:calendar.app": return say("“日历”未能打开", "Calendar didn’t open");
    case "failed:calendar.dates": return say("日期无效", "Those dates aren’t valid");
    case "limit:calendar": return say("一次最多查看四年", "You can look at four years at most");
    case "limit:every": return say("最快每秒一次", "Once a second at most");
    case "denied:system.read": return say("你没有允许此工具查看电脑状态，可以在 Atlas 的“工具”页更改", "You haven’t allowed this tool to see how your Mac is doing. You can change it on the Tools page in Atlas");
    case "denied:processes.end": return say("你没有允许此工具结束其他程序，可以在 Atlas 的“工具”页更改", "You haven’t allowed this tool to end other programs. You can change it on the Tools page in Atlas");
    case "denied:process.guarded": return say("这是系统或 Atlas 自身的程序，无法结束", "This belongs to macOS or Atlas, so it can’t be ended");
    case "failed:nettop": return say("系统自带的 nettop 已停止", "The system’s nettop stopped");
    case "failed:speed": return say("测速未完成。请检查网络，稍后再试", "The test didn’t finish. Check your connection and try again later");
  }
  return undefined;
}
/** 上网和密钥。 */
function ofNet(code: string, detail: string): string | undefined {
  switch (`${code}:${detail}`) {
    case "failed:address": return say("网址无效", "The address isn’t valid");
    case "denied:address": return say("尚未允许连接此地址", "Connecting to this address hasn’t been allowed yet");
    case "denied:near": return say("此地址位于你的电脑或局域网中，未允许连接", "This address is on your computer or local network, which isn’t allowed");
    case "failed:connect": return say("无法连接，请检查网络和网址", "Couldn’t connect. Check your network and the address");
    case "failed:timeout": return say("等待时间过长，服务器没有响应", "The server took too long to answer");
    case "failed:cut": return say("传输中断", "The connection dropped partway");
    case "failed:sum": return say("下载的文件不完整，请重试", "The download didn’t arrive intact. Try again");
    case "failed:redirects": return say("网站持续跳转，无法打开", "The site keeps redirecting and can’t be opened");
    case "failed:moved": return say("服务器已更换网址，请填写新网址", "The server has moved. Enter its new address");
    case "failed:header": return say("请求头中包含无法使用的字符", "A header has characters that aren’t allowed");
    case "gone:secret": return say("尚未填写密钥", "No key has been entered yet");
    case "denied:signIn": return say("登录已过期，请重新登录", "Your sign-in has expired. Sign in again");
    case "failed:signIn.refused": return say("你没有在网页上同意，因此未登录", "You didn’t approve it on the page, so you’re not signed in");
    case "failed:signIn.late": return say("等待时间过长，请重试", "It took too long. Try again");
    case "failed:signIn.port": return say("登录所需的端口正被其他程序占用，请稍后再试", "Another program is using the port needed to sign in. Try again in a moment");
    case "failed:signIn.lost": return say("网站没有返回登录结果，请重试", "The site didn’t return a sign-in. Try again");
    case "denied:secret": return say("地址已更改，请重新填写密钥", "The address has changed, so enter the key again");
    case "denied:network.any": return say("未允许此工具联网，可以在 Atlas 的“工具”页打开", "This tool isn’t allowed to go online. Turn this on in Atlas, on the Tools page");
    case "limit:secret": return say("密钥为空或过长", "The key is empty or too long");
  }
  return undefined;
}

/** 听声音、识别、翻译。`detail` 后面可能带设备的名字，或者系统说的原因。 */
function ofSound(code: string, detail: string): string | undefined {
  const [what = "", ...rest] = detail.split(" ");
  const name = rest.join(" ");
  switch (`${code}:${what}`) {
    case "system:microphone": return say("系统不允许 Atlas 使用麦克风。请在“系统设置 › 隐私与安全性 › 麦克风”中打开", "macOS isn’t letting Atlas use the microphone. Turn it on in System Settings › Privacy & Security › Microphone");
    case "system:audio": return say("系统不允许 Atlas 获取电脑的声音。请在“系统设置 › 隐私与安全性 › 录屏与系统录音”中打开", "macOS isn’t letting Atlas hear system audio. Turn it on in System Settings › Privacy & Security › Screen & System Audio Recording");
    case "system:speech": return say("系统不允许 Atlas 识别语音。请在“系统设置 › 隐私与安全性 › 语音识别”中打开", "macOS isn’t letting Atlas recognize speech. Turn it on in System Settings › Privacy & Security › Speech Recognition");
    case "denied:microphone": return say("你没有允许此工具使用麦克风，可以在 Atlas 的“工具”页更改", "You haven’t allowed this tool to use the microphone. You can change it on the Tools page in Atlas");
    case "denied:audio.system": return say("你没有允许此工具获取电脑的声音，可以在 Atlas 的“工具”页更改", "You haven’t allowed this tool to hear system audio. You can change it on the Tools page in Atlas");
    case "denied:audio.mix": return say("你没有允许此工具调整其他应用的音量，可以在 Atlas 的“工具”页更改", "You haven’t allowed this tool to change other apps’ volume. You can change it on the Tools page in Atlas");
    case "unsupported:macos": return say(`需要 macOS ${name} 或更高版本`, `Needs macOS ${name} or later`);
    case "gone:microphone": return say("没有找到麦克风", "No microphone found");
    case "gone:audio.app": return say("此应用当前没有声音，请开始播放后重试", "That app isn’t playing anything. Start playback, then try again");
    case "failed:microphone": return say(`无法打开“${name}”，可能正被其他应用使用`, `Couldn’t open “${name}”. Another app may be using it`);
    case "unsupported:speech.language": return say("系统无法识别此语言", "macOS can’t transcribe this language");
    case "failed:speech.download": return say(`语言包下载失败：${name}`, `Couldn’t download the language: ${name}`);
    case "failed:sound.open": return say("无法打开此类文件，请先转换为 MP4、M4A、MP3 或 WAV", "Can’t open this kind of file. Convert it to MP4, M4A, MP3 or WAV first");
    case "failed:sound.none": return say("文件中没有声音", "There’s no sound in this file");
    case "failed:speech.secret": return say("正在输入密码，语音输入已暂停", "A password field is active, so dictation is off");
    case "failed:sound.silent": return say("没有检测到语音", "No speech detected");
    case "unsupported:translate.old": return say("系统自带的翻译需要 macOS 15 或更高版本", "The built-in translator needs macOS 15 or later");
    case "unsupported:translate.pair": return say("系统不支持这两种语言互译", "macOS can’t translate between these languages");
    case "failed:translate.unknown": return say("无法识别此语言", "Can’t tell which language this is");
    case "failed:translate.same": return say("原文已经是目标语言", "It’s already in that language");
    case "failed:translate.download": return say("需要先下载语言包，之后可离线翻译", "This needs a one-time language download. After that it works offline");
    case "failed:translate.canceled": return say("语言包未下载", "The languages weren’t downloaded");
  }
  return undefined;
}

/** 改环境变量没成的。后面可能带启动文件的名字。 */
function ofEnv(detail: string): string | undefined {
  const [, what = "", ...rest] = detail.split(" ");
  const name = rest.join(" ");
  return ({
    name: say("名称只能使用字母、数字和下划线，且不能以数字开头", "Names use letters, digits and underscores, and can’t start with a digit"),
    path: say("PATH 需要逐条修改", "Edit PATH one folder at a time"),
    value: say("值中包含无法使用的字符", "The value contains a character that can’t be used"),
    folder: say("请填写完整的文件夹路径，不能包含冒号和分号", "Enter a full folder path without colons or semicolons"),
    encoding: say(`${name} 不是 UTF-8 编码，因此没有更改`, `${name} isn’t UTF-8, so it was left alone`),
    end: say(`${name} 中 Atlas 部分的结尾缺失，因此没有更改`, `The end of the Atlas section in ${name} is missing, so it was left alone`),
    odd: say(`${name} 中 Atlas 部分已被修改，无法识别，因此没有更改`, `The Atlas section in ${name} was edited and can’t be read, so it was left alone`),
    shell: say("终端的启动文件未能运行完成，无法读取变量。请先在终端中检查是否有报错", "Your shell’s startup files didn’t finish, so variables can’t be read. Check for errors in Terminal"),
    machine: say("此项由整台电脑共用，需要管理员在系统设置中更改", "This belongs to the whole PC. An administrator can change it in Settings"),
  } as Record<string, string>)[what];
}
/** 开关、系统设置、改名没成的。`detail` 是代号，后面可能带名字。 */
function ofSystem(detail: string): string | undefined {
  const [what = "", ...rest] = detail.split(" ");
  const name = rest.join(" ");
  switch (what) {
    case "switchUnread": return say(`无法读取“${name}”的当前状态`, `Can’t read the current state of ${name}`);
    case "switchStuck": return say(`“${name}”没有更改`, `${name} didn’t change`);
    case "lock": return say("此系统版本无法锁定屏幕", "Locking isn’t available on this version of macOS");
    case "noScreenSaver": return say("尚未选择屏幕保护程序，请在“设置 › 个性化 › 锁屏界面”中选择", "No screen saver is chosen. Pick one in Settings › Personalization › Lock screen");
    case "pages": return say("无法读取系统设置的列表", "Couldn’t read the list of settings pages");
    case "page": return say("无法打开此页", "Couldn’t open that page");
    case "taken": return say(`${name} 已存在，没有重命名任何文件`, `${name} already exists. Nothing was renamed`);
    case "badName": return say(`“${name}”不能用作名称，没有重命名任何文件`, `“${name}” can’t be used as a name. Nothing was renamed`);
    case "nothingToUndo": return say("没有可撤销的操作", "Nothing to undo");
  }
  return undefined;
}
/** 键盘、鼠标没改成的。 */
function ofInput(detail: string): string | undefined {
  switch (detail) {
    case "karabiner": return say("Karabiner 正在改键，为避免冲突，此处已停用", "Karabiner is already remapping keys, so this stays off to avoid conflicts");
    case "capsTaken": return say("大写锁定键已被其他软件改键，请先在该软件中关闭", "Another app already remaps Caps Lock. Turn it off there first");
    case "shortcutOff": return say("系统中的此快捷键已关闭。请在“系统设置 › 键盘 › 键盘快捷键 › 调度中心”中打开后重试", "That shortcut is off. Turn it on in System Settings › Keyboard › Keyboard Shortcuts › Mission Control, then try again");
    case "notNoted": return say("无法保存原来的设置，因此没有更改", "Couldn’t save the original setting, so nothing was changed");
    case "fnUnread": return say("无法读取功能键的设置", "Couldn’t read the function key setting");
    case "fnRefused": return say("系统拒绝了更改", "macOS refused the change");
    case "locked": return say("已处于锁定状态", "It’s already locked");
  }
  return undefined;
}
/** 装应用、卸应用没成的，和下载没成的。`detail` 是代号，后面可能带应用的名字和版本。 */
function ofApp(detail: string): string | undefined {
  const [what = "", ...rest] = detail.split(" ");
  const name = rest.join(" ");
  const [plain, old] = [rest.slice(0, -1).join(" "), rest.at(-1) ?? ""];
  const unsafe = (zh: string, en: string) => say(`未安装：${zh}。如果来源可靠，可以自行从安装包中拖入“应用程序”`, `Not installed: ${en}. If you trust it, you can drag the app from the disk image to Applications yourself`);
  switch (what) {
    case "history": return say("无法读取以前的卸载记录，为避免覆盖已停止", "Your uninstall history couldn’t be read. Stopping here so it isn’t overwritten");
    case "homebrew": return say("此应用可能由 Homebrew 安装，请使用 Homebrew 卸载", "Homebrew may have installed this, so uninstall it with Homebrew");
    case "open": return say(`“${name}”仍在运行，可能在等你保存。请先退出再卸载`, `“${name}” is still open and may be waiting for you to save. Quit it before uninstalling`);
    case "refused": return say("系统阻止了此操作", "macOS blocked it");
    case "unread": return unsafe("无法读取应用的签名", "its signature can’t be read");
    case "unsigned": return unsafe("应用没有签名，无法确认开发者", "it isn’t signed, so there’s no telling who made it");
    case "notApple": return unsafe("应用的签名证书未经 Apple 认可", "it isn’t signed with a certificate Apple recognizes");
    case "tampered": return unsafe("应用的签名已损坏，可能被修改过", "its signature is broken, so it may have been changed");
    case "notNotarized": return unsafe("macOS 未认可此应用，可能未经 Apple 公证", "macOS doesn’t accept it. It may not be notarized by Apple");
    case "image": return say("无法打开此安装包。它可能已损坏、有密码，或需要先同意许可协议，请双击查看", "Couldn’t open this disk image. It may be damaged, locked, or need you to accept a license first. Double-click it to see");
    case "incomplete": return say("此应用不完整", "This app is incomplete");
    case "copy": return say("未安装：复制后的内容与原文件不一致", "Not installed: the copy doesn’t match");
    case "mark": return say("未安装：无法保留其下载来源标记", "Not installed: couldn’t keep its download mark");
    case "otherApp": return say(`未安装：“应用程序”中有同名的 ${name}，但不是同一个应用`, `Not installed: there’s a different app called ${name} in Applications`);
    case "otherDeveloper": return say(`未安装：现有的 ${name} 由其他开发者签名。如果确定要替换，请自行拖入“应用程序”`, `Not installed: the ${name} you have is signed by a different developer. If you’re sure, drag the new one to Applications yourself`);
    case "older": return say(`未安装：已有更高版本的 ${plain} ${old}`, `Not installed: you already have a newer ${plain}, ${old}`);
    case "same": return say(`${plain} ${old} 已安装，与安装包中的版本相同`, `${plain} ${old} is already installed. It’s the same version`);
    case "running": return say(`${name} 正在运行，请退出后再安装`, `${name} is running. Quit it, then try again`);
    case "status": return say(`服务器拒绝了请求，返回 ${name}`, `The server refused with ${name}`);
  }
  return undefined;
}

/** 代号写成能抛出去的错。 */
export function errorOf(message: string): AtlasError {
  const [code, ...rest] = message.split(":");
  const known = code === "denied" || code === "system" || code === "gone" || code === "limit" || code === "unsupported" || code === "failed";
  return known ? new AtlasError(code, rest.join(":")) : new AtlasError("failed", message);
}

/** `failed` 里的 `why` 写成话。 */
export function why(code: string): string {
  const [first = "", ...rest] = code.split(":");
  return sentence(first, rest.join(":")) ?? rest.join(":");
}

/** 找 Atlas 做一件事。没答应就抛 `AtlasError`。 */
export async function call<T = void>(name: string, data: unknown = null): Promise<T> {
  try {
    return (await host.call(name, data as never)) as T;
  } catch (error) {
    const { message, code: refused } = error as { message: string; code?: string };
    // 清单里没写的权限，引擎直接拦下
    if (refused === "ERR_ACCESS_DENIED") throw new AtlasError("denied", name);
    throw errorOf(message.replace(/^Error: /, ""));
  }
}

/** 不等结果，失败只写进日志。 */
export function post(name: string, data: unknown = null): void {
  call(name, data).catch((error: unknown) => console.warn(String(error)));
}

host.on("look", (next) => current.set(wear(next as Partial<Look>)));

const values = signal<Record<string, unknown>>({});
host.on("settings", (next) => values.set(next as Record<string, unknown>));
/** 全部设置现在的值。 */
export const settingValues = () => values();
/** 一项设置现在的值。用户改了，这里跟着变。 */
export const setting = <T,>(id: string): T => values()[id] as T;
/** 改一项设置，和用户自己改一样。只在用户点了开关之类的时候用；设置页里用 `saveSetting`，没存上会说。 */
export const changeSetting = (id: string, value: unknown) => call("settings.set", { id, value });
export const loadSettings = async () => values.set(await call<Record<string, unknown>>("settings.all"));
let first: Promise<void> | undefined;
/** 设置第一次读好。读不到也接着做，用默认的。 */
export const settingsReady = () => (first ??= loadSettings().catch((error: unknown) => console.warn(String(error))));

const wrong = signal<string | null>(null);
/** 现在有什么用不了，大窗口底边会写出来。 */
export const problem = () => wrong();
/** 工具现在有什么用不了，写在它的工具卡最上面和自己的大窗口里；`null` 是好了。 */
export function setProblem(text: string | null): void {
  wrong.set(text);
  post("tool.problem", { text });
}

/** 屏幕下方的一句话。 */
export const toast = (text: string, failed = false) => post("ui.toast", { text, failed });
/**
 * 弹一个小窗让用户选。返回选了第几个，关掉是 `null`。
 * 只在刚装好，或用户刚运行过命令时能用。
 */
export const ask = (text: string, options: string[]) => call<number | null>("ui.ask", { text, options });
/** 收起面板。 */
export const closePanel = () => post("ui.close");
