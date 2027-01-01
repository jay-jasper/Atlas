import { expect, open, test } from "nsh/test";

test("撤销删除：快捷键一起回来", async () => {
  const calls: [string, any][] = [];
  const note = (name: string, answer: unknown) => async (data: unknown) => (calls.push([name, data]), answer);
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1120, height: 740, storage: { started: "yes", saved: JSON.stringify([{ id: "custom-a", title: "左窄", frame: [0, 0, 0.4, 1] }]) }, host: { handlers: {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": null, "settings.all": { ignore: [] }, "windows.snap": null,
    "commands.hotkeyList": [{ id: "custom-a", title: "左窄", keys: "ctrl+alt+w", problem: null }], "commands.setHotkey": note("key", true), "commands.save": note("save", true), "commands.delete": note("delete", true),
    "windows.status": { allowed: "all", systemSnap: false }, "windows.list": [],
    "windows.front": { id: 1, app: "dev.atlas.app", name: "Atlas", bounds: [0, 0, 900, 600], screen: 0, screens: [{ frame: [0, 0, 1440, 900], area: [0, 25, 1440, 875] }] },
  } } } as never);
  await app.host.send("run", { command: "studio", input: null });
  await app.press("label:编辑“左窄”");
  await app.press("label:删除");
  await app.press("label:删除");
  await app.press("label:撤销");
  await app.waitFor("label:编辑“左窄”");
  expect(calls.map(([name, data]) => [name, data.id, data.keys])).toEqual([["delete", "custom-a", undefined], ["save", "custom-a", undefined], ["key", "custom-a", "ctrl+alt+w"]]);
});
