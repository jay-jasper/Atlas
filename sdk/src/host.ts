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
  if (code === "gone" && detail === "app") return say("这个应用退出了", "That app quit");
  if (code === "gone" && detail === "window") return say("这个窗口关掉了", "That window is closed");
  if (code === "gone" && detail === "shortcut") return say("这个快捷键关掉了", "This shortcut is turned off");
  if (code === "gone" && detail === "icon") return say("这个图标不在了", "That icon is gone");
  const sound = ofSound(code, detail);
  if (sound) return sound;
  if (code === "gone") return name ? say(`“${name}”已经不在了`, `“${name}” is no longer there`) : say("已经不在了", "It’s no longer there");
  if (code === "limit" && detail === "time") return say("等太久了，停掉了", "It took too long and was stopped");
  if (code === "limit" && detail === "code") return say("内容太长，二维码放不下", "Too long for a QR code");
  if (code === "limit") return detail === "disk" ? say("磁盘满了", "The disk is full") : say("太大了，处理不了", "It’s too large");
  if (code === "unsupported") return say("这台电脑上用不了", "Not available on this computer");
  if (code === "denied" && detail === "system") return say("系统没让 Atlas 用这个文件夹。到“系统设置 › 隐私与安全性 › 文件与文件夹”里打开", "macOS isn’t letting Atlas use this folder. Turn it on in System Settings › Privacy & Security › Files & Folders");
  if (code === "denied" && detail === "process") return say("这是别的用户或系统的程序，不能结束", "This program belongs to another user or the system");
  if (code === "denied" && detail === "automation") return say("系统没让 Atlas 控制这个应用。到“系统设置 › 隐私与安全性 › 自动化”里打开", "macOS isn’t letting Atlas control that app. Turn it on in System Settings › Privacy & Security › Automation");
  if (code === "denied" && detail === "log") return say("系统日志读不了，看不到谁在用。只有管理员账号能读", "Can’t read the system log, so usage can’t be seen. Only admin accounts can");
  if (code === "denied" && detail === "files.scan") return say("没有允许它看文件夹有多大。在 Atlas 里这个工具的“权限”中能打开", "It isn’t allowed to see folder sizes. Turn that on under this tool’s permissions in Atlas");
  if (code === "denied" && detail.startsWith("files")) return say("没有权限用这个文件夹", "Not allowed to use this folder");
  if (code === "denied" && detail === "appManagement") return say("系统不让动。到“系统设置 › 隐私与安全性 › App 管理”里允许 Atlas，再试一次", "macOS blocked it. Allow Atlas in System Settings › Privacy & Security › App Management, then try again");
  if (code === "denied" && detail.startsWith("apps.")) return say("你没有允许这个工具这么做。到 Atlas 的“工具”页可以改", "You haven’t allowed this tool to do that. You can change it on the Tools page in Atlas");
  if (code === "denied" && detail === "now") return say("要先用一下这个工具才能做，再点一次", "Use this tool first, then try again")
  if (code === "denied" && detail === "app") return say("有一项不在能动的地方", "One of the items must not be touched");
  if (code === "system" && detail === "accessibility") return say("还没有权限。到“系统设置 › 隐私与安全性 › 辅助功能”里允许 Atlas，再打开一次", "Not allowed yet. Allow Atlas in System Settings › Privacy & Security › Accessibility, then open this again");
  if (code === "system" && detail === "camera") return say("系统没让 Atlas 用摄像头。到“系统设置 › 隐私与安全性 › 摄像头”里打开", "macOS isn’t letting Atlas use the camera. Turn it on in System Settings › Privacy & Security › Camera");
  if (code === "system" && detail === "disk") return say("系统没让 Atlas 读。到“系统设置 › 隐私与安全性 › 完全磁盘访问权限”里打开", "macOS isn’t letting Atlas read this. Turn it on in System Settings › Privacy & Security › Full Disk Access");
  if (code === "system" && detail === "screen") return say("系统没让 Atlas 录制屏幕。到“系统设置 › 隐私与安全性 › 录屏与系统录音”里打开，再重新打开 Atlas", "macOS isn’t letting Atlas record the screen. Turn it on in System Settings › Privacy & Security › Screen & System Audio Recording, then reopen Atlas");
  if (code !== "failed") return undefined;
  if (detail.startsWith("env ")) return ofEnv(detail);
  const app = ofApp(detail);
  if (app) return app;
  const place = ofSystem(detail) ?? ofInput(detail);
  if (place) return place;
  if (detail === "notImage") return say("这不是能打开的图片", "This image can’t be opened");
  if (detail === "noSubject") return say("图上没有找到主体", "No subject found in the image");
  if (detail === "intoItself") return say("不能把文件夹移进它自己里面", "A folder can’t be moved into itself");
  if (detail === "touched") return say("看过以后它变过，没有动", "It changed since the scan, so it was left alone");
  if (detail === "tied") return say("它在别处还有一个名字，移走腾不出空间", "It has another name elsewhere, so moving it frees nothing");
  if (detail === "lastCopy") return say("没有另一份一模一样的留着，没有动", "No identical copy would be left, so it was left alone");
  if (detail === "notFolder") return say("要选一个文件夹", "Choose a folder");
  if (detail === "appsPlace") return say("这里放的是系统和应用的东西，移走会出问题。选一个你自己放文件的文件夹", "This is where the system and apps keep their files, and moving them breaks things. Choose a folder with your own files");
  if (detail === "readOnly") return say("这里只能读，不能写", "This place is read-only");
  if (/^line \d+$/.test(detail)) return say(`第 ${detail.slice(5)} 行读不懂`, `Can’t read line ${detail.slice(5)}`);
  if (detail.startsWith("menuItem")) return say("这一项菜单写得不对，没有放", "That menu item isn’t valid, so nothing was added");
  if (detail === "terminal.pane") return say("它在 tmux 里，但找不到是哪一格，没有跳", "It’s in tmux, but its pane couldn’t be found, so nothing was switched");
  if (detail.startsWith("terminal.detached ")) return say(`它在 tmux 的“${detail.slice(18)}”里，现在没有窗口连着。在终端里运行 tmux attach -t ${detail.slice(18)}`, `It’s in the tmux session “${detail.slice(18)}”, which no window is attached to. Run tmux attach -t ${detail.slice(18)} in a terminal`);
  if (detail === "terminal.background") return say("它在后台运行，没有自己的窗口", "It’s running in the background without its own window");
  if (detail === "terminal.unknown") return say("找不到它在哪个窗口，可能在远程或别的终端工具里", "Couldn’t find its window. It may be on another machine or inside another terminal tool");
  if (detail === "notText") return say("这不是文字文件", "This isn’t a text file");
  if (detail === "changed") return say("刚被改过，再看一眼再运行", "It just changed. Review it before running");
  if (detail === "changedFile") return say("文件刚刚被改过，再试一次", "The file just changed. Try again");
  if (detail === "notJson") return say("这个文件看不懂，没敢动", "This file couldn’t be read, so it was left alone");
  if (detail === "link") return say("这个网址打不开", "This link can’t be opened");
  if (detail === "noRunner") return say("不知道用什么跑它。第一行写上 #!/bin/zsh 这样的", "Don’t know how to run it. Start the file with a line like #!/bin/zsh");
  if (detail === "firstLine") return say("第一行写得不对", "The first line is malformed");
  if (detail === "canceled") return say("已取消，什么都没改", "Canceled. Nothing was changed");
  if (detail === "notApplied") return say("系统没有照着改。看看是不是有别的软件在管它", "The system didn’t apply the change. Another app may be managing it");
  if (detail === "offline") return say("现在没有连上网络", "You’re not connected to a network");
  if (detail === "pac") return say("PAC 网址写得不对", "The PAC address isn’t valid");
  if (detail === "hostsEnd") return say("Hosts 里 Atlas 那段的结尾不见了。手动看一下 hosts 文件", "The end of the Atlas section in the hosts file is missing. Check the file by hand");
  if (detail === "notPlaying") return say("现在没有在播放", "Nothing is playing");
  if (detail === "noCamera") return say("没有找到摄像头", "No camera found");
  if (detail.startsWith("cameraBusy ")) return say(`“${detail.slice(11)}”现在用不了。可能被别的应用占着，或者合上了盖子`, `“${detail.slice(11)}” isn’t available. Another app may be using it, or the lid is closed`);
  if (detail === "awake") return say("系统没答应保持唤醒", "The system refused to stay awake");
  if (detail === "links.kept") return say("没有换。系统问的时候要选“使用”", "Not changed. Choose “Use” when macOS asks");
  if (detail === "links.register") return say("系统没登记上", "macOS couldn’t register it");
  if (detail === "links.none") return say("找不到原来的浏览器", "Couldn’t find your previous browser");
  if (detail.startsWith("quiet ")) return say(`${detail.slice(6)}没反应，等它缓过来再试`, `${detail.slice(6)} isn’t responding. Try again in a moment`);
  if (detail.startsWith("cantSwitch ")) return say(`系统没让 Atlas 切到 ${detail.slice(11)}`, `macOS didn’t let Atlas switch to ${detail.slice(11)}`);
  if (detail === "elsewhere") return say("它在别的桌面，先切过去再关", "It’s on another desktop. Switch to it first");
  if (detail === "menuChanged") return say("菜单变了，再搜一次", "The menu changed. Search again");
  if (detail === "cantPress") return say("这一条现在点不了", "This item can’t be clicked right now");
  if (detail === "shelf") return say("架子上次的内容读不出来，没敢动原来的", "Couldn’t read what was on the shelf. The saved list was left alone");
  if (detail === "replaced") return say("另一个工具接着用了", "Another tool took over");
  if (detail === "share.address") return say("这个地址开不了，换一个试试", "Couldn’t open that address. Try another one");
  if (detail === "share.offline") return say("这台电脑现在没连网络。连上和手机一样的 Wi-Fi 再试", "This computer isn’t on a network. Join the same Wi-Fi as your phone and try again");
  if (detail === "stopped") return say("停下了", "Stopped");
  if (detail === "restarted" || detail === "broken") return say("做到一半断了，再试一次", "It was interrupted. Try again");
  return undefined;
}

