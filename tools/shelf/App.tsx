import { closePanel, openShelf, say, selection, setProblem, setting, type Shelf, type ShelfNews, toast, tool, why, widget } from "atlas-sdk";
import { effect } from "nsh";

const settings = () => ({ shake: setting<boolean>("shake") !== false, keep: setting<boolean>("keep") === true });
function heard({ count, problem }: ShelfNews): void {
  if (problem) setProblem(why(problem));
  if (count === undefined) return;
  widget.set({ rows: count ? [{ id: "show", title: say(`架子上有 ${count} 件`, `${count} on the shelf`) }] : [], empty: say("架子是空的。拖着东西晃一晃就出现", "The shelf is empty. Shake while dragging to open it") });
}
let shelf: Promise<Shelf> | undefined;
/** 没开就先开。断了、没开成的，下次用到时再开。 */
function open(): Promise<Shelf> {
  if (shelf) return shelf;
  setProblem(null);
  const mine = openShelf(settings(), heard, (code) => {
    if (shelf !== mine) return;
    shelf = undefined;
    setProblem(why(code));
  });
  mine.catch(() => { if (shelf === mine) shelf = undefined; });
  return (shelf = mine);
}
widget.onPick(async () => { await (await open()).toggle(); });
tool({
  show: { async run() { closePanel(); await (await open()).toggle(); } },
  add: {
    async run(input) {
      const got = input.files?.length || input.text ? input : await selection.read();
      if (!got.files?.length && !got.text?.trim()) return toast(say("先选中文件或文字", "Select some files or text first"), true);
      closePanel();
      await (await open()).add(got.files?.length ? { files: got.files } : { text: got.text });
    },
  },
  clear: { async run() { await (await open()).clear(); toast(say("清空了，原来的文件没动", "Cleared. Your files are untouched")); } },
}, () => {
  effect(() => {
    const now = settings();
    open().then((one) => one.set(now)).catch((error: Error) => setProblem(error.message));
  });
});
