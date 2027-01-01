import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

const MADE = { path: "/held/好.png", kind: "image", size: 1, width: 10, height: 10 };
/** `here` 是模型下载过没有；`answer` 是小窗里点了第几个。下载要等 `finish`。 */
async function start(platform: "macos" | "windows", { here = false, answer = 0 as number | null } = {}) {
  let down: { id: string; done: () => void; fail: (why: string) => void } | undefined;
  const atlas = fake({
    manifest, handed: ["/图", "/held"], "ui.ask": answer, "screen.pick": { path: "/held/框.png", kind: "image", size: 1 }, "held.keep": ({ beside, add }: any) => beside.replace(".png", `${add}.png`),
    "image.cutout": ({ download, job }: any) => {
      if (here || platform === "macos") return MADE;
      if (!download) throw new Error("failed:cutout.download");
      return new Promise((done, fail) => { down = { id: job, done: () => { here = true; done(MADE); }, fail: (why) => fail(new Error(why)) }; });
    },
    "job.stop": ({ id }: any) => { if (down?.id === id) down?.fail("failed:stopped"); },
  });
  const app = await open("./App.tsx", { platform, locale: "zh-CN", width: 800, height: 560, host: atlas.host } as never);
  const progress = (at: number) => app.host.send("job", { id: down!.id, what: { progress: at } } as never);
  return { app, atlas, progress, down: () => down, run: (command: string, files?: string[]) => app.host.send("run", { command, input: files ? { files } : null } as never), asked: () => atlas.calls("image.cutout").map((one) => one.download === true) };
}

test("Windows 上截屏抠图：没下载过先问，同意了下载，下完接着抠好、复制", async () => {
  const { app, atlas, run, down, asked, progress } = await start("windows");
  await run("area");
  await app.waitUntil(() => down() !== undefined);
  expect(atlas.calls("ui.ask")).toEqual([{ text: "需要先下载抠图模型（约 117 MB），之后可离线使用。现在下载吗？", options: ["下载", "以后再说"] }]);
  await app.wait(450);
  await progress(0.42);
  await app.wait(30);
  expect([atlas.calls("ui.progress").at(-1), atlas.calls("activity.set").at(-1)!.progress]).toEqual([{ text: "正在下载抠图模型，42%", cancel: true }, 0.42]);
  await progress(1);
  down()!.done();
  await app.waitUntil(() => atlas.toasts().length === 1);
  expect([asked(), atlas.calls("clipboard.write").length, atlas.toasts(), atlas.calls("ui.progress").at(-1).text, atlas.calls("activity.set").at(-1)!.title]).toEqual([[false, true], 1, ["抠图完成，已复制"], null, ""]);
});
test("不下载就什么都不做，截的图也放掉；下载失败说清楚；Mac 上不问", async () => {
  const no = await start("windows", { answer: 1 });
  await no.run("area");
  await no.app.waitUntil(() => no.atlas.calls("held.release").length === 1);
  expect([no.asked(), no.atlas.toasts()]).toEqual([[false], []]);
  const bad = await start("windows");
  await bad.run("area");
  await bad.app.waitUntil(() => bad.down() !== undefined);
  bad.down()!.fail("failed:sum");
  await bad.app.waitUntil(() => bad.atlas.toasts().length === 1);
  expect(bad.atlas.toasts()).toEqual(["模型下载失败，请重试"]);
  const mac = await start("macos");
  await mac.run("area");
  await mac.app.waitUntil(() => mac.atlas.toasts().length === 1);
  expect([mac.asked(), mac.atlas.calls("ui.ask").length]).toEqual([[false], 0]);
});
test("选图片的界面：写清楚多大，点了才下，断了能重试，下完接着抠剩下的", async () => {
  const { app, run, down, asked, progress } = await start("windows");
  await run("file", ["/图/甲.png", "/图/乙.png"]);
  await app.press("role:button[抠 2 张]");
  await app.waitFor("需要先下载抠图模型（约 117 MB），之后可离线使用");
  expect(asked()).toEqual([false]);
  await app.press("role:button[下载]");
  await app.waitUntil(() => down() !== undefined);
  await progress(0.3);
  await app.waitFor("正在下载抠图模型，30%");
  down()!.fail("failed:sum");
  await app.waitFor("模型下载失败，请重试");
  const old = down();
  await app.press("role:button[重试]");
  await app.waitUntil(() => down() !== old);
  await progress(1);
  down()!.done();
  await app.waitFor("role:button[在文件资源管理器中显示]");
  expect([asked(), app.shows("id:download")]).toEqual([[false, true, true, false], false]);
});
test("下载到一半能停，停了不算失败的图", async () => {
  const { app, run, down } = await start("windows");
  await run("file", ["/图/甲.png"]);
  await app.press("role:button[抠图]");
  await app.press("role:button[下载]");
  await app.waitUntil(() => down() !== undefined);
  await app.press("role:button[停止]");
  await app.waitFor("role:button[抠图]");
  expect(app.shows("id:download")).toBe(false);
});