/** 只有 Windows 上会有的，和在那边要去别处打开的。 */
function ofWindows(code: string, detail: string): string | undefined {
  const [what = "", codec = ""] = detail.split(" ");
  switch (`${code}:${what}`) {
    case "system:camera": return say("系统没让 Atlas 用摄像头。到“设置 › 隐私和安全性 › 相机”里打开", "Windows isn’t letting Atlas use the camera. Turn it on in Settings › Privacy & security › Camera");
    case "system:microphone": return say("系统没让 Atlas 用麦克风。到“设置 › 隐私和安全性 › 麦克风”里打开", "Windows isn’t letting Atlas use the microphone. Turn it on in Settings › Privacy & security › Microphone");
    case "denied:system": return say("系统没让 Atlas 动这里。可能要管理员权限，或者被“Windows 安全中心”的文件夹保护拦下了", "Windows isn’t letting Atlas change this. It may need an administrator, or folder protection in Windows Security may be blocking it");
    case "failed:lock": return say("没能锁屏", "Couldn’t lock the screen");
    case "unsupported:webview2": return say("要先装 Microsoft Edge WebView2 运行库", "Install the Microsoft Edge WebView2 Runtime first");
    case "failed:links.choose": return say("没有换。在设置的“默认应用”里选好浏览器，再试一次", "Not changed. Choose the browser under Default apps in Settings, then try again");
    case "failed:uninstall.left": return say("它的卸载程序关了，应用还在", "Its uninstaller closed, but the app is still installed");
    case "failed:uninstall.none": return say("它没有登记怎么卸载。到设置的“安装的应用”里看看", "It has no uninstaller on record. Check Installed apps in Settings");
    case "failed:needsCodec": return codec === "Media" ? say("这台电脑没有装媒体功能包。到设置的“可选功能”里加上再试", "The Media Feature Pack isn’t installed on this PC. Add it under Optional features in Settings, then try again") : say(`这台电脑少了打开或写出${codec ? ` ${codec} ` : "这种格式"}的组件。到微软商店装上对应的扩展再试`, `This PC is missing the component for ${codec || "this format"}. Install the matching extension from the Microsoft Store, then try again`);
    case "failed:ocr.none": return say("系统没装文字识别。到“设置 › 时间和语言 › 语言”给你的语言加上“光学字符识别”", "Text recognition isn’t installed. Add optical character recognition for your language in Settings › Time & language › Language");
    case "failed:playerRefused": return say("正在播放的应用不支持这个操作", "The app that’s playing doesn’t support this");
    case "failed:desktop": return say("没能放到桌面图标后面", "Couldn’t place it behind the desktop icons");
    case "failed:capture": return say("没有拍到屏幕", "Couldn’t capture the screen");
    case "failed:hook": return say("系统没让 Atlas 听键盘和鼠标，可能被安全软件拦住了", "Windows didn’t let Atlas listen to the keyboard and mouse. Security software may be blocking it");
    case "unsupported:audio.louder": return say("Windows 上不能调得比原来更响", "Windows can’t make an app louder than its original volume");
    case "unsupported:audio.device": return say("Windows 上不能让单个应用换设备", "Windows can’t send one app to another device");
    case "unsupported:media.pack": return say("这台电脑没有装媒体功能包。到设置的“可选功能”里加上再试", "The Media Feature Pack isn’t installed on this PC. Add it under Optional features in Settings, then try again");
    case "unsupported:speech.voice": return say("没有装这种语言的声音。到设置的“语音”里添加", "No voice for this language is installed. Add one under Speech in Settings");
    case "unsupported:windows": return say(`要 Windows ${detail.slice(8)} 或更新的系统`, `Needs Windows ${detail.slice(8)} or later`);
    case "gone:speaker": return say("没有找到能出声的设备", "No sound output found");
    case "failed:sound.listen": return say("听不到这个声音，可能正被别的应用独占", "Couldn’t listen to this sound. Another app may have exclusive use of it");
    case "failed:atlas-menu": return say("Atlas 少了一个文件，重新安装一次", "Atlas is missing a file. Reinstall it");
    case "failed:keyboard": return say("听不到键盘", "Couldn’t listen to the keyboard");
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
        return say(`解开要 ${size}，磁盘不够`, `It needs ${size} and the disk doesn’t have that much`);
      }
      case "bomb": return say("解出来大得不正常，可能是故意做来塞满磁盘的，没有解", "It unpacks to an absurd size and may be made to fill your disk, so it wasn’t extracted");
      case "mark": return say("水印太大", "The watermark is too large");
      case "page": return say("这一页太大", "This page is too large");
    }
    return undefined;
  }
  if (code !== "failed") return undefined;
  switch (what) {
    case "said": return rest;
    case "notWritten": return say("没有写成，看看磁盘是不是满了", "Couldn’t write it. Check that the disk isn’t full");
    case "imageKind": return say("系统写不了这种格式，先换成别的", "macOS can’t write this format. Convert it first");
    case "notSmallEnough": return say("压不到这么小", "Can’t get it that small");
    case "markText": return say("先写水印的字", "Enter the watermark text first");
    case "notPDF": return say("不是能打开的 PDF", "Not a PDF that can be opened");
    case "locked": return say("这个 PDF 有密码，要先填", "This PDF has a password. Enter it first");
    case "password": return say("密码不对", "Wrong password");
    case "pageNumbers": return say(`页码写成 1-3, 5, 8- 这样，一共 ${rest} 页`, `Write pages like 1-3, 5, 8-. There are ${rest}`);
    case "page": return say(`第 ${rest} 页读不出来`, `Couldn’t read page ${rest}`);
    case "newPassword": return say("先写新密码", "Enter a new password first");
    case "plainPassword": return say("密码只能用英文字母、数字和符号", "Use only English letters, digits and symbols in the password");
    case "notLocked": return say("密码没有加上，没有存", "The password didn’t take, so nothing was saved");
    case "stillLocked": return say("密码没有去掉", "The password is still there");
    case "noPicture": return say("里面没有画面", "There’s no video in it");
    case "noSound": return say("里面没有声音", "There’s no sound in it");
    case "tooLong": return say(`时长 ${rest} 秒，压不到这么小`, `At ${rest} seconds long, it can’t get that small`);
    case "gifTooBig": return say("压不到这么小。剪短一点，或者降低帧率", "Can’t get it that small. Trim it or lower the frame rate");
    case "crop": return say("裁剪的范围不对", "The crop area isn’t valid");
    case "unreadable": return say("读到一半断了，文件可能坏了", "Reading stopped halfway. The file may be damaged");
    case "unfinished": return say("去噪没做完", "Noise removal didn’t finish");
    case "badLetter": return say("里面有不能用的字符", "It contains a character that can’t be used");
    case "notArchive": return say("不是能打开的压缩包", "Not an archive that can be opened");
    case "archiveLocked": return say("系统自带的解压不支持这种加密（加密的 7z 和 RAR）", "The system’s own extractor can’t open this kind of encryption (encrypted 7z and RAR)");
    case "archiveDamaged": return say(`压缩包不完整或者坏了：${rest}`, `The archive is incomplete or damaged: ${rest}`);
    case "archiveOther": return rest || say("压缩包出错了，没有说原因", "Something went wrong with the archive");
    case "archiveEmpty": return say("里面没有能解出来的文件", "There’s nothing to extract");
    case "zipOnly": return say("只有 zip 能加密码", "Only zip can have a password");
    case "cantRead": return say(`读不了 ${rest}`, `Can’t read ${rest}`);
  }
  return undefined;
}

