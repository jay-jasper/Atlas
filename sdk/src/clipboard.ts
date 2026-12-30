// 剪贴板，和把内容放进用户正在用的应用。
import { host } from "nsh";
import { call, post } from "./host";

/** 新复制的一份内容。全部格式由 Atlas 加密存着，用 `id` 找。 */
export interface Copied {
  /** 同样的内容编号相同。 */
  id: string;
  kind: "text" | "image" | "file";
  /** 纯文字；文件是一行一个路径。 */
  text: string | null;
  files: string[];
  /** 带不带格式。 */
  rich: boolean;
  /** 占多少字节。 */
  size: number;
  /** 图片的像素。 */
  width: number | null;
  height: number | null;
  /** 从哪个应用复制的。 */
  source: string;
  sourceName: string;
}

export interface Watching {
  /** 从 iPhone 或另一台 Mac 传来的也记。读它会触发下载。 */
  remote?: boolean;
  /** 不记这些应用的。 */
  ignore?: string[];
  paused?: boolean;
}

/** `ask` 系统每次都会问，`blocked` 系统不让读。 */
export type Access = "ok" | "ask" | "blocked";

/** 存过的一条、几条合成的一条，或者一段文字。 */
export type Content = ({ id: string } | { ids: string[] } | { text: string; html?: string }) & {
  /** 只要纯文字。 */
  plain?: boolean;
  /** 放进这些应用时只要纯文字。 */
  plainIn?: string[];
  /** 图片换成 PNG。 */
  png?: boolean;
  /** 密码这类内容：剪贴板历史都不会记。 */
  secret?: boolean;
};

export const clipboard = {
  /** 开始记，或者换规则。密码管理器标了"别记"的，Atlas 不会交给工具。要 `clipboard.read`。 */
  watch: (rules: Watching) => call<{ access: Access }>("clipboard.watch", rules),
  onChanged: (done: (copied: Copied) => void) => host.on("clipboard.changed", (event) => done(event as unknown as Copied)),
  onTooBig: (done: (size: number) => void) => host.on("clipboard.tooBig", (event) => done((event as { size: number }).size)),
  onFailed: (done: (error: string) => void) => host.on("clipboard.failed", (event) => done((event as { error: string }).error)),
  /** 下一次复制的不记。 */
  skipNext: () => call("clipboard.skipNext"),
  status: () => call<{ access: Access }>("clipboard.status"),
  /** 图片缩小到最长边 `size`，返回能直接显示的地址；文件是它第一页的样子或者图标。都没有就是 `null`。 */
  image: (id: string, size: number) => call<string | null>("clipboard.image", { id, size }),
  /** 几个应用的图标，能直接当图片地址，编号是 `Copied` 里的 `source`。找不到的不在里面。 */
  icons: (apps: string[]) => call<Record<string, string>>("clipboard.icons", { apps }),
  files: (id: string) => call<{ path: string; exists: boolean }[]>("clipboard.files", { id }),
  text: (id: string) => call<string | null>("clipboard.text", { id }),
  html: (id: string) => call<string | null>("clipboard.html", { id }),
  /** 认出图片里的文字和二维码，在本机做。只在没人用电脑时做，有人在用就返回 `null`，过会儿再试。 */
  recognize: (id: string) => call<{ text: string; codes: string[] } | null>("clipboard.recognize", { id }),
  /** 让用户选位置，把图片存成文件。取消是 `null`。 */
  save: (id: string, name: string) => call<{ name: string } | null>("clipboard.save", { id, name }),
  /** 现在剪贴板里的文字。 */
  current: () => call<string | null>("clipboard.current"),
  /** 用户刚按住这几条时调用（`onTouchStart`）：指针拖出窗口，就能放进别的应用。只有 Mac 有。 */
  drag: (ids: string[]) => post("clipboard.drag", { ids }),
  /** 删掉存着的内容。 */
  forget: (ids: string[]) => call("clipboard.forget", { ids }),
  /** 只留这些，别的都删。 */
  keepOnly: (ids: string[]) => call("clipboard.keepOnly", { ids }),
  /** 放进剪贴板。要 `clipboard.write`。 */
  write: (content: Content) => call("clipboard.write", content),
};

/**
 * 收起面板，放进用户正在用的应用。要 `text.insert`。
 * `restore` 用完把剪贴板还原，`cursor` 是插入以后光标停在第几个字符。系统没让 Atlas 控制其他应用，或者插入前用户换了应用，就只放进剪贴板，返回 `copied: true`。
 */
export const insert = (content: Content & { restore?: boolean; cursor?: number }) => call<{ copied: boolean }>("text.insert", content);

/** 粘贴队列：用户每按一次 `⌘V` 粘下一条。Atlas 在屏幕下方写还剩几条。要 `text.insert`。 */
export const queue = {
  /** `collect` 是新复制的也排进来，要先 `clipboard.watch`。已经在排的会换掉。 */
  start: (items: Content[], collect = false) => call("queue.start", { items, collect }),
  /** 粘下一条，给收不到 `⌘V` 的地方用，例如开了安全输入的终端。没在排队就抛错。 */
  next: () => call("queue.next", {}),
  stop: () => call("queue.stop", {}),
};
