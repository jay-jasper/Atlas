import { closePanel, files, type Input, openWindow, say, selection, setting, tool } from "atlas-sdk";
import { Browse } from "./Browse";
import { Dress } from "./Dress";
import { card, edit, pin, readText, redact, shoot, showPins, tellPins } from "./flow";
import { Gallery } from "./Gallery";
import { Hello } from "./Hello";
import { ask, stars } from "./shots";

const TYPES = ["png", "jpg", "jpeg", "heic", "tiff", "gif", "webp"];
/** 交过来的，或者访达里选中的；都没有就让用户挑。 */
const pictures = async (input: Input, many = false): Promise<string[]> => input.files ?? (await selection.read().catch(() => null))?.files ?? (await files.pick({ types: TYPES, many }));
/** 交来的第四个位置是它在屏幕上原来的地方。 */
const placeOf = (text?: string): number[] | undefined => {
  try {
    const at: unknown = JSON.parse(text ?? "");
    return Array.isArray(at) && at.length === 4 ? (at as number[]) : undefined;
  } catch {
    return undefined;
  }
};
const pinned = (what: string) => ({ run: () => (closePanel(), tellPins(what)) });

/** 每天清一次过期的。收藏没读出来就不清。 */
async function tidy(): Promise<void> {
  const keep = await stars.ready;
  await ask<number>("old", setting<string>("days") ?? "30", ...keep);
}
const DAY_MS = 86_400_000;

tool(
  {
    area: { run: () => shoot("area") },
    window: { run: () => shoot("window") },
    again: { run: () => shoot("again") },
    screen: { run: () => shoot("screen") },
    timer: { run: (input) => shoot("timer", { delay: Number(input.text) || undefined }) },
    recall: { run: () => (closePanel(), card({ back: true })) },
    edit: { run: async (input) => { const [file] = await pictures(input); if (file) await edit(file); } },
    scroll: { run: () => shoot("area", { goal: "w" }) },
    text: { run: () => shoot("area", { goal: "t" }) },
    "text-file": { run: async (input) => { const all = await pictures(input, true); if (all.length) await readText(all); } },
    redact: { run: () => shoot("area", { goal: "x" }) },
    "redact-file": { run: async (input) => { const [file] = await pictures(input); if (file) await redact(file); } },
    pin: pinned("clipboard"),
    "pin-file": {
      async run(input) {
        closePanel();
        const all = (await pictures(input, true)).slice(0, 10);
        for (const file of all) await pin(file, all.length === 1 ? placeOf(input.text) : undefined);
      },
    },
    "pin-back": pinned("back"),
    "pin-click": pinned("click"),
    "pin-hide": pinned("hide"),
    beautify: { window: { title: () => say("美化截图", "Beautify a capture"), width: 940, height: 620, minWidth: 720, minHeight: 460, view: (input) => <Dress file={input.files?.[0]} /> } },
    browse: { view: () => <Browse /> },
    wall: { window: { title: () => say("截图", "Capture"), width: 1140, height: 740, minWidth: 780, view: (input) => <Gallery settings={input.id === "settings"} /> } },
    // 不是命令，只由工具自己打开
    hello: { window: { title: () => say("开始截图", "Before your first capture"), width: 760, height: 440, minWidth: 700, minHeight: 420, view: () => <Hello start={() => shoot("area")} /> } },
  },
  () => {
    const go = () => void tidy().catch((error: unknown) => console.warn(String(error)));
    go();
    setInterval(go, DAY_MS);
    showPins().catch((error: unknown) => console.warn(String(error)));
  },
  undefined,
  () => openWindow("wall", { id: "settings" }),
);
