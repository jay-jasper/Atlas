import { expect, test } from "nsh/test";
import { forWindows } from "../../sdk/src/words";

test("Windows 上换成那边的按键和名字", () => {
  expect(["⌘K 更多", "⌘↩ Copy only", "⌘回车 只复制", "它也用 ⌃⌥。", "按 ⌘ 加数字", "⌃⌥⌘V", "Show in Finder", "没有要换的"].map(forWindows)).toEqual([
    "Ctrl+K 更多", "Ctrl+Enter Copy only", "Ctrl+回车 只复制", "它也用 Ctrl+Alt。", "按 Ctrl 加数字", "Ctrl+Alt+Ctrl+V", "Show in File Explorer", "没有要换的",
  ]);
});