/** 日历、提醒事项，和量电脑的。 */
function ofDays(code: string, detail: string): string | undefined {
  if (detail.startsWith("calendar.save ")) return say(`没有存上：${detail.slice(14)}`, `Couldn’t save: ${detail.slice(14)}`);
  switch (`${code}:${detail}`) {
    case "system:calendar": return say("系统没让 Atlas 读日历。到“系统设置 › 隐私与安全性 › 日历”里打开", "macOS isn’t letting Atlas read your calendars. Turn it on in System Settings › Privacy & Security › Calendars");
    case "system:reminders": return say("系统没让 Atlas 用提醒事项。到“系统设置 › 隐私与安全性 › 提醒事项”里打开", "macOS isn’t letting Atlas use Reminders. Turn it on in System Settings › Privacy & Security › Reminders");
    case "denied:calendar.read": case "denied:calendar.write": return say("你没有允许这个工具用日历。到 Atlas 的“工具”页可以改", "You haven’t allowed this tool to use your calendars. You can change it on the Tools page in Atlas");
    case "denied:reminders.read": case "denied:reminders.write": return say("你没有允许这个工具用提醒事项。到 Atlas 的“工具”页可以改", "You haven’t allowed this tool to use Reminders. You can change it on the Tools page in Atlas");
    case "denied:calendar.locked": return say("那份日历改不了", "That calendar can’t be changed");
    case "gone:calendar.event": return say("这个日程已经不在了", "That event is gone");
    case "gone:calendar.undo": return say("这一步撤销不了了", "That can’t be undone any more");
    case "gone:calendar.link": return say("这个日程里没有会议链接", "That event has no meeting link");
    case "gone:reminders.item": return say("提醒事项里已经没有这一条了", "It’s no longer in Reminders");
    case "failed:calendar.none": return say("没有能写的日历", "No calendar can be written to");
    case "failed:calendar.pattern": return say("它重复的日子定得比较细，换到另一天只能改这一次", "Its repeat pattern is too specific to move. Change only this one");
    case "failed:calendar.app": return say("“日历”没有打开", "Calendar didn’t open");
    case "failed:calendar.dates": return say("日子写得不对", "Those dates aren’t valid");
    case "limit:calendar": return say("一次最多看四年", "You can look at four years at most");
    case "limit:every": return say("最快一秒一次", "Once a second at most");
    case "denied:system.read": return say("你没有允许这个工具看电脑的状态。到 Atlas 的“工具”页可以改", "You haven’t allowed this tool to see how your Mac is doing. You can change it on the Tools page in Atlas");
    case "denied:processes.end": return say("你没有允许这个工具结束别的程序。到 Atlas 的“工具”页可以改", "You haven’t allowed this tool to end other programs. You can change it on the Tools page in Atlas");
    case "denied:process.guarded": return say("这是系统或 Atlas 自己的，不能动", "This belongs to macOS or Atlas, so it’s left alone");
    case "failed:nettop": return say("系统自带的 nettop 停了", "The system’s nettop stopped");
    case "failed:speed": return say("没测成。看看网通不通，过一会儿再试", "The test didn’t finish. Check the connection and try again");
  }
  return undefined;
}
/** 上网和密钥。 */
function ofNet(code: string, detail: string): string | undefined {
  switch (`${code}:${detail}`) {
    case "failed:address": return say("网址不对", "The address isn’t valid");
    case "denied:address": return say("还没有允许连这个地址", "Connecting to this address hasn’t been allowed yet");
    case "denied:near": return say("这个地址在你的电脑或局域网里，没有允许连它", "This address is on your computer or local network, which isn’t allowed");
    case "failed:connect": return say("连不上。看看网络，或者网址对不对", "Couldn’t connect. Check your network and the address");
    case "failed:timeout": return say("等太久了，对方没有回应", "The server took too long to answer");
    case "failed:cut": return say("传到一半断了", "The connection dropped partway");
    case "failed:redirects": return say("对方一直在跳转", "The site keeps redirecting");
    case "failed:moved": return say("对方换了网址，填新的那个", "The server has moved. Enter its new address");
    case "failed:header": return say("请求头里有不能用的字", "A header has characters that aren’t allowed");
    case "gone:secret": return say("还没有填密钥", "No key has been entered yet");
    case "denied:secret": return say("地址换过了，密钥要重新填", "The address has changed, so enter the key again");
    case "denied:network.any": return say("没有允许它上网。到 Atlas 的“工具”页里打开", "It isn’t allowed to go online. Turn this on in Atlas, under Tools");
    case "limit:secret": return say("密钥是空的，或者太长", "The key is empty or too long");
  }
  return undefined;
}

