import { closePanel, program, type Running, selection, toast, tool } from "atlas-sdk";

let helper: Promise<Running> | undefined;
const start = () =>
  (helper ??= program.start<{ problem?: string; said?: string }>("pin", ["stay"], {
    message: (m) => (m.problem ? toast(m.problem, true) : m.said && toast(m.said)),
    end({ err }) {
      helper = undefined;
      if (err.trim()) toast(err.trim(), true);
    },
  }));
const tell = async (what: string, more: Record<string, unknown> = {}) => {
  closePanel();
  await (await start()).send({ do: what, ...more });
};
/** 截图交来的第四个位置是它在屏幕上原来的地方。 */
const placeOf = (text?: string): number[] | undefined => {
  try {
    const at: unknown = JSON.parse(text ?? "");
    return Array.isArray(at) && at.length === 4 ? (at as number[]) : undefined;
  } catch {
    return undefined;
  }
};
tool({
  clipboard: { run: () => tell("clipboard") },
  file: {
    async run(input) {
      const files = input.files ?? (await selection.read()).files ?? [];
      if (!files.length) return tell("clipboard");
      for (const file of files.slice(0, 10)) await tell("file", { file, at: files.length === 1 ? placeOf(input.text) : undefined });
    },
  },
  back: { run: () => tell("back") },
  click: { run: () => tell("click") },
  hide: { run: () => tell("hide") },
}, async () => {
  // 上次贴着的，打开 Atlas 就回来；一张都没有就不开程序
  if ((await program.json<number>("pin", ["count"])) > 0) await start();
});
