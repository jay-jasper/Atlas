import { expect, test } from "nsh/test";
import manifest from "./atlas.json";
import { NAMES, split } from "./yield";

test("装了的在前，没装的也有名字，自己加的认编号", () => {
  const { here, missing } = split(["com.utmapp.UTM", "com.parallels.desktop.console", "a.b"], [{ id: "com.parallels.desktop.console", name: "Parallels Desktop", icon: "x" }, { id: "com.utmapp.UTM", name: "com.utmapp.UTM", icon: null }]);
  expect([here.map((one) => one.name), missing.map((one) => one.name)]).toEqual([["Parallels Desktop"], ["UTM", "a.b"]]);
});
test("清单里默认的每一个都有名字", () => {
  // Mac 和 Windows 各有一份
  expect(manifest.settings.filter((one) => one.id === "yield").flatMap((one) => one.default as unknown as string[])).toEqual(Object.keys(NAMES));
});