/** 听声音、识别、翻译。`detail` 后面可能带设备的名字，或者系统说的原因。 */
function ofSound(code: string, detail: string): string | undefined {
  const [what = "", ...rest] = detail.split(" ");
  const name = rest.join(" ");
  switch (`${code}:${what}`) {
    case "system:microphone": return say("系统没让 Atlas 用麦克风。到“系统设置 › 隐私与安全性 › 麦克风”里打开", "macOS isn’t letting Atlas use the microphone. Turn it on in System Settings › Privacy & Security › Microphone");
    case "system:audio": return say("系统没让 Atlas 听电脑的声音。到“系统设置 › 隐私与安全性 › 录屏与系统录音”里打开", "macOS isn’t letting Atlas hear system audio. Turn it on in System Settings › Privacy & Security › Screen & System Audio Recording");
    case "system:speech": return say("系统没让 Atlas 识别语音。到“系统设置 › 隐私与安全性 › 语音识别”里打开", "macOS isn’t letting Atlas recognize speech. Turn it on in System Settings › Privacy & Security › Speech Recognition");
    case "denied:microphone": return say("你没有允许这个工具用麦克风。到 Atlas 的“工具”页可以改", "You haven’t allowed this tool to use the microphone. You can change it on the Tools page in Atlas");
    case "denied:audio.system": return say("你没有允许这个工具听电脑的声音。到 Atlas 的“工具”页可以改", "You haven’t allowed this tool to hear system audio. You can change it on the Tools page in Atlas");
    case "denied:audio.mix": return say("你没有允许这个工具调别的应用的音量。到 Atlas 的“工具”页可以改", "You haven’t allowed this tool to change other apps’ volume. You can change it on the Tools page in Atlas");
    case "unsupported:macos": return say(`要 macOS ${name} 或更新的系统`, `Needs macOS ${name} or later`);
    case "gone:microphone": return say("没有找到麦克风", "No microphone found");
    case "gone:audio.app": return say("这个应用现在没有声音。先让它播放，再试一次", "That app isn’t playing anything. Start playback, then try again");
    case "failed:microphone": return say(`“${name}”打不开，可能正被别的应用占着`, `Couldn’t open “${name}”. Another app may be using it`);
    case "unsupported:speech.language": return say("系统听不懂这种语言", "macOS can’t transcribe this language");
    case "failed:speech.download": return say(`语言包没有下载成：${name}`, `Couldn’t download the language: ${name}`);
    case "failed:sound.open": return say("打不开这种文件。先转成 MP4、M4A、MP3 或 WAV", "Can’t open this kind of file. Convert it to MP4, M4A, MP3 or WAV first");
    case "failed:sound.none": return say("里面没有声音", "There’s no sound in it");
    case "failed:speech.secret": return say("正在输密码，先不听", "A password field is active, so dictation is off");
    case "failed:sound.silent": return say("没有听到说话", "No speech found");
    case "unsupported:translate.old": return say("系统自带的翻译要 macOS 15 以上", "The built-in translator needs macOS 15 or later");
    case "unsupported:translate.pair": return say("系统不会翻这两种语言", "macOS can’t translate between these languages");
    case "failed:translate.unknown": return say("认不出这是什么语言", "Can’t tell which language this is");
    case "failed:translate.same": return say("原文已经是这种语言了", "It’s already in that language");
    case "failed:translate.download": return say("要先下载语言包，下好以后不联网也能翻", "This needs a one-time language download. After that it works offline");
    case "failed:translate.canceled": return say("语言包没有下载", "The languages weren’t downloaded");
  }
  return undefined;
}

