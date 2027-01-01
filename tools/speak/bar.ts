// 菜单栏图标：点一下朗读选中的文字，正在念时旁边画念到哪了，再点停止，中键暂停；右键换语速。
import { type BarContent, type BarItem, type BarPart, menuBar, say } from "atlas-sdk";
import { effect } from "nsh";
import { type Piece, place, reading, resting, skip, toggle } from "./reader";

const ICON: BarPart = { icon: "assets/bar.svg" };
export function barNow(piece: Piece | undefined, at: number, paused: boolean): BarContent {
  if (!piece) return { tip: say("点击朗读选中的文字", "Click to read the selection aloud") };
  const ring = { ring: at / piece.lines.length };
  const where = say(`第 ${at + 1} 句，共 ${piece.lines.length} 句`, `sentence ${at + 1} of ${piece.lines.length}`);
  return {
    parts: [paused ? { symbol: "pause" } : ICON, ring], small: paused ? { symbol: "pause" } : ring,
    tip: paused ? say(`朗读已暂停，${where}。点击停止，中键继续`, `Reading paused, ${where}. Click to stop, middle-click to resume`) : say(`正在朗读，${where}。点击停止，中键暂停`, `Reading, ${where}. Click to stop, middle-click to pause`),
  };
}
export const SPEEDS = [0.9, 1, 1.25, 1.5, 1.75, 2, 2.5];
export function menuOf(going: boolean, paused: boolean, speed: number): BarItem[] {
  return [
    ...(going ? [
      { command: "pause", title: paused ? say("继续朗读", "Resume reading") : say("暂停朗读", "Pause reading"), symbol: paused ? "play.fill" : "pause" }, { command: "stop", symbol: "stop.circle" },
      { id: "skip 1", title: say("下一句", "Next sentence"), symbol: "forward" }, { id: "skip -1", title: say("上一句", "Previous sentence"), symbol: "backward" }, "-" as const,
    ] : []),
    { command: "read", symbol: "speaker.wave.2" }, { command: "clip", symbol: "doc.on.clipboard" }, "-",
    // 走隐藏的命令：工具没运行时，清单里那份菜单也能用
    { title: say("语速", "Speed"), symbol: "timer", items: SPEEDS.map((one) => ({ command: "speed", text: String(one), title: `${one}×`, symbol: one === speed ? "checkmark.circle.fill" : "circle", on: one === speed })) },
    { command: "show", symbol: "macwindow" },
  ];
}
export function keepBar(speed: () => number): void {
  menuBar.onMiddle(toggle);
  menuBar.onItem((id) => skip(Number(id.slice("skip ".length))));
  effect(() => { if (menuBar.on()) menuBar.set(barNow(reading()[0], place(), resting())); });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(reading().length > 0, resting(), speed())); });
}
