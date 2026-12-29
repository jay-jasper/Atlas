// 让用户在系统对话框里选文件。工具只拿到选中的那一个。
import { call } from "./host";

export interface OpenedFile {
  name: string;
  text: string;
  /** 选的是压缩包时，里面的文字文件。 */
  inside: { name: string; text: string }[];
}

/** 用浏览器打开网址，也收 `mailto:`。要 `links.open`，只有用户刚用过这个工具才行。 */
export const openLink = (url: string) => call<boolean>("links.open", { url });

export const files = {
  /** 选一个文件来读；取消是 `null`。`types` 是扩展名。 */
  open: (types: string[]) => call<OpenedFile | null>("files.open", { types }),
  /** 选文件或文件夹，只告诉工具在哪；取消是空的。要读内容，交给自带的程序。 */
  pick: (options: { types?: string[]; many?: boolean; folders?: boolean; files?: boolean } = {}) => call<string[]>("files.pick", options),
  /** 在访达里显示。文件不在了是 `false`。只有用户刚用过这个工具才行。 */
  reveal: (path: string) => call<boolean>("files.reveal", { path }),
  /** 选个位置存；取消是 `null`。 */
  save: (name: string, text: string) => call<{ name: string } | null>("files.save", { name, text }),
};
