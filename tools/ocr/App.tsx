import { clipboard, closePanel, files, program, say, selection, setting, toast, tool } from "atlas-sdk";

const none = () => toast(say("没有认出文字，剪贴板没动", "No text found. The clipboard is unchanged"), true);
async function copy(text: string): Promise<void> {
  if (!text.trim()) return none();
  await clipboard.write({ text });
  toast(say(`已复制 ${[...text].length} 个字`, `Copied ${[...text].length} characters`));
}
async function show(file: string, at?: string): Promise<void> {
  const done = await program.run("ocr", ["show", file, ...(at ? [at] : [])], { seconds: 86_400 });
  if (done.code !== 0) return toast(done.err.trim(), true);
  const last = done.out.trim();
  if (last) await copy((JSON.parse(last) as { copy: string }).copy);
}
tool({
  area: {
    async run() {
      closePanel();
      const found = await program.json<{ text: string; file: string } | null>("ocr", ["area"], { seconds: 3600 });
      if (!found) return;
      if (!found.text.trim()) return none();
      if (setting<string>("after") === "show") return show(found.file);
      await copy(found.text);
    },
  },
  read: {
    async run(input) {
      closePanel();
      const paths = input.files ?? (await selection.read().catch(() => null))?.files ?? (await files.pick({ types: ["png", "jpg", "jpeg", "heic", "tiff", "gif", "webp"], many: true }));
      if (paths.length === 1) return show(paths[0]!, input.text);
      if (paths.length) await copy(await program.json<string>("ocr", ["text", ...paths], { seconds: 300 }));
    },
  },
});
