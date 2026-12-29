import { activity, closePanel, files, openWindow, program, say, selection, setting, toast, tool } from "atlas-sdk";
import { type Goal, hand, open } from "../shared/hand";
import { helper } from "../shared/helper";
import { Hello } from "./Hello";
import { Setup } from "./Setup";

interface Done {
  to: "c" | "s" | Goal;
  file: string;
  /** 留在库里了，不是临时图。 */
  kept: boolean;
  /** 用户选的文件夹写不进去，存到了平常的地方。 */
  astray: boolean;
  /** 屏幕上的位置，左上角起，点。 */
  frame: number[];
  /** 没框，只取了颜色。 */
  color?: string;
  /** 还缺录屏权限。 */
  need?: string;
}
/** 标注久了 Atlas 会忘记这是用户开的头，不让接着打开别的工具；过了这么久就说一声还在忙。 */
const LONG_MS = 40_000;
const saving = () => ({ name: setting<string>("name") ?? "", type: setting<string>("type") ?? "png", folder: setting<string>("folder") ?? "" });

/** 角上的卡片，由一直开着的那份程序画。上面的标注、贴住、上传回到这里做。 */
const cards = helper<{ act?: "a" | "p" | "u"; file: string; frame: number[] }>("capture", ({ act, file, frame }) => {
  if (act === "a") void shoot("edit", file).catch((error: Error) => toast(error.message, true));
  else if (act) void hand(act, [file], JSON.stringify(frame)).then((opened) => (opened ? undefined : card({ back: true }))).catch((error: unknown) => console.warn(String(error)));
});
async function card(what: { add: string; kept: boolean; said: string; frame: number[] } | { back: true }): Promise<void> {
  const goals = await open();
  const buttons = [...(setting<string>("buttons") ?? "csapud")].filter((key) => "csad".includes(key) || goals.includes(key as Goal)).join("");
  await cards.send({ ...what, ...saving(), buttons, corner: setting("corner") ?? "br", seconds: Number(setting("hold")) || 5 });
}

async function shoot(mode: string, file?: string): Promise<void> {
  closePanel();
  const goals = await open();
  const long = setTimeout(() => activity.set({ id: "marking", title: say("正在标注截图", "Annotating a capture") }), LONG_MS);
  const options = { ...saving(), file, goals: ["c", "s", ...goals].join(""), keep: setting("keep") !== false, delay: Number(setting("delay")) || 3, pointer: setting("pointer") === true, clear: setting("clear") !== false };
  const done = await program.json<Done | null>("capture", [mode, JSON.stringify(options)], { seconds: 3600 }).finally(() => {
    clearTimeout(long);
    activity.end("marking");
  });
  if (!done) return;
  if (done.need) return openWindow("hello");
  if (done.color) return toast(say(`已复制 ${done.color}`, `Copied ${done.color}`));
  if (done.astray) toast(say("你选的文件夹写不进去，这张存到了 图片/Atlas", "Couldn’t write to your folder, so this one is in Pictures/Atlas"), true);
  if (done.to === "c" || done.to === "s") return card({ add: done.file, kept: done.kept, said: done.to === "c" ? say("已复制", "Copied") : say("已存好", "Saved"), frame: done.frame });
  await hand(done.to, done.to === "w" ? [] : [done.file], JSON.stringify(done.frame));
}
tool(
  {
    area: { run: () => shoot("area") },
    window: { run: () => shoot("window") },
    again: { run: () => shoot("again") },
    screen: { run: () => shoot("screen") },
    timer: { run: () => shoot("timer") },
    recall: { run: () => (closePanel(), card({ back: true })) },
    edit: {
      async run(input) {
        const file = input.files?.[0] ?? (await selection.read().catch(() => null))?.files?.[0] ?? (await files.pick({ types: ["png", "jpg", "jpeg", "heic", "tiff", "gif", "webp"] }))[0];
        if (file) await shoot("edit", file);
      },
    },
    // 这两个窗口不是命令，只由工具自己打开
    settings: { window: { title: () => say("截图设置", "Capture settings"), width: 1060, height: 700, minWidth: 880, minHeight: 560, view: () => <Setup /> } },
    hello: { window: { title: () => say("开始截图", "Before your first capture"), width: 760, height: 440, minWidth: 700, minHeight: 420, view: () => <Hello start={() => shoot("area")} /> } },
  },
  undefined,
  undefined,
  () => openWindow("settings"),
);
