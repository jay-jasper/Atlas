// 有哪几个桌面、叫什么、切过去。一直听着：这样才知道用户自己切过哪里，“上一个”才准；能力程序也一直开着，切换时不用等它启动。
import { AtlasError, say, type Space, spaces, type SpacesNow, why } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";

export type Names = Record<string, string>;
/** 起的名字，记在桌面的 `key` 下面，重启以后也对得上。 */
export const names = saved<Names>("names", {});
/** 鼠标所在的那块屏。还没读到、读不到是 `null`。 */
export const now = signal<SpacesNow | null>(null);
/** 为什么读不到。 */
export const trouble = signal("");

export const plain = (one: Space) => (one.full ? one.app || say("全屏应用", "Full screen app") : say(`桌面 ${one.number}`, `Desktop ${one.number}`));
export const titleOf = (one: Space, all: Names = names()) => all[one.key] || plain(one);
/** 右边的小字：是不是现在这个，起过名字的写原来叫什么。 */
export const detailOf = (one: Space) =>
  [one.id === now()?.now ? say("当前桌面", "Current") : "", one.full ? say("全屏", "Full screen") : names()[one.key] ? plain(one) : ""].filter(Boolean).join("  ");

function explain(code: string, message: string): string {
  if (code === "denied") return say("你没有允许此工具切换桌面，可以在 Atlas 的“工具”页更改", "You haven’t allowed this tool to switch desktops. You can change it on the Tools page in Atlas");
  if (code === "unsupported") return say("此工具暂不支持当前的 macOS 版本，请等待工具更新", "This tool doesn’t work with this version of macOS yet. Wait for an update");
  return message;
}
function take(next: SpacesNow): void {
  now.set(next);
  trouble.set("");
}
function lost(code: string, message: string): void {
  now.set(null);
  trouble.set(explain(code, message));
}
const failed = (error: unknown) => lost(error instanceof AtlasError ? error.code : "", error instanceof Error ? error.message : String(error));

let watching = false;
/** 没在听就听起来。没听成的记在 `trouble` 里，下次用到时再试。 */
export async function watch(): Promise<void> {
  if (watching) return;
  watching = true;
  try {
    await spaces.onChanged(take, (code) => {
      watching = false;
      lost(code.split(":")[0]!, why(code));
    });
  } catch (error) {
    watching = false;
    failed(error);
  }
}
/** 重看一遍。鼠标挪到另一块屏不会有消息，要列出来以前看一次。 */
export async function look(): Promise<void> {
  void watch();
  await spaces.list().then(take, failed);
}

export async function go(to: number | "left" | "right" | "back"): Promise<void> {
  try {
    take(await spaces.go(to));
  } catch (error) {
    if (!(error instanceof AtlasError)) throw error;
    if (error.code === "unsupported") throw new Error(explain(error.code, error.message));
    if (error.code !== "gone" || to === "back") throw error;
    // 右键菜单是提前排好的，鼠标换了一块屏，列着的还是原来那块的
    await look();
    throw new Error(say("此桌面已关闭，或位于其他显示器。列表已更新，请重新选择", "That desktop was closed or is on another display. The list is up to date now, so choose again"));
  }
  void watch();
}
