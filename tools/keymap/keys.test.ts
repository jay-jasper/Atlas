import { expect, test } from "nsh/test";
import { parseKeys, showKeys } from "../shared/keys";

test("两种写法都认，写回来一样", () => {
  for (const text of ["⌘⇧K", "cmd+shift+k", "shift + command + K", "⇧⌘k"]) expect(showKeys(parseKeys(text)!)).toBe("⇧⌘K");
  expect(["ctrl+left", "f5", "⌥space", "cmd+=", "⌘+", "ctrl", "", "cmd+啊"].map((t) => { const c = parseKeys(t); return c && showKeys(c); })).toEqual(["⌃←", "F5", "⌥␣", "⌘=", null, null, null, null]);
});
