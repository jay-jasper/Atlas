// 正在忙的一件事：计时、录制、传输、有谁在等用户。装了刘海岛这类工具，就会显示出来。
import { host } from "nsh";
import { post } from "./host";

export interface Activity {
  /** 编号相同就换掉上一次的。 */
  id: string;
  title: string;
  note?: string;
  /** 0 到 1。 */
  progress?: number;
  /** 到什么时候，毫秒。写了就倒着数。 */
  until?: number;
  /** 从什么时候开始，毫秒。写了就正着数。 */
  since?: number;
  /** 在等用户。 */
  waiting?: boolean;
  /** 点了打开自己的哪条命令，带什么。 */
  command?: string;
  input?: { text?: string; id?: string };
  /** 小图，例如封面。只收 `data:image/…`，不到 200 KB，96 像素见方就够。要 `1.5`。 */
  image?: string;
  /** 不重要的，例如在放的歌：有别的事时让开，Atlas 自己的“正在忙”里也不列。 */
  quiet?: boolean;
  /** 最多三个，按了由 `activity.onButton` 收。要 `1.5`。 */
  buttons?: ActivityButton[];
}
export interface ActivityButton {
  id: string;
  /** 旁白读它；没写 `symbol` 时按钮上也写它，要短。 */
  title: string;
  /** 系统符号的名字，例如 `forward.fill`。 */
  symbol?: string;
}
export interface Shown extends Activity {
  tool: string;
  /** 工具的名字。 */
  name: string;
}
export const activity = {
  /** 正在忙什么。同一个 `id` 再说一次是更新。 */
  set: (one: Activity) => post("activity.set", one),
  /** 这件事做完了。 */
  end: (id: string) => post("activity.set", { id, title: "" }),
  /** 用户按了自己哪件事上的哪个按钮。工具一加载就登记，只登记一次。 */
  onButton(handle: (id: string, button: string) => void): void {
    host.on("activityButton", (data) => {
      const { id, button } = data as unknown as { id: string; button: string };
      handle(id, button);
    });
  },
  /** 看所有工具正在忙什么，有变化就再说一次。要 `activity.read`。 */
  watch(handle: (all: Shown[]) => void): void {
    host.on("activities", (all) => handle(all as unknown as Shown[]));
    post("activity.watch");
  },
  /** 别的工具说"好了"或"没成"时叫一次。只知道成没成，不知道是什么事。要 `activity.read`。 */
  outcomes(handle: (one: { failed: boolean }) => void): void {
    host.on("outcome", (one) => handle(one as unknown as { failed: boolean }));
    post("activity.outcomes");
  },
  /** 用户点了其中一个，替他打开。 */
  press: (one: Shown) => post("activity.press", { of: one.tool, id: one.id }),
  /** 用户按了其中一个上的按钮，交回给原来的工具。要 `activity.read`。 */
  pressButton: (one: Shown, button: string) => post("activity.button", { of: one.tool, id: one.id, button }),
};
