// 宽高比参考框：挑一个比例，画在屏幕最上层。
import { closePanel, List, program, type Running, say, searchText, setting } from "atlas-sdk";
import { signal } from "nsh";

const RATIOS: [string, string, string, number][] = [
  ["16:9", "横屏视频", "Landscape video", 16 / 9], ["9:16", "竖屏短视频", "Vertical video", 9 / 16], ["1:1", "方形", "Square", 1], ["4:5", "竖图", "Portrait post", 4 / 5],
  ["3:4", "竖图", "Portrait photo", 3 / 4], ["4:3", "演示和旧屏幕", "Slides and older screens", 4 / 3], ["3:2", "照片", "Photo", 3 / 2], ["21:9", "宽银幕", "Ultrawide", 21 / 9], ["2.39:1", "电影", "Cinema", 2.39],
];
const on = signal("");
let helper: Promise<Running> | undefined;
export async function show(name: string): Promise<void> {
  on.set(name);
  if (!name) {
    const old = helper;
    helper = undefined;
    return void (await old)?.stop();
  }
  helper ??= program.start("aspect", [], { message() {}, end() { helper = undefined; on.set(""); } });
  try {
    await (await helper).send({ ratio: RATIOS.find((r) => r[0] === name)![3], lines: setting("lines") ?? "none" });
  } catch (error) {
    // 没启动起来，例如用户没答应；下次再试要重新启动
    helper = undefined;
    on.set("");
    throw error;
  }
}
/** 正画着就照现在的设置再画一遍。 */
export const again = async () => { if (on()) await show(on()); };
export function Frames() {
  /** 自己写的，例如 `1200x630`、`5:4`。 */
  const own = () => {
    const found = /^\s*(\d+(?:\.\d+)?)\s*[:x×/]\s*(\d+(?:\.\d+)?)\s*$/i.exec(searchText());
    return found && Number(found[2]) > 0 && Number(found[1]) > 0 ? ([searchText().trim(), "自己写的", "Custom", Number(found[1]) / Number(found[2])] as (typeof RATIOS)[number]) : null;
  };
  const rows = () => (own() && !RATIOS.some((r) => r[0] === own()![0]) ? [own()!] : RATIOS.filter((r) => r.slice(0, 3).join(" ").toLowerCase().includes(searchText().trim().toLowerCase())));
  return (
    <List
      items={rows()}
      id={(r) => r[0]}
      title={(r) => r[0]}
      detail={(r) => (on() === r[0] ? say("正在显示", "Showing") : say(r[1], r[2]))}
      selectFirst={searchText() !== ""}
      placeholder={say("选比例，或者写 1200x630", "Pick a ratio or type 1200x630")}
      empty={say("写成 5:4 或 1200x630", "Write it like 5:4 or 1200x630")}
      actions={(r) => [on() === r[0]
        ? { title: say("收起", "Hide"), run: () => show("") }
        : { title: say("画在屏幕上", "Show on screen"), run: async () => { closePanel(); if (!RATIOS.includes(r)) RATIOS.push(r); await show(r[0]); } }]}
      always={on() ? [{ title: say("收起参考线", "Hide the guide"), shortcut: "mod+backspace", run: () => show("") }] : []}
    />
  );
}
