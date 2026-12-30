// 一条自动化是什么：当什么发生，就依次做什么。这里只管写成话、现成的模板和清理网址，不碰电脑。
import { say } from "atlas-sdk";
import { filled, type Only } from "./only";

export type WhenKind = "time" | "launch" | "quit" | "front" | "display" | "power" | "battery" | "network" | "folder" | "wake" | "clipboard" | "idle" | "sound" | "unused" | "event";
export interface When {
  kind: WhenKind;
  /** 几点，`09:00`。 */
  at?: string;
  days?: "all" | "work" | "rest";
  /** 哪些应用。`unused` 里是要排除的。 */
  apps?: string[];
  /** 接上还是断开。 */
  on?: boolean;
  /** 电量百分之几。 */
  percent?: number;
  minutes?: number;
  folder?: string;
  /** 日程的哪个时候；`before` 是开始前 `minutes` 分钟。 */
  moment?: "before" | "start" | "end";
  /** 只要有别人参加的日程。 */
  guests?: boolean;
  /** 文件名、日程名字里有这些字，或者扩展名，用逗号隔开；空的是都算。 */
  match?: string;
  /** 路由器的编号，和用户起的名字。 */
  network?: string;
  networkName?: string;
  /** 声音设备的名字里有什么。 */
  device?: string;
}
export type ThenKind = "open" | "quit" | "hide" | "url" | "tool" | "shortcut" | "script" | "notify" | "wait" | "move" | "sort" | "unzip" | "clean";
export interface Then {
  kind: ThenKind;
  /** 应用编号；`{app}` 是触发它的那个。 */
  app?: string;
  /** 网址、脚本、要说的话、快捷指令的名字、目标文件夹。 */
  text?: string;
  /** 别的工具的命令，和显示用的名字。 */
  command?: string;
  title?: string;
  seconds?: number;
}
export interface Rule {
  id: string;
  name: string;
  on: boolean;
  when: When;
  /** 触发了还要全都对上才做。以前存的没有这一项，就是总是做。 */
  only?: Only[];
  then: Then[];
}
/** 触发时带来的东西。 */
export interface With {
  app?: string;
  name?: string;
  file?: string;
  text?: string;
}

export const WHENS: { value: WhenKind; title: string }[] = [
  { value: "time", title: say("到了几点", "At a time") }, { value: "event", title: say("日程开始或结束", "A calendar event starts or ends") }, { value: "launch", title: say("打开了应用", "An app opens") }, { value: "quit", title: say("退出了应用", "An app quits") },
  { value: "front", title: say("切到了应用", "An app comes to the front") }, { value: "unused", title: say("有应用很久没用", "An app sits unused") }, { value: "display", title: say("接上或拔掉显示器", "A display connects or disconnects") },
  { value: "power", title: say("插上或拔掉电源", "Power is plugged in or out") }, { value: "battery", title: say("电量低了", "The battery runs low") }, { value: "network", title: say("连上某个网络", "You join a network") },
  { value: "folder", title: say("文件夹里来了新文件", "A new file lands in a folder") }, { value: "clipboard", title: say("复制了文字", "Text is copied") }, { value: "wake", title: say("解锁或唤醒电脑", "The Mac wakes or unlocks") },
  { value: "idle", title: say("一阵子没人动", "Nobody touches the Mac") }, { value: "sound", title: say("接上耳机、音箱", "Headphones or speakers connect") },
];
export const THENS: { value: ThenKind; title: string; needs?: "app" | "file" | "text" }[] = [
  { value: "open", title: say("打开应用", "Open an app") }, { value: "quit", title: say("退出应用", "Quit an app") }, { value: "hide", title: say("隐藏应用", "Hide an app") },
  { value: "url", title: say("打开网址或文件", "Open a link or file") }, { value: "tool", title: say("运行 Atlas 里的命令", "Run an Atlas command") }, { value: "shortcut", title: say("运行快捷指令", "Run a shortcut") },
  { value: "script", title: say("运行脚本", "Run a script") }, { value: "notify", title: say("通知我", "Notify me") }, { value: "wait", title: say("等几秒", "Wait") },
  { value: "move", title: say("把文件挪到", "Move the file to"), needs: "file" }, { value: "sort", title: say("把文件按种类放进文件夹", "Sort the file into a folder by type"), needs: "file" },
  { value: "unzip", title: say("解开压缩包", "Unpack the archive"), needs: "file" }, { value: "clean", title: say("去掉网址里的追踪参数", "Remove tracking from the link"), needs: "text" },
];
/** 这种触发带来什么，后面哪些动作才用得上。 */
export const gives = (when: WhenKind): "app" | "file" | "text" | "event" | undefined =>
  when === "folder" ? "file" : when === "clipboard" ? "text" : when === "event" ? "event" : when === "launch" || when === "quit" || when === "front" || when === "unused" ? "app" : undefined;

