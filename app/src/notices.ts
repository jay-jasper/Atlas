// 工具发的系统通知。都以 Atlas 的名义出现，所以标题前面写清是哪个工具。
import { Notifications } from "nsh";
import { hushed, pref } from "./prefs";

export interface Notice {
  id: string;
  title: string;
  body?: string;
  silent?: boolean;
  /** 点了以后打开哪条命令。 */
  command?: string;
  input?: { text?: string; id?: string };
}
const shown = new Map<string, { tool: string; notice: Notice }>();
const keyOf = (tool: string, id: string) => `${tool} ${id}`;

/** 用户让这个工具怎么提醒：没改过是系统通知。勿扰的时候都不出声、不弹。 */
export const wayOf = (tool: string) => (hushed() ? "off" : (pref("notices")[tool] ?? "system"));
/** 返回有没有显示出来。第一次用会问用户。 */
export async function showNotice(tool: string, name: string, notice: Notice): Promise<boolean> {
  if (!notice.id || !notice.title) return false;
  const way = wayOf(tool);
  if (way === "off" || way === "toast") return false;
  try {
    let allowed = await Notifications.permission();
    if (allowed === "default") allowed = await Notifications.requestPermission();
    if (allowed !== "granted") return false;
    const id = keyOf(tool, String(notice.id));
    shown.set(id, { tool, notice });
    return await Notifications.show({ id, title: `${name}：${notice.title}`, body: notice.body, silent: notice.silent || way === "quiet" });
  } catch (error) {
    console.warn(String(error));
    return false;
  }
}
export function closeNotice(tool: string, id: string): void {
  shown.delete(keyOf(tool, id));
  void Notifications.close(keyOf(tool, id)).catch((error: unknown) => console.warn(String(error)));
}
export function forgetNotices(tool: string): void {
  for (const [id, one] of shown) if (one.tool === tool) shown.delete(id);
}
export function onNoticePress(run: (tool: string, notice: Notice) => void): void {
  try {
    Notifications.on("press", ({ id }) => {
      const found = shown.get(id);
      shown.delete(id);
      if (found) run(found.tool, found.notice);
    });
  } catch (error) {
    console.warn(String(error)); // 没签名的开发版没有通知
  }
}
