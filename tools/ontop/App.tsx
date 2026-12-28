import { AtlasError, say, toast, tool, windows } from "atlas-sdk";
import { Storage } from "nsh";

/** 由这个工具置顶的窗口。别的应用自己置顶的不动。 */
const KEY = "pinned";
const pinned = async (): Promise<number[]> => JSON.parse((await Storage.getItem(KEY)) ?? "[]") as number[];
const keep = (ids: number[]) => Storage.setItem(KEY, JSON.stringify(ids));

function explain(error: unknown): void {
  if (!(error instanceof AtlasError)) throw error;
  if (error.detail === "partial") toast(say("这个窗口是用管理员身份开的，Atlas 动不了它", "This window runs as administrator, so Atlas can’t change it"), true);
  else if (error.detail.includes("window:")) toast(say("没有找到正在用的窗口", "No window to keep on top"), true);
  else if (error.code === "failed") toast(error.detail, true); // 缺权限时 Atlas 自己会说明
}

tool({
  toggle: {
    run: async () => {
      try {
        const front = await windows.front();
        const { on } = await windows.onTop(front.id);
        const others = (await pinned()).filter((id) => id !== front.id);
        await keep(on ? [...others, front.id] : others);
        toast(on ? say(`${front.name}已置顶`, `${front.name} stays on top`) : say(`${front.name}不再置顶`, `${front.name} no longer stays on top`));
      } catch (error) {
        explain(error);
      }
    },
  },
  clear: {
    run: async () => {
      const ids = await pinned();
      await keep([]);
      // 有的窗口已经关了
      const done = await Promise.allSettled(ids.map((id) => windows.onTop(id, false)));
      const count = done.filter((one) => one.status === "fulfilled").length;
      toast(count ? say(`取消了 ${count} 个`, `${count} no longer on top`) : say("没有置顶的窗口", "No windows are kept on top"));
    },
  },
});
