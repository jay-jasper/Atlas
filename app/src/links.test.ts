import { expect, test } from "nsh/test";
import { parseLink } from "./links";

test("认出命令、文字和文件", () => {
  expect(parseLink("atlas://run/atlas.json/format?text=%7B%7D")).toEqual({ id: "atlas.json/format", input: { text: "{}", files: undefined } });
  expect(parseLink("atlas://run/atlas.imgsmall/shrink?file=%2Fa%20b%2F1%262.png&file=%2Fc.png&file=..%2Fx")!.input!.files).toEqual(["/a b/1&2.png", "/c.png"]);
  expect(parseLink("atlas://run/atlas.pdf/edit")).toEqual({ id: "atlas.pdf/edit", input: null });
});
test("别的都不认", () => {
  for (const bad of ["https://run/a/b", "atlas://open/a/b", "atlas://run/a", "x"]) expect(parseLink(bad)).toBe(null);
});
