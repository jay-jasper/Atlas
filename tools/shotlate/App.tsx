import { clipboard, closePanel, program, say, selection, setting, toast, tool } from "atlas-sdk";

async function translate(file = "", at = ""): Promise<void> {
  closePanel();
  const done = await program.run("shotlate", ["show", setting<string>("mine") ?? "zh-Hans", setting<string>("other") ?? "en", file, at], { seconds: 86_400 });
  if (done.code !== 0) return toast(done.err.trim(), true);
  const last = done.out.trim() ? (JSON.parse(done.out) as { copy?: string; copied?: boolean } | null) : null;
  if (last?.copy) await clipboard.write({ text: last.copy });
  if (last) toast(say("已复制", "Copied"));
}
tool({
  area: { run: () => translate() },
  file: { run: async (input) => translate(input.files?.[0] ?? (await selection.read().catch(() => null))?.files?.[0], input.text) },
});
