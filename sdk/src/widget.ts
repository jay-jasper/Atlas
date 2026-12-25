// 首页上的卡片。清单里写 `"widget": "list"`，而且是后台工具，才能用。
import { host } from "nsh";
import { post } from "./host";
import { perform } from "./tool";

export interface WidgetRow {
  id: string;
  title: string;
  /** 右边的小字。 */
  note?: string;
  /** 左边画什么，写一样：包里的单色图标、一种颜色、`data:image/` 开头的小图。 */
  icon?: string;
  color?: string;
  image?: string;
}

export const widget = {
  /** 换掉卡片里的内容，最多显示 5 行。`note` 写在卡片右上角，`empty` 是没有内容时写的话。 */
  set: (content: { rows: WidgetRow[]; note?: string; empty?: string }) => post("widget.set", content),
  /** 用户点了哪一行。这时面板已经收起。在文件最外层登记，不要等读完数据。 */
  onPick: (run: (id: string) => unknown) => host.on("widget", (event) => void perform(() => run((event as { id: string }).id))),
};
