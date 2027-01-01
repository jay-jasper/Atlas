import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

const one = (name: string, more: object = {}) => ({ path: `/Users/me/Downloads/${name}`, name, folder: false, size: 10, added: 1, changed: 1, ...more });
async function start(os: "macos" | "windows") {
  const atlas = fake({
    manifest, "files.list": [one("合同.pdf", { added: 2 }), one("包.zip")], "files.icons": [null, null], "files.unfinished": null,
    "files.tags": ({ paths }: { paths: string[] }) => paths.map((path) => (path.endsWith("zip") ? ["工作"] : [])), "files.setTags": ({ tags }: { tags: string[] }) => tags, "files.print": true,
  });
  const app = await open("./App.tsx", { platform: os, width: 800, height: 440, host: atlas.host });
  await app.host.send("run", { command: "list", input: null } as never);
  await app.waitFor("合同.pdf");
  const titles = () => (app.host.calls().filter((call) => call.name === "ui.set").map((call) => call.data as { actions?: { title: string }[] }).filter((data) => data.actions).at(-1)?.actions ?? []).map((action) => action.title);
  return { app, atlas, titles, query: (text: string) => app.host.send("query", { text } as never), key: (key: string) => app.host.send("key", { key } as never), act: (title: string) => app.host.send("act", { title } as never) };
}
test("按标签也找得到；加一个新标签，再去掉", async () => {
  const { app, atlas, query, key, act } = await start("macos");
  await query("工作");
  expect([app.shows("包.zip"), app.shows("合同.pdf")]).toEqual([true, false]);
  await query("合同");
  await act("标签…");
  await query("要交的");
  await key("enter");
  await query("要交的");
  await key("enter");
  expect(atlas.calls("files.setTags")).toEqual([{ path: "/Users/me/Downloads/合同.pdf", tags: ["要交的"] }, { path: "/Users/me/Downloads/合同.pdf", tags: [] }]);
});
test("PDF 能打印，压缩包不能；Windows 上两样都没有", async () => {
  const mac = await start("macos");
  await mac.query("包");
  expect([mac.titles().includes("打印…"), mac.titles().includes("标签…")]).toEqual([false, true]);
  await mac.query("合同");
  await mac.act("打印…");
  expect(mac.atlas.calls("files.print")).toEqual([{ path: "/Users/me/Downloads/合同.pdf" }]);
  const windows = await start("windows");
  await windows.query("合同");
  expect(windows.titles().filter((title) => title.endsWith("…"))).toEqual(["移到…"]);
  expect(windows.atlas.calls("files.tags")).toEqual([]);
});
