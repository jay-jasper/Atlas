// 打缩写自动展开。
import { host } from "nsh";
import { call } from "./host";

export interface Triggers {
  triggers: { id: string; text: string }[];
  /** 等到空格或标点才展开；`keep` 是留下它。 */
  wait: boolean;
  keep: boolean;
  /** 在单词中间也展开。 */
  inside: boolean;
  ignore: string[];
}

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
  onTriggered: (done: (id: string) => void) => host.on("text.triggered", (event) => done((event as { id: string }).id)),
  onState: (done: (state: TriggerState) => void) => host.on("text.state", (event) => done(event as unknown as TriggerState)),
  /** 等用户填完再展开，不限时间。 */
  hold: (id: string) => call("text.hold", { id }),
  /** 把刚打的缩写换成 `text`，光标放在 `cursor`。用户又打了别的字就不换。 */
  expand: (id: string, content: { text: string; html?: string; cursor?: number }) => call("text.expand", { id, ...content }),
};