const folderName = (path = "") => path.replace(/\/+$/, "").split("/").at(-1) || "…";
export function sayWhen(when: When, app: (id: string) => string): string {
  const names = (when.apps ?? []).map(app).join(say("、", ", ")) || "…";
  const days = when.days === "work" ? say("工作日", "Weekdays") : when.days === "rest" ? say("周末", "Weekends") : say("每天", "Every day");
  switch (when.kind) {
    case "time": return `${days} ${when.at ?? "…"}`;
    case "launch": return say(`打开 ${names}`, `${names} opens`);
    case "quit": return say(`退出 ${names}`, `${names} quits`);
    case "front": return say(`切到 ${names}`, `${names} comes to the front`);
    case "display": return when.on === false ? say("拔掉显示器", "A display is unplugged") : say("接上显示器", "A display is connected");
    case "power": return when.on === false ? say("拔掉电源", "Power is unplugged") : say("插上电源", "Power is plugged in");
    case "battery": return say(`电量低于 ${when.percent ?? 20}%`, `Battery below ${when.percent ?? 20}%`);
    case "network": return say(`连上 ${when.networkName || "…"}`, `Joining ${when.networkName || "…"}`);
    case "folder": return say(`“${folderName(when.folder)}”里来了${when.match ? `含 ${when.match} 的` : "新"}文件`, `A ${when.match ? `${when.match} ` : ""}file lands in ${folderName(when.folder)}`);
    case "clipboard": return when.match ? say(`复制了含 ${when.match} 的文字`, `Text with ${when.match} is copied`) : say("复制了文字", "Text is copied");
    case "wake": return say("解锁或唤醒电脑", "The Mac wakes or unlocks");
    case "idle": return say(`${when.minutes ?? 10} 分钟没人动`, `${when.minutes ?? 10} minutes without input`);
    case "sound": return say(`接上${when.device ? `“${when.device}”` : "耳机、音箱"}`, `${when.device || "A sound device"} connects`);
    case "event": {
      const some = when.match?.trim() ? say(`含“${when.match.trim()}”的日程`, `Events with “${when.match.trim()}”`) : when.guests ? say("有别人参加的日程", "Events with other people") : say("日程", "Events");
      return when.moment === "end" ? say(`${some}结束时`, `${some}: at the end`) : when.moment === "start" ? say(`${some}开始时`, `${some}: at the start`) : say(`${some}开始前 ${when.minutes ?? 5} 分钟`, `${some}: ${when.minutes ?? 5} min before`);
    }
    case "unused": return say(`有应用 ${when.minutes ?? 30} 分钟没用`, `An app unused for ${when.minutes ?? 30} minutes`);
  }
}
export function sayThen(then: Then, app: (id: string) => string, given: With = {}): string {
  const who = then.app === "{app}" ? given.name ?? say("那个应用", "that app") : then.app ? app(then.app) : "…";
  const text = then.text?.trim().replaceAll("{event}", given.name ?? say("日程名字", "event name")) || "…";
  switch (then.kind) {
    case "open": return say(`打开 ${who}`, `Open ${who}`);
    case "quit": return say(`退出 ${who}`, `Quit ${who}`);
    case "hide": return say(`隐藏 ${who}`, `Hide ${who}`);
    case "url": return say(`打开 ${text}`, `Open ${text}`);
    case "tool": return say(`运行“${then.title ?? "…"}”`, `Run “${then.title ?? "…"}”`);
    case "shortcut": return say(`运行快捷指令“${text}”`, `Run the shortcut “${text}”`);
    case "script": return say("运行脚本", "Run a script");
    case "notify": return say(`通知“${text}”`, `Notify “${text}”`);
    case "wait": return say(`等 ${then.seconds ?? 5} 秒`, `Wait ${then.seconds ?? 5} seconds`);
    case "move": return say(`挪到“${folderName(then.text)}”`, `Move to ${folderName(then.text)}`);
    case "sort": return say("按种类放进文件夹", "Sort by type");
    case "unzip": return say("解开压缩包", "Unpack the archive");
    case "clean": return say("去掉网址里的追踪参数", "Remove tracking from the link");
  }
}
/** 还缺什么。都填了是空的。 */
export function lacks(rule: Rule): string {
  const { when, then } = rule;
  if (when.kind === "time" && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(when.at ?? "")) return say("时间写成 09:00 这样", "Write the time like 09:00");
  if (["launch", "quit", "front"].includes(when.kind) && !when.apps?.length) return say("选一个应用", "Pick an app");
  if (when.kind === "folder" && !when.folder) return say("选一个文件夹", "Pick a folder");
  if (when.kind === "network" && !when.network) return say("连着那个网络时，按“就是现在这个”", "While on that network, press “Use this one”");
  if (!(rule.only ?? []).every(filled)) return say("有个附加条件没填完", "A condition isn’t complete");
  if (!then.length) return say("加一件要做的事", "Add something to do");
  const given = gives(when.kind);
  for (const one of then) {
    const needs = THENS.find((t) => t.value === one.kind)?.needs;
    const title = THENS.find((t) => t.value === one.kind)!.title;
    if ((needs && needs !== given) || (one.app === "{app}" && given !== "app")) return say(`“${title}”和这种触发对不上`, `“${title}” doesn’t fit this trigger`);
    if (["open", "quit", "hide"].includes(one.kind) && !one.app) return say(`“${title}”还没选应用`, `Pick an app for “${title}”`);
    if (["url", "shortcut", "script", "notify", "move"].includes(one.kind) && !one.text?.trim()) return say(`“${title}”还没填`, `“${title}” isn’t filled in`);
    if (one.kind === "tool" && !one.command) return say("还没选要运行的命令", "Pick a command to run");
  }
  return "";
}

