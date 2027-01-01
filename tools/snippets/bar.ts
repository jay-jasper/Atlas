// 菜单栏：能不能展开看图标就知道，右键菜单里暂停、插入最近用过的、新建。
import { type BarContent, type BarItem, clipboard, openCommand, say } from "atlas-sdk";
import { pause, paused, pauseNote } from "./pause";
import { recentOf, type Snippet } from "./store";

export function menuOf(all: Snippet[]): BarItem[] {
  const recent = recentOf(all);
  return [
    paused() ? { id: "resume", title: say("继续展开", "Resume"), symbol: "play" }
      : { title: say("暂停展开", "Pause"), symbol: "pause", items: [{ id: "hour", title: say("一小时", "For an hour"), symbol: "clock" }, { id: "stop", title: say("直到手动恢复", "Until I resume"), symbol: "pause.circle" }] },
    "-",
    recent.length
      ? { title: say("最近用过", "Recently used"), symbol: "clock.arrow.circlepath", items: recent.map((s) => ({ id: `use ${s.id}`, title: s.name, symbol: "text.quote", ...(s.keyword && { note: s.keyword }) })) }
      : { title: say("最近用过", "Recently used"), symbol: "clock.arrow.circlepath", off: true },
    { command: "search", title: say("搜索片段", "Search snippets"), symbol: "magnifyingglass" }, "-",
    { command: "new", title: say("新建片段", "New snippet"), symbol: "plus" }, { id: "copied", title: say("将刚复制的内容存为片段", "Save copied text as snippet"), symbol: "doc.on.clipboard" }, "-",
    { command: "library", symbol: "macwindow" },
  ];
}

export async function picked(id: string, use: (id: string) => unknown): Promise<unknown> {
  const [what, which] = id.split(" ");
  if (what === "use") return use(which!);
  if (what === "copied") return openCommand("new", { text: (await clipboard.current()) ?? "" });
  return pause(what === "resume" ? 0 : what === "hour" ? 60 : undefined);
}

/** 展不开时带个记号，不用点开就看得出来。 */
export const barOf = (problem: string | null): BarContent =>
  paused() ? { parts: [{ icon: "assets/bar.svg" }, { symbol: "pause.fill" }], tip: pauseNote() }
    : problem ? { parts: [{ icon: "assets/bar.svg" }, { symbol: "exclamationmark.triangle.fill" }], tip: problem }
    : { tip: say("文字片段", "Snippets") };
