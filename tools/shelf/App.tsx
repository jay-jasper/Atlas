import { closePanel, program, type Running, say, selection, setProblem, setting, toast, tool, widget } from "atlas-sdk";
import { effect } from "nsh";

let count = 0;
let helper: Promise<Running> | undefined;
const connect = () =>
  (helper ??= program.start<{ count?: number; problem?: string }>("shelf", ["stay"], {
    message(m) {
      if (m.problem) setProblem(m.problem);
      if (m.count === undefined) return;
      count = m.count;
      widget.set({ rows: count ? [{ id: "show", title: say(`架子上有 ${count} 件`, `${count} on the shelf`) }] : [], empty: say("架子是空的。拖着东西晃一晃就出现", "The shelf is empty. Shake while dragging to open it") });
    },
    end({ err }) { helper = undefined; if (err.trim()) setProblem(err.trim()); },
    keep: true,
  }));
const send = async (message: object) => (await connect()).send(message);
widget.onPick(() => send({ toggle: true }));
tool({
  show: { async run() { closePanel(); await send({ toggle: true }); } },
  add: {
    async run(input) {
      const got = input.files?.length || input.text ? input : await selection.read();
      if (!got.files?.length && !got.text?.trim()) return toast(say("先选中文件或文字", "Select some files or text first"), true);
      closePanel();
      await send({ files: got.files ?? [], text: got.files?.length ? "" : got.text });
    },
  },
  clear: { async run() { await send({ clear: true }); toast(say("清空了，原来的文件没动", "Cleared. Your files are untouched")); } },
}, () => {
  effect(() => void send({ shake: setting<boolean>("shake") !== false, keep: setting<boolean>("keep") === true }));
});
