// 用户在别的应用里选中文字、再打开 Atlas 时，面板里直接列出的答案。
// 清单里写 `"results": "<正则>"`，文字对得上才会问。要 `selection.read`。
import { host } from "nsh";
import { call, post, say, toast } from "./host";
import { clipboard } from "./clipboard";
import { perform } from "./tool";

export interface Result {
  title: string;
  /** 右边的小字，写这是什么，例如"十六进制"。 */
  note?: string;
  /** 左边的色块。 */
  color?: string;
  /** 选了以后做什么。不写就复制 `title`，要 `clipboard.write`。 */
  run?: () => unknown;
  /** 复制的和显示的不一样时写它。 */
  copy?: string;
}

/** 选中的内容。应用没说，或者没选，就都是空的。 */
export interface Selected {
  text?: string;
  /** 选中的文件在哪。 */
  files?: string[];
}

export const selection = {
  /** 用户现在选中的内容。先收起面板再读，有的应用要替用户按一次 `⌘C`，剪贴板会还原。要 `selection.read`。 */
  read: () => call<Selected>("selection.current"),
};

/** 复制，然后说一声。 */
export async function copyText(text: string): Promise<void> {
  await clipboard.write({ text });
  toast(say("已复制", "Copied"));
}

/** 给出答案，最多 6 条；算不出就给空的。在文件最外层登记。不要在这里联网。 */
export function results(find: (text: string) => Result[] | Promise<Result[]>): void {
  let last: { n: number; rows: Result[] } = { n: -1, rows: [] };
  host.on("result", async (event) => {
    const { n, text } = event as { n: number; text: string };
    let rows: Result[] = [];
    try {
      rows = await find(text);
    } catch (error) {
      console.warn(String(error)); // 算不出就不占位置
    }
    last = { n, rows };
    post("results.set", { n, rows: rows.map(({ title, note, color }) => ({ title, note, color })) });
  });
  host.on("pick", (event) => {
    const { n, index } = event as { n: number; index: number };
    const row = last.n === n ? last.rows[index] : undefined;
    if (row) void perform(row.run ?? (() => copyText(row.copy ?? row.title)));
  });
}

/** 连用户自己填的地址，例如自建服务器。第一次会问用户，答应以后工具会重新启动。要 `network.custom`。 */
export const addAddress = (url: string) => call<boolean>("network.add", { url });
