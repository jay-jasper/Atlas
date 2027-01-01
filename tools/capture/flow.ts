// 一张图从截下来到有去处。命令、角上的小图、截图墙都走这里。
import { activity, closePanel, openWindow, program, say, setting, toast, tools } from "atlas-sdk";
import { type Goal, hand, open } from "../shared/hand";
import { helper } from "../shared/helper";

/** 自己就能去的地方：复制、保存、贴住、认字、打码、美化、滚动。翻译、上传和问 AI 是别的工具，装了才有。 */
const OWN = "cseptxbw";
/** 截图时下面那条的“录屏”，装了录屏工具才有。 */
const RECORD = "atlas.record/record";
interface Done {
  /** `draft` 是画了一半就关掉的，`a` 是滚完接着标注。 */
  to: "record" | "c" | "s" | "p" | "b" | "w" | "a" | "draft" | Goal;
  file: string;
  /** 留在库里了，不是临时图。 */
  kept: boolean;
  /** 用户选的文件夹写不进去，存到了平常的地方。 */
  astray: boolean;
  /** 屏幕上的位置，左上角起，点。 */
  frame: number[];
  /** 小图上写的话，没有就按去向写。 */
  said?: string;
  /** 认字复制了几个字，0 是没认出来。 */
  text?: number;
  /** 没框，只取了颜色。 */
  color?: string;
  /** 截的是哪个应用，滚动截图接着用。 */
  app?: string;
  /** 还缺录屏权限。 */
  need?: string;
}
/** 标注久了 Atlas 会忘记这是用户开的头，不让接着打开翻译、上传和问 AI；过了这么久就说一声还在忙。 */
const LONG_MS = 40_000;
const DAY_S = 86_400;
const saving = () => ({ name: setting<string>("name") ?? "", type: setting<string>("type") ?? "png", folder: setting<string>("folder") ?? "", plain: setting("plain") === true });
const keeping = () => setting("keep") !== false;

/** 角上的小图。上面的标注、贴住、上传回到这里做。 */
const cards = helper<{ act?: "a" | "p" | "u"; file: string; frame: number[] }>("capture", ({ act, file, frame }) => {
  const job = act === "a" ? edit(file) : act === "p" ? pin(file, frame) : act === "u" ? hand("u", [file]).then((opened) => (opened ? undefined : card({ back: true }))) : undefined;
  job?.catch((error: Error) => toast(error.message, true));
});
export async function card(what: { add: string; kept: boolean; said: string; frame: number[] } | { back: true }): Promise<void> {
  const goals = await open();
  const buttons = [...(setting<string>("buttons") ?? "aps")].filter((key) => key !== "u" || goals.includes("u")).join("");
  await cards.send({ ...what, ...saving(), buttons, corner: setting("corner") ?? "br", seconds: Number(setting("hold") ?? 5) });
}

/** 贴在屏幕上的图。一张都没有时程序自己退出，要用再开。 */
const pins = helper<{ said?: string; act?: "a" | "t"; id?: string; file?: string }>("pin", ({ said, act, id, file }) => {
  if (said) toast(said);
  if (act && file) (act === "a" ? shoot("edit", { file }, id) : readText([file])).catch((error: Error) => toast(error.message, true));
});
export async function tellPins(what: string, more: Record<string, unknown> = {}): Promise<void> {
  const message = { do: what, ...more };
  // 正赶上它退出，就再开一次
  await pins.send(message).catch(() => pins.send(message));
}
/** `temporary` 是只为交过去写的图，贴好就删。 */
export const pin = (file: string, at?: number[], temporary = false) => tellPins("file", { file, at, temporary });
/** 上次贴着的，打开 Atlas 就回来；一张都没有就不开程序。 */
export async function showPins(): Promise<void> {
  if ((await program.json<number>("pin", ["count"])) > 0) await pins.send({ do: "stay" });
}

/** 截一张，或者处理已有的图。`goal` 是先定好的去处，框完直接去。 */
/** `pinned` 是从哪张贴图上来的，标注完再贴住就换掉它。 */
export async function shoot(mode: string, more: { goal?: string; file?: string; files?: string[]; delay?: number; dress?: boolean } = {}, pinned?: string): Promise<void> {
  closePanel();
  const [goals, films] = await Promise.all([open(), tools.can([RECORD])]);
  const long = setTimeout(() => activity.set({ id: "marking", title: say("正在处理截图", "Working on a capture") }), LONG_MS);
  const options = {
    ...saving(), ...more, goals: OWN + goals.join(""), keep: keeping(), delay: more.delay ?? (Number(setting("delay")) || 3), pointer: setting("pointer") === true, clear: setting("clear") !== false,
    after: setting<string>("after") ?? "copy", faces: setting("faces") !== false,
    app: setting("app") === true, quick: setting("then") === "copy", strip: setting("strip") !== false, record: films.includes(RECORD), tools: setting<string | undefined>("tools"), front: setting<string | undefined>("front"),
  };
  const done = await program.json<Done | null>("capture", [mode, JSON.stringify(options)], { seconds: DAY_S }).finally(() => {
    clearTimeout(long);
    activity.end("marking");
  });
  if (done?.to === "p" && pinned) return tellPins("file", { file: done.file, instead: pinned, temporary: !done.kept });
  if (done) await follow(done);
}
export const edit = (file: string) => shoot("edit", { file });
export const redact = (file: string) => shoot("redact-file", { files: [file] });
export const readText = (files: string[]) => shoot("text-file", { files });
/** 几张拼成一张，先看效果。 */
export const combine = (files: string[]) => openWindow("collage", { files });
/** 同一个编辑窗口，一打开就垫上背景。 */
export const beautify = (file: string) => shoot("edit", { file, dress: true });

async function follow(done: Done): Promise<void> {
  if (done.need) return openWindow("hello");
  if (done.to === "record") {
    if (!(await tools.open(RECORD, {}))) toast(say("无法打开录屏", "Couldn’t open Screen recording"), true);
    return;
  }
  if (done.color) return toast(say(`已复制 ${done.color}`, `Copied ${done.color}`));
  if (done.astray) toast(say("无法写入你选择的文件夹，这张截图已保存到“图片/Atlas”", "Couldn’t write to your folder, so this capture was saved in Pictures/Atlas"), true);
  if (done.text !== undefined) return done.text ? toast(say(`已复制 ${done.text} 个字符`, `Copied ${done.text} characters`)) : toast(say("未识别到文字，剪贴板内容未更改", "No text found. The clipboard is unchanged"), true);
  const show = (said: string) => card({ add: done.file, kept: done.kept, said, frame: done.frame });
  switch (done.to) {
    case "c": return show(done.said ?? say("已复制", "Copied"));
    case "s": return show(done.said ?? say("已保存", "Saved"));
    case "draft": return show(done.said ?? say("标注未完成，点击继续", "Unfinished. Click to continue"));
    case "a": return edit(done.file);
    case "p": return pin(done.file, done.frame, !done.kept);
    case "b": return beautify(done.file);
    case "w": {
      const long = await program.json<Done | null>("scroll", [JSON.stringify({ ...saving(), keep: keeping(), frame: done.frame, app: done.app ?? "" })], { seconds: DAY_S });
      return long ? follow(long) : undefined;
    }
    default:
      // 没交出去的图不能丢
      if (!(await hand(done.to, [done.file], JSON.stringify(done.frame)))) await show("");
  }
}
