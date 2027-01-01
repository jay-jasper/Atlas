import { closePanel, menuBar, openShelf, say, selection, setProblem, setting, type Shelf, type ShelfNews, toast, tool, why, widget } from "atlas-sdk";
import { effect, signal } from "nsh";
import { barNow } from "./bar";

const settings = () => ({ shake: setting<boolean>("shake") !== false, keep: setting<boolean>("keep") === true });
const onShelf = signal<number | null>(null);
function heard({ count, problem }: ShelfNews): void {
  if (problem) setProblem(why(problem));
  if (count === undefined) return;
  onShelf.set(count);
  widget.set({ rows: count ? [{ id: "show", title: say(`架子上有 ${count} 件`, `${count} item${count === 1 ? "" : "s"} on the shelf`) }] : [], empty: say("架子是空的。拖动时晃一晃鼠标，架子就会出现。", "The shelf is empty. Shake while dragging to open it.") });
}
let shelf: Promise<Shelf> | undefined;
/** 没开就先开。断了、没开成的，下次用到时再开。 */
function open(): Promise<Shelf> {
  if (shelf) return shelf;
  setProblem(null);
  const mine = openShelf(settings(), heard, (code) => {
    if (shelf !== mine) return;
    shelf = undefined;
    onShelf.set(null);
    setProblem(why(code));
  });
  mine.catch(() => { if (shelf === mine) shelf = undefined; });
  return (shelf = mine);
}
widget.onPick(async () => { await (await open()).toggle(); });
menuBar.onDrop(async (files) => { await (await open()).add({ files }); });
tool({
  show: { async run() { closePanel(); await (await open()).toggle(); } },
  add: {
    async run(input) {
      const got = input.files?.length || input.text ? input : await selection.read();
      if (!got.files?.length && !got.text?.trim()) return toast(say("请先选中文件或文字", "Select some files or text first"), true);
      closePanel();
      await (await open()).add(got.files?.length ? { files: got.files } : { text: got.text });
    },
  },
  clear: { async run() { await (await open()).clear(); toast(say("已清空，原来的文件不变", "Cleared. Your original files are unchanged.")); } },
}, () => {
  effect(() => { if (menuBar.on()) menuBar.set(barNow(onShelf())); });
  effect(() => {
    const now = settings();
    open().then((one) => one.set(now)).catch((error: Error) => setProblem(error.message));
  });
});
