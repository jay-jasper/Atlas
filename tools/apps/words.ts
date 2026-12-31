// Atlas 只说代号，这里写成给用户看的话。
import { type Inner, type Leftover, type Leftovers, say } from "atlas-sdk";
import type { Update } from "./list";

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
  helper: () => say("后台助手", "Background helper"),
};
export const whatOf = (item: Leftover) => WHAT[item.what]();

const INNER: Record<Inner, () => string> = {
  extension: () => say("扩展", "extension"),
  login: () => say("登录项", "login item"),
  helper: () => say("辅助程序", "helper"),
  background: () => say("后台助手", "background helper"),
};
/** 凭什么说是它的。 */
export function proofOf({ proof }: Leftover): string {
  switch (proof.kind) {
    case "app": return "";
    case "id": return say("名字就是它的编号", "Named exactly like its app ID");
    case "idIn": return say("名字里带着它的编号", "Its app ID is in the name");
    case "name": return say("只有名字一样，先看看是不是它的", "Only the name matches, so check it first");
    case "starts": return say("启动的就是这个应用", "It launches this very app");
    case "signature": return say("它的签名里写着这个文件夹", "Listed in the app’s own signature");
    case "list": return say("Homebrew 的清单里写着是它的", "Homebrew’s list says it belongs to this app");
    case "copy": return say("这个应用装了两份，另一份还在用", "You have two copies of this app and the other one still uses it");
    case "group": return say(`“${proof.by}”也在用`, `“${proof.by}” uses it too`);
    case "listShared": return say(`Homebrew 的清单里，“${proof.by}”也用它`, `Homebrew’s list says “${proof.by}” uses it too`);
    case "inner": return say(`编号和它里面的${INNER[proof.inner]()}一样`, `Same ID as a ${INNER[proof.inner]()} inside the app`);
    case "sameInner": return say(`“${proof.by}”里也有同一个${INNER[proof.inner]()}`, `“${proof.by}” contains the same ${INNER[proof.inner]()}`);
  }
}
const DEAR: Record<NonNullable<Leftover["dear"]>, () => string> = {
  games: () => say("可能有游戏和存档", "may hold games and saves"),
  machines: () => say("可能有虚拟机", "may hold virtual machines"),
  models: () => say("可能有下载的模型", "may hold downloaded models"),
  browser: () => say("有浏览器的书签、密码和历史", "holds browser bookmarks, passwords and history"),
};
export const dearOf = (item: Leftover) => item.dear && DEAR[item.dear]();

const UNSURE: Record<NonNullable<NonNullable<Leftovers["brew"]>["why"]>, () => string> = {
  room: () => say("它在 Homebrew 的文件夹里，可是名字认不出来", "It sits in Homebrew’s folder, but its name isn’t readable"),
  many: () => say("Homebrew 里有好几份记录都说装了它", "Several Homebrew records claim this app"),
  sameName: () => say("Homebrew 里有一份同名的记录，对不上是不是这一个", "Homebrew has a record with the same name, but it may not be this copy"),
  unreadable: () => say("这台电脑有 Homebrew，可是它的记录读不出来", "Homebrew is on this Mac, but its records couldn’t be read"),
};
/** 为什么查不清是不是 Homebrew 装的。 */
export const unsureOf = (why: keyof typeof UNSURE) => UNSURE[why]();

const FROM: Record<NonNullable<Update["from"]>, () => string> = {
  store: () => "App Store",
  feed: () => say("它自己的更新单", "The app’s own update feed"),
  github: () => "GitHub",
  site: () => say("它自己的更新地址", "The app’s own update address"),
  homebrew: () => "Homebrew",
  brew: () => say("Homebrew，按它上次更新的清单", "Homebrew, as of its last update"),
};
export const fromOf = (update: Update) => (update.from ? FROM[update.from]() : "");
