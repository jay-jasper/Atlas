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
}
export interface Shown extends Activity {
  tool: string;
  /** 工具的名字。 */
  name: string;
}
export const activity = {
  set: (one: Activity) => post("activity.set", one),
  end: (id: string) => post("activity.set", { id, title: "" }),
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
};
