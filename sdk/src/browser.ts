// 各个浏览器的书签和历史。全部的留在 Atlas 那边，这里只拿得到搜到的。
import { call } from "./host";
import { type Job, job } from "./job";

export interface WebPage {
  title: string;
  url: string;
  /** 去掉 `www.` 的主机名。 */
  site: string;
  /** 书签在哪个文件夹里；历史是空的。 */
  folder: string;
  /** 历史才有：最近一次看的时间，1970 年以来的毫秒。 */
  at: number;
  /** 哪个浏览器的，例如 `Chrome`。 */
  browser: string;
}
export interface WebPages {
  /** 名字开头就对上的在前，历史新的在前。最多 300 条。 */
  pages: WebPage[];
  /** 一共有多少条，搜到没搜到的都算。 */
  total: number;
  /** 没读到的浏览器。`why` 是 `system:disk` 时，要用户给“完全磁盘访问权限”，用 `system.guide("disk")` 带他去。 */
  failed: { browser: string; why: string }[];
  /** 写了 `icons` 才有：浏览器的图标，能直接当图片地址。 */
  icons?: Record<string, string>;
}
export interface FindPages {
  limit?: number;
  icons?: boolean;
}

export const browser = {
  /** 最前面的浏览器正开着哪一页。最前面的不是浏览器就是 `null`；Mac 上的火狐不给问，也是。Mac 上第一次问每个浏览器时，系统会问用户准不准。要 `browser.tab`。 */
  tab: () => call<{ url: string; title: string; /** 浏览器的编号。 */ browser: string } | null>("browser.tab"),
  /** 搜书签：名字、网址、文件夹、拼音，每个词都要对上。空的给最前面一些。要 `browser.bookmarks`。 */
  bookmarks: (words: string, options: FindPages = {}): Job<WebPages> => job("browser.bookmarks", { words, ...options }),
  /** 搜浏览历史，每个浏览器看最近 5000 条。要 `browser.history`。 */
  history: (words: string, options: FindPages = {}): Job<WebPages> => job("browser.history", { words, ...options }),
  /** 用某个浏览器打开，没装就用默认的。`chrome://` 这类只有写了浏览器才行。要 `links.open`，只有用户刚用过这个工具才行。 */
  open: (url: string, name?: string) => call<boolean>("browser.open", { url, browser: name }),
};