/** 只用来跟踪你从哪来的参数。 */
const TRACKING = new Set("fbclid gclid gclsrc dclid gbraid wbraid msclkid yclid twclid ttclid igshid igsh li_fat_id mc_cid mc_eid mkt_tok _hsenc _hsmi vero_id oly_anon_id oly_enc_id wickedid s_cid ref_src ref_url srsltid spm_id_from vd_source share_source share_medium share_plat share_session_id share_tag share_from unique_k from_source from_spmid spm scm share_token xhsshare xsec_source apptime appuid shareRedId author_share".split(" "));
const tidy = (url: string): string => {
  const at = url.indexOf("?");
  if (at < 0) return url;
  const [query, ...rest] = url.slice(at + 1).split("#");
  const kept = query!.split("&").filter((part) => {
    const name = part.split("=")[0]!.toLowerCase();
    return !name.startsWith("utm_") && !TRACKING.has(name) && ![...TRACKING].some((t) => t.toLowerCase() === name);
  });
  return url.slice(0, at) + (kept.length ? `?${kept.join("&")}` : "") + (rest.length ? `#${rest.join("#")}` : "");
};
/** 文字里的每个网址都去掉追踪参数，别的字不动。 */
export const cleanLinks = (text: string) => text.replace(/https?:\/\/[^\s<>"'）】」，。]+/g, tidy);

const home = "~";
/** 现成的。加进来以后都能改。 */
export const TEMPLATES: Omit<Rule, "id" | "on">[] = [
  { name: say("退出闲置的应用", "Quit unused apps"), when: { kind: "unused", minutes: 60, apps: [] }, then: [{ kind: "quit", app: "{app}" }] },
  { name: say("整理下载文件夹", "Tidy Downloads"), when: { kind: "folder", folder: `${home}/Downloads`, match: "" }, then: [{ kind: "sort" }] },
  { name: say("清掉网址里的追踪参数", "Clean copied links"), when: { kind: "clipboard", match: "http" }, then: [{ kind: "clean" }] },
  { name: say("下载的压缩包自动解开", "Unpack downloads"), when: { kind: "folder", folder: `${home}/Downloads`, match: ".zip" }, then: [{ kind: "unzip" }] },
  { name: say("截屏归到一起", "Collect screenshots"), when: { kind: "folder", folder: `${home}/Desktop`, match: say("截屏", "Screenshot") }, then: [{ kind: "move", text: `${home}/Pictures/${say("截屏", "Screenshots")}` }] },
  { name: say("上班打开常用应用", "Start work"), when: { kind: "time", at: "09:00", days: "work" }, then: [{ kind: "open", app: "com.apple.mail" }, { kind: "open", app: "com.apple.iCal" }] },
  { name: say("下班退出工作应用", "Finish work"), when: { kind: "time", at: "18:30", days: "work" }, then: [{ kind: "quit", app: "com.apple.mail" }, { kind: "quit", app: "com.apple.iCal" }] },
  { name: say("该休息了", "Time for bed"), when: { kind: "time", at: "23:00", days: "all" }, then: [{ kind: "notify", text: say("十一点了，早点睡", "It’s 11 pm. Time to wind down") }] },
  { name: say("电量低提醒", "Low battery reminder"), when: { kind: "battery", percent: 20 }, then: [{ kind: "notify", text: say("电量不多了，找个插座", "Battery is low. Find an outlet") }] },
  { name: say("插上电源就别睡", "Stay awake on power"), when: { kind: "power", on: true }, then: [{ kind: "tool", command: "atlas.awake/plugged", title: say("插着电时别睡", "Stay awake while plugged in") }] },
  { name: say("戴上耳机放音乐", "Headphones start music"), when: { kind: "sound", device: "" }, then: [{ kind: "open", app: "com.apple.Music" }] },
  { name: say("离开就锁屏", "Lock when away"), when: { kind: "idle", minutes: 10 }, then: [{ kind: "tool", command: "atlas.syscmd/lock", title: say("锁定屏幕", "Lock screen") }] },
  { name: say("开会时关掉音乐", "No music in meetings"), when: { kind: "launch", apps: ["us.zoom.xos"] }, then: [{ kind: "quit", app: "com.apple.Music" }] },
  { name: say("会一开始就关掉音乐", "Music off when a meeting starts"), when: { kind: "event", moment: "start", guests: true }, then: [{ kind: "quit", app: "com.apple.Music" }] },
  { name: say("接上显示器打开工作应用", "Docked at the desk"), when: { kind: "display", on: true }, then: [{ kind: "open", app: "com.apple.mail" }] },
];
