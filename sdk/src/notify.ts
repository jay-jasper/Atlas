// 系统通知。要 `notifications`。只在用户等着的事有结果时用，别拿来打广告。
import { call, post } from "./host";

export interface Notice {
  /** 编号相同就换掉上一条。 */
  id: string;
  title: string;
  body?: string;
  silent?: boolean;
  /** 点了通知打开自己的哪条命令，带什么。 */
  command?: string;
  input?: { text?: string; id?: string };
}
/** 返回有没有显示出来；系统不让发时，Atlas 会改成屏幕下方的一句话。 */
export const notify = Object.assign((notice: Notice) => call<boolean>("notify.show", notice), {
  /** 收回一条。 */
  close: (id: string) => post("notify.close", { id }),
});
