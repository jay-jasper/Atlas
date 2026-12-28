import { closePanel, program, say, selection, setting, toast, tool } from "atlas-sdk";

async function redact(file = "", at = ""): Promise<void> {
  closePanel();
  const done = await program.run("redact", ["show", setting<boolean>("faces") === false ? "no" : "faces", file, at], { seconds: 86_400 });
  if (done.code !== 0) return toast(done.err.trim(), true);
  const last = done.out.trim() ? (JSON.parse(done.out) as { done: string } | null) : null;
  if (last) toast(last.done === "copy" ? say("打码后的图已复制", "Copied the redacted image") : say("已存到 图片/Atlas", "Saved to Pictures/Atlas"));
}
tool({
  area: { run: () => redact() },
  file: { run: async (input) => redact(input.files?.[0] ?? (await selection.read().catch(() => null))?.files?.[0], input.text) },
});
