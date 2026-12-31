// 短信里的验证码。只给验证码、谁发的、什么时候，短信原文不给。只有 Mac 有。
import { listen } from "./job";
import { call } from "./host";

export interface TextCode {
  id: string;
  code: string;
  /** 号码或者名字，可能是空的。 */
  from: string;
  /** 1970 年以来的毫秒。 */
  at: number;
}

export const messages = {
  /** 过去这么多分钟里的，新的在前，最多七天。系统没让读时抛 `system`、`detail` 是 `disk`，用 `system.guide("disk")` 带用户去开。要 `messages.codes`。 */
  codes: (minutes = 24 * 60) => call<TextCode[]>("messages.codes", { minutes }),
  /** 新来一个就说。返回停下用的。`onLocked` 是系统让不让读：一开始说一次，变了再说，给了以后自己会接着听。要 `messages.codes`。 */
  onCode: (heard: (code: TextCode) => void, onLocked?: (locked: boolean) => void, onEnd?: (why: string) => void) =>
    listen<{ code?: TextCode; locked?: boolean }>("messages.onCode", {}, ({ code, locked }) => {
      if (code) heard(code);
      if (locked !== undefined) onLocked?.(locked);
    }, onEnd),
};
