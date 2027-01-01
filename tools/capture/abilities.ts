// 给 AI 和“连着做”用的：认字、找截图。不替它截屏，免得它随时看到屏幕上有什么。
import { abilities } from "atlas-sdk";
import { ask, load, shots, texts, unread } from "./shots";

const PICTURE = /\.(png|jpe?g|heic|heif|tiff?|gif|bmp|webp)$/i;
const MOST = 5000;
/** 整次返回的不能超过 256 KB。 */
const ALL = 60_000;
abilities({
  async text({ files }, run) {
    const images: object[] = [];
    let left = ALL;
    for (const file of files as string[]) {
      if (run.stopped) break;
      if (!PICTURE.test(file)) { images.push({ file, failed: "This isn't an image." }); continue; }
      const [one] = await ask<{ text: string }[]>("read", file);
      const text = (one?.text ?? "").slice(0, left);
      left -= text.length;
      images.push({ file, text, ...(text.length < (one?.text.length ?? 0) && { cut: true }) });
    }
    return { images };
  },
  async search({ text, limit }) {
    await load();
    const words = String(text).toLowerCase().split(/\s+/).filter(Boolean);
    const found = (shots() ?? []).filter((s) => !s.video && words.every((word) => `${s.path.split("/").at(-1)} ${texts()[s.path] ?? ""}`.toLowerCase().includes(word)));
    const each = Math.min(MOST, Math.floor(ALL / limit));
    // 还有没认完的，告诉它过一会儿再找
    return { total: found.length, unread: unread(), items: found.slice(0, limit).map((s) => ({ file: s.path, made: new Date(s.at).toISOString(), text: (texts()[s.path] ?? "").slice(0, each) })) };
  },
});
