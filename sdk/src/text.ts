// 打缩写自动展开。
import { host } from "nsh";
import { call } from "./host";

export interface Triggers {
  /** `apps` 是应用的编号，写了就只在这些应用里展开；同一个缩写可以有好几条，写明应用的优先。 */
  triggers: { id: string; text: string; apps?: string[] }[];
  /** 等到空格或标点才展开；`keep` 是留下它。 */
  wait: boolean;
  keep: boolean;
  /** 在单词中间也展开。 */
  inside: boolean;
  ignore: string[];
  /** 用户停掉了，Atlas 的图标也会显示。 */
  paused?: boolean;
  /** 刚展开完按一次退格就换回缩写，不写就是开。 */
  undo?: boolean;
}
/** 用户打缩写时的大小写：和登记的一样、开头大写、全部大写。 */
export type Manner = "as" | "title" | "upper";

export interface TriggerState {
  /** 能不能听到按键；不能多半是没有系统权限。 */
  listening: boolean;
  /** 正占着"安全输入"的应用。 */
  secure: string | null;
}

export const triggers = {
  /** 登记全部缩写，换掉上一次的。要 `text.triggers`。 */
  set: (rules: Triggers) => call("text.triggers", rules),
  /** 用户打完了一个缩写。3 秒内用 `expand` 给出内容；要先问用户就先 `hold`。 */
  onTriggered: (done: (id: string, manner: Manner) => void) =>
    host.on("text.triggered", (event) => {
      const { id, manner } = event as { id: string; manner?: Manner };
      done(id, manner ?? "as");
    }),
  /** 缩写能不能用：系统给没给权限、是不是在输密码。 */
  onState: (done: (state: TriggerState) => void) => host.on("text.state", (event) => done(event as unknown as TriggerState)),
  /** 等用户填完再展开，不限时间。 */
  hold: (id: string) => call("text.hold", { id }),
  /** 把刚打的缩写换成 `text`，光标放在 `cursor`。用户又打了别的字就不换。 */
  expand: (id: string, content: { text: string; html?: string; cursor?: number }) => call("text.expand", { id, ...content }),
};