/** 改环境变量没成的。后面可能带启动文件的名字。 */
function ofEnv(detail: string): string | undefined {
  const [, what = "", ...rest] = detail.split(" ");
  const name = rest.join(" ");
  return ({
    name: say("名字只能用字母、数字和下划线，不能用数字开头", "Names use letters, digits and underscores, and can’t start with a digit"),
    path: say("PATH 要一条一条改", "Edit PATH one folder at a time"),
    value: say("值里有不能用的字符", "The value contains a character that can’t be used"),
    folder: say("要写完整的文件夹位置，不能带冒号和分号", "Write a full folder path without colons or semicolons"),
    encoding: say(`${name} 不是 UTF-8 编码，没敢动`, `${name} isn’t UTF-8, so it was left alone`),
    end: say(`${name} 里 Atlas 那段的结尾不见了，没敢动`, `The end of the Atlas section in ${name} is missing, so it was left alone`),
    odd: say(`${name} 里 Atlas 那段被改过，看不懂了，没敢动`, `The Atlas section in ${name} was edited and can’t be read, so it was left alone`),
    shell: say("终端的启动文件跑不完，读不到变量。先在终端里看看有没有报错", "Your shell’s startup files didn’t finish, so variables can’t be read. Check for errors in Terminal"),
    machine: say("这是整台电脑共用的，要管理员在系统设置里改", "This belongs to the whole PC. An administrator can change it in Settings"),
  } as Record<string, string>)[what];
}
/** 开关、系统设置、改名没成的。`detail` 是代号，后面可能带名字。 */
function ofSystem(detail: string): string | undefined {
  const [what = "", ...rest] = detail.split(" ");
  const name = rest.join(" ");
  switch (what) {
    case "switchUnread": return say(`读不到“${name}”现在的状态`, `Can’t read the current state of ${name}`);
    case "switchStuck": return say(`“${name}”没有变`, `${name} didn’t change`);
    case "lock": return say("这个系统版本锁不了屏", "Locking isn’t available on this version of macOS");
    case "noScreenSaver": return say("还没有选屏幕保护程序。到“设置 › 个性化 › 锁屏界面”里选一个", "No screen saver is chosen. Pick one in Settings › Personalization › Lock screen");
    case "pages": return say("读不到系统设置的清单", "Couldn’t read the list of settings pages");
    case "page": return say("打不开这一页", "Couldn’t open that page");
    case "taken": return say(`已经有 ${name}，什么都没有改`, `${name} already exists. Nothing was renamed`);
    case "badName": return say(`“${name}”不能用作名字，什么都没有改`, `“${name}” can’t be used as a name. Nothing was renamed`);
    case "nothingToUndo": return say("没有能撤销的", "Nothing to undo");
  }
  return undefined;
}
/** 键盘、鼠标没改成的。 */
function ofInput(detail: string): string | undefined {
  switch (detail) {
    case "karabiner": return say("Karabiner 正在改键，这里先不改，免得打架", "Karabiner is already remapping keys, so this stays off to avoid a fight");
    case "capsTaken": return say("大写锁定已经被别的软件改成别的键了，先在那边关掉", "Another app already remaps Caps Lock. Turn it off there first");
    case "shortcutOff": return say("系统里这个快捷键关着。在“系统设置 › 键盘 › 键盘快捷键 › 调度中心”里打开再试", "That shortcut is off. Turn it on in System Settings › Keyboard › Keyboard Shortcuts › Mission Control, then try again");
    case "notNoted": return say("记不下原来的样子，怕改不回来，没有改", "Couldn’t save the original setting, so nothing was changed");
    case "fnUnread": return say("读不到功能键的设置", "Couldn’t read the function key setting");
    case "fnRefused": return say("系统没有答应改", "macOS refused the change");
    case "locked": return say("已经锁着了", "It’s already locked");
  }
  return undefined;
}
/** 装应用、卸应用没成的，和下载没成的。`detail` 是代号，后面可能带应用的名字和版本。 */
function ofApp(detail: string): string | undefined {
  const [what = "", ...rest] = detail.split(" ");
  const name = rest.join(" ");
  const [plain, old] = [rest.slice(0, -1).join(" "), rest.at(-1) ?? ""];
  const unsafe = (zh: string, en: string) => say(`没有装：${zh}。来源可靠的话，你可以自己从安装包里拖进去`, `Not installed: ${en}. If you trust it, you can drag the app out of the disk image yourself`);
  switch (what) {
    case "history": return say("以前的卸载记录读不出来，先停下，免得把它盖掉", "Your uninstall history couldn’t be read. Stopping here so it isn’t overwritten");
    case "homebrew": return say("它可能是 Homebrew 装的，要用 Homebrew 卸", "Homebrew may have installed this, so uninstall it with Homebrew");
    case "open": return say(`“${name}”还开着，可能在等你保存。先退出它再卸`, `“${name}” is still open and may be waiting for you to save. Quit it first`);
    case "refused": return say("系统不让动", "macOS blocked it");
    case "unread": return unsafe("读不到它的签名", "its signature can’t be read");
    case "unsigned": return unsafe("它没有签名，看不出是谁做的", "it isn’t signed, so there’s no telling who made it");
    case "notApple": return unsafe("它不是用苹果认可的证书签名的", "it isn’t signed with a certificate Apple recognizes");
    case "tampered": return unsafe("它的签名坏了，可能被改过", "its signature is broken, so it may have been changed");
    case "notNotarized": return unsafe("macOS 没有认可它，可能没有经过苹果公证", "macOS doesn’t accept it. It may not be notarized by Apple");
    case "image": return say("打不开这个安装包。它可能坏了、有密码，或者要先同意许可协议，双击它看看", "Couldn’t open this disk image. It may be damaged, locked, or need you to accept a license first. Double-click it to see");
    case "incomplete": return say("这个应用不完整", "This app is incomplete");
    case "copy": return say("没有装：抄过来以后对不上", "Not installed: the copy doesn’t match");
    case "mark": return say("没有装：记不下它是从网上下载的", "Not installed: couldn’t keep its download mark");
    case "otherApp": return say(`没有装：“应用程序”里有一个同名的 ${name}，但不是同一个应用`, `Not installed: there’s a different app called ${name} in Applications`);
    case "otherDeveloper": return say(`没有装：已经装着的 ${name} 是别的开发者签名的。确定要换的话，自己拖进去`, `Not installed: the ${name} you have is signed by a different developer. If you’re sure, drag the new one over yourself`);
    case "older": return say(`没有装：已经装着更新的 ${plain} ${old}`, `Not installed: you already have a newer ${plain}, ${old}`);
    case "same": return say(`${plain} ${old} 已经装好了，和安装包里的一样`, `${plain} ${old} is already installed. It’s the same version`);
    case "running": return say(`${name} 正开着。退出它再装`, `${name} is running. Quit it, then try again`);
    case "status": return say(`对方没给，说的是 ${name}`, `The server refused with ${name}`);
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
