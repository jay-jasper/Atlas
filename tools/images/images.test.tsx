import { expect, open, test } from "nsh/test";

const DOT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
async function start(found: string[] = []) {
  const said: [string, any][] = [];
  const ran = (what: string) => said.filter(([one]) => one === what).map(([, data]) => data);
  let id = 0;
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": async (data: any) => (said.push(["toast", data.text]), null), "settings.all": {}, "commands.hotkeyList": [], "selection.current": { files: found },
    "db.run": async (steps: any) => steps.map(() => []),
    "program.run": async ({ args, input }: any) => {
      const [what, ...rest] = args;
      said.push([what, input ? JSON.parse(input) : rest]);
      const out = what === "looks" ? rest.map((path: string) => (path.includes("坏") ? { path, failed: "不是能打开的图片" } : { path, size: 1000_000, width: 400, height: 300, image: DOT }))
        : what === "try" ? { file: "/试/1.jpg", size: 250_000, width: 400, height: 300, note: "" } : what === "views" ? { before: DOT, after: DOT } : true;
      return { code: 0, out: JSON.stringify(out), err: "" };
    },
    "program.start": async () => ++id,
    "program.write": async (data: any) => (said.push(["work", JSON.parse(data.text)]), true),
    "program.stop": async () => (said.push(["stop", id]), null),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1000, height: 720, host: { handlers } } as never);
  const run = (command: string, files?: string[]) => app.host.send("run", { command, input: files ? { files } : null } as never);
  const finish = (done: unknown[]) => app.host.send("program.line", { id, line: JSON.stringify({ done }) } as never);
  return { app, ran, run, finish };
}

test("换活不用重新选图；做完写着省了多少，再换一件从头算", async () => {
  const { app, ran, run, finish } = await start();
  await run("convert", ["/图/甲.heic", "/图/乙.png", "/图/说明.txt"]);
  await app.waitFor("role:button[转换 2 张]");
  await app.waitUntil(() => app.shows("小了 75%"));
  await run("shrink");
  await app.waitFor("role:button[压缩 2 张]");
  await app.waitUntil(() => ran("try").at(-1).job === "shrink");
  expect(ran("try").at(-1)).toEqual({ job: "shrink", quality: 0.72, limit: 0, replace: false, file: "/图/甲.heic" });
  await app.press("role:button[压缩 2 张]");
  await app.waitUntil(() => ran("work").length === 1);
  expect(ran("work")[0].files).toEqual(["/图/甲.heic", "/图/乙.png"]);
  await finish([{ file: "/图/甲.heic", out: "/图/甲 小.heic", size: 400_000, note: "" }, { file: "/图/乙.png", failed: "压不到这么小" }]);
  await app.waitFor("做好 1 张，省了 600 KB\n1 张没成");
  expect(app.shows("压不到这么小")).toBe(true);
  await app.press("role:radio[水印]");
  await app.waitFor("role:button[加到 2 张图上]");
  expect(app.shows("压不到这么小")).toBe(false);
});
test("刚打开没有哪张像选中的；从别处交来的换掉手上的", async () => {
  const { app, run } = await start(["/图/甲.jpg", "/图/乙.jpg"]);
  await run("shrink");
  await app.waitFor("role:button[压缩 2 张]");
  type Node = NonNullable<ReturnType<typeof app.accessibility>>;
  const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
  const chosen = () => flat(app.accessibility()).filter((n) => n.role === "option" && n.selected).map((n) => n.name);
  expect([app.count("role:option"), chosen()]).toEqual([2, []]);
  await app.press("role:option[乙.jpg]");
  expect(chosen()).toEqual(["乙.jpg"]);
  await run("shrink", ["/图/丙.jpg"]);
  await app.waitFor("role:button[压缩 1 张]");
});
test("水印没写字不试也不做；打不开的、这件事做不了的不算在内", async () => {
  const { app, ran, run } = await start();
  await run("watermark", ["/图/甲.jpg", "/图/动图.gif", "/图/坏.png"]);
  await app.waitFor("role:button[加到 1 张图上]");
  await app.press("role:button[加到 1 张图上]");
  expect([ran("work").length, ran("try").length]).toEqual([0, 0]);
  await app.type("label:水印的字", "样张");
  await app.waitUntil(() => ran("try").length > 0);
  expect(ran("try").at(-1).text).toBe("样张");
  await app.press("role:button[加到 1 张图上]");
  await app.waitUntil(() => ran("work").length === 1);
  expect(ran("work")[0].files).toEqual(["/图/甲.jpg"]);
});
test("PDF 按排好的先后；替换过原图以后，大小重新读", async () => {
  const { app, ran, run, finish } = await start();
  await run("convert", ["/图/甲.jpg", "/图/乙.jpg"]);
  await app.press("role:radio[PDF]");
  await app.press("role:button[往后挪 甲.jpg]");
  await app.press("role:button[合成一个 PDF]");
  await app.waitUntil(() => ran("work").length === 1);
  expect(ran("work")[0].files).toEqual(["/图/乙.jpg", "/图/甲.jpg"]);
  await finish([{ file: "/图/乙.jpg", out: "/图/乙.pdf", size: 9, note: "第 1 页" }, { file: "/图/甲.jpg", out: "", note: "第 2 页" }]);
  await app.waitFor("PDF 做好了，2 页");
  await run("shrink");
  await app.press("role:switch[替换原来的图片]");
  await app.press("role:button[压缩 2 张]");
  await app.waitUntil(() => ran("work").length === 2);
  expect(ran("work")[1].replace).toBe(true);
  const before = ran("looks").length;
  await finish([{ file: "/图/乙.jpg", out: "/图/乙.jpg", size: 1, note: "" }, { file: "/图/甲.jpg", out: "/图/甲.jpg", size: 1, note: "" }]);
  await app.waitFor("role:button[接着处理做好的]");
  await app.press("role:radio[更小]");
  await app.waitUntil(() => ran("looks").length > before);
});
