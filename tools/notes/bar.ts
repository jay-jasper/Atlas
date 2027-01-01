// 菜单栏图标：点击新建，中键打开最近一条，右键列最近几条。
import { type BarItem, menuBar, openCommand, say } from "atlas-sdk";
import { effect, untracked } from "nsh";
import { ask, type Note, round, titleOf } from "./store";

const MOST = 8;
export const menuOf = (notes: Note[]): BarItem[] => [
  { command: "write", title: say("新笔记", "New note"), symbol: "pencil" }, "-",
  ...notes.map((one) => ({ id: `open ${one.id}`, title: titleOf(one.text), symbol: one.pinned ? "pin" : "doc" })), "-",
  { command: "list", symbol: "list.bullet" }, { command: "gone", symbol: "trash" },
];
const open = (id: string) => openCommand("write", { id });
export function keepBar(): void {
  menuBar.onItem((id) => open(id.slice("open ".length)));
  // 置顶的排在前面，不一定是最近的，所以另外挑
  menuBar.onMiddle(async () => {
    const [last] = await ask("gone IS NULL AND at = (SELECT max(at) FROM notes WHERE gone IS NULL)", [], 1);
    return last ? open(last.id) : openCommand("write");
  });
  effect(() => {
    void round();
    if (menuBar.on()) untracked(() => void ask("gone IS NULL", [], MOST).then((notes) => menuBar.menu(menuOf(notes)), (error: unknown) => console.warn(String(error))));
  });
}
