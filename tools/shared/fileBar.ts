// 收文件的工具共用的菜单栏图标：处理时显示圆环，完成后打勾，过几秒回到只有图标。
import { type BarContent, menuBar, say } from "atlas-sdk";

/** 勾和叹号留多久。 */
const STAY_MS = 4000;
let back: ReturnType<typeof setTimeout> | undefined;
function put(content: BarContent): void {
  clearTimeout(back);
  if (menuBar.on()) menuBar.set(content);
}
export const rest = () => put({});
export const paint = (title: string, at: number) => put({ parts: [{ icon: "assets/bar.svg" }, { ring: at }], tip: `${title}  ${Math.floor(at * 100)}%` });
export function done(ok: boolean): void {
  put(ok ? { parts: [{ symbol: "checkmark", color: "green" }], tip: say("已完成", "Done") } : { parts: [{ symbol: "exclamationmark.triangle", alert: true }], tip: say("未能全部完成", "Some files couldn’t be processed") });
  back = setTimeout(rest, STAY_MS);
}
/** 一批接一批做，后拖来的等前面的。 */
let last: Promise<unknown> = Promise.resolve();
export const keepBar = (take: (files: string[]) => unknown) => menuBar.onDrop((files) => (last = last.catch(() => {}).then(() => take(files))));
