// 分流链接：登记成默认浏览器，按规则交给别的浏览器。Atlas 没开着也有效。要 `links.handle`。浏览器和应用的编号，Mac 上像 `com.apple.Safari`，Windows 上像 `msedge.exe`。
import { call } from "./host";

export interface LinkRule {
  /** 域名，`*.a.com` 含子域名，`a.com/docs*` 只管那一部分；空的是什么网址都行。 */
  match?: string;
  /** 从哪个应用点的，写编号；空的是哪个都行。 */
  from?: string;
  /** 用哪个浏览器。`profile` 是它的用户配置，写 `Browser.profiles` 里的 `folder`。 */
  to: string;
  profile?: string;
}
export interface LinkRules {
  /** 前面的先看。 */
  rules: LinkRule[];
  /** 没有规则的用哪个。 */
  fallback: string;
  profile?: string;
  /** 按住它再点，就弹一个小窗自己选；空的是不用。 */
  key: "option" | "shift" | "control" | "command" | "";
}
export interface Browser {
  id: string;
  name: string;
  icon: string;
  /** 只有一份用户配置的是空的。 */
  profiles: { folder: string; name: string }[];
}

export const links = {
  /** 现在是不是在分流，规则，和装了哪些浏览器。用户在小窗里勾了“以后都用它”，规则会多一条。 */
  look: () => call<{ on: boolean; rules: LinkRules; browsers: Browser[] }>("links.look"),
  /** 换成这些规则，马上生效。 */
  save: (rules: LinkRules) => call("links.save", { rules }),
  /** 开始分流。Mac 会问用户换不换默认浏览器；Windows 只能打开系统设置，等用户自己选。没换抛 `failed`。只有用户刚用过这个工具才行。 */
  handle: () => call("links.handle"),
  /** 换回原来的浏览器。清单里写 `leave`，在 `beforeLeaving` 里叫它。 */
  release: () => call("links.release"),
};
