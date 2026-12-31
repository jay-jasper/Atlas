import { expect, test } from "nsh/test";
import { forWindows } from "../../sdk/src/words";
import { filled } from "./text";

test("Windows 上换成那边的按键和名字", () => {
  expect(["⌘K 更多", "⌘↩ Copy only", "⌘回车 只复制", "它也用 ⌃⌥。", "按 ⌘ 加数字", "⌃⌥⌘V", "Show in Finder", "没有要换的"].map(forWindows)).toEqual([
    "Ctrl+K 更多", "Ctrl+Enter Copy only", "Ctrl+回车 只复制", "它也用 Ctrl+Alt。", "按 Ctrl 加数字", "Ctrl+Alt+Ctrl+V", "Show in File Explorer", "没有要换的",
  ]);
});

test("只换文案，不换填进去的内容", () => {
  const say = (options?: object) => { const { name, count } = options as { name: string; count: number }; return `macOS 不让用 ${name}，${count} 个，按 ⌘K`; };
  expect(filled({ name: "macOS $& ⌘", count: 2 }, say)).toBe("Windows 不让用 macOS $& ⌘，2 个，按 Ctrl+K");
});
