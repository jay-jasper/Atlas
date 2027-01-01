// Atlas 只说代号，这里写成给用户看的话。
import { type Inner, type Leftover, type Leftovers, say } from "atlas-sdk";
import { platform } from "nsh";
import type { Update } from "./list";

/** 两边真的不一样的才看它：Windows 上应用由自带的卸载程序卸，放不回去；留下的东西里有注册表项；新版本问 winget。 */
export const windows = platform.os === "windows";
/** 在文件夹里找得到的。注册表项、商店应用、没登记位置的应用只能复制位置。 */
export const isFile = (path: string) => !windows || /^[a-z]:\\/i.test(path);
const isRegistry = (path: string) => windows && /^HK(CU|LM)\\/.test(path);
export const storeName = () => (windows ? say("微软商店", "Microsoft Store") : "App Store");

const WHAT: Record<Leftover["what"], () => string> = {
  app: () => say("应用", "App"),
  data: () => say("数据", "Data"),
  cache: () => say("缓存", "Cache"),
  logs: () => say("日志", "Logs"),
  settings: () => say("设置", "Settings"),
  scripts: () => say("脚本", "Scripts"),
  web: () => say("网页数据", "Web data"),
  window: () => say("窗口状态", "Window state"),
  login: () => say("登录时启动", "Starts at login"),
  helper: () => say("后台程序", "Background helper"),
};
/** `itself` 是应用自己；Windows 上装它的文件夹和快捷方式也算应用的一部分。 */
export function whatOf(item: Leftover, itself: boolean): string {
  if (windows && item.what === "app" && !itself) return /\.lnk$/i.test(item.path) ? say("快捷方式", "Shortcut") : say("安装文件夹", "Installation folder");
  return isRegistry(item.path) ? say(`${WHAT[item.what]()}（注册表）`, `${WHAT[item.what]()} (registry)`) : WHAT[item.what]();
}

const INNER: Record<Inner, () => string> = {
  extension: () => say("扩展", "extension"),
  login: () => say("登录项", "login item"),
  helper: () => say("辅助程序", "helper"),
  background: () => say("后台程序", "background helper"),
};
/** 凭什么说是它的。 */
export function proofOf({ proof, sort }: Leftover): string {
  switch (proof.kind) {
    case "app": return sort === "maybe" ? say("其中可能还有其他文件，请先确认", "It may hold other files too, so check it first") : "";
    case "id": return say("名称与应用编号一致", "Its name matches the app ID exactly");
    case "idIn": return say("名称中包含应用编号", "Its name contains the app ID");
    case "name": return say("仅名称相同，请先确认是否属于此应用", "Only the name matches, so check it first");
    case "starts": return say("用于启动此应用", "It launches this app");
    case "signature": return say("应用签名中列出了这个文件夹", "Listed in the app’s own signature");
    case "list": return say("Homebrew 清单中注明属于此应用", "Homebrew’s list says it belongs to this app");
    case "copy": return say("此应用安装了两份，另一份仍在使用", "You have two copies of this app, and the other one still uses it");
    case "group": return say(`“${proof.by}”也在使用`, `“${proof.by}” uses it too`);
    case "listShared": return say(`Homebrew 清单中注明“${proof.by}”也在使用`, `Homebrew’s list says “${proof.by}” uses it too`);
    case "inner": return say(`与应用内的${INNER[proof.inner]()}编号相同`, `Same ID as a ${INNER[proof.inner]()} inside the app`);
    case "sameInner": return say(`“${proof.by}”中也有相同的${INNER[proof.inner]()}`, `“${proof.by}” contains the same ${INNER[proof.inner]()}`);
  }
}
const DEAR: Record<NonNullable<Leftover["dear"]>, () => string> = {
  games: () => say("可能有游戏和存档", "may hold games and saves"),
  machines: () => say("可能有虚拟机", "may hold virtual machines"),
  models: () => say("可能有下载的模型", "may hold downloaded models"),
  browser: () => say("包含浏览器的书签、密码和历史记录", "holds browser bookmarks, passwords and history"),
};
export const dearOf = (item: Leftover) => item.dear && DEAR[item.dear]();

const UNSURE: Record<NonNullable<NonNullable<Leftovers["brew"]>["why"]>, () => string> = {
  room: () => say("应用位于 Homebrew 的文件夹中，但无法识别名称", "It’s in Homebrew’s folder, but its name couldn’t be recognized"),
  many: () => say("Homebrew 中有多条记录都指向此应用", "Several Homebrew records claim this app"),
  sameName: () => say("Homebrew 中有同名记录，但无法确认是否为此应用", "Homebrew has a record with the same name, but it may not be this copy"),
  unreadable: () => say("这台 Mac 已安装 Homebrew，但无法读取其记录", "Homebrew is on this Mac, but its records couldn’t be read"),
};
/** 为什么查不清是不是 Homebrew 装的。 */
export const unsureOf = (why: keyof typeof UNSURE) => UNSURE[why]();

const FROM: Record<NonNullable<Update["from"]>, () => string> = {
  store: storeName,
  feed: () => say("应用自带的更新源", "The app’s own update feed"),
  github: () => "GitHub",
  site: () => say("应用自带的更新地址", "The app’s own update address"),
  homebrew: () => "Homebrew",
  winget: () => "winget",
  brew: () => say("Homebrew（以上次更新的清单为准）", "Homebrew, as of its last update"),
};
export const fromOf = (update: Update) => (update.from ? FROM[update.from]() : "");
