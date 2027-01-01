import { expect, open, test } from "nsh/test";

const DOT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
type Data = Record<string, any>;
async function start(found: string[] = []) {
  const said: [string, Data][] = [];
  const ran = (what: string) => said.filter(([one]) => one === what).map(([, data]) => data);
  /** 动手做的先停着，由测试说做成什么样。 */
  const going = new Map<string, (made: unknown) => void>();
  const held = (name: string) => (data: Data) => (said.push([name, data]), Promise.resolve({ path: `/held/${said.length}.jpg`, kind: "image", size: 1, width: 4, height: 3 }));
  const work = (data: Data) => new Promise((resolve, reject) => {
    said.push(["work", data]);
    going.set(data.path ?? data.paths[0], (made) => (typeof made === "string" ? reject(new Error(made)) : resolve(made)));
  });
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.toast": async (data: any) => (said.push(["toast", data.text]), null), "settings.all": {}, "commands.hotkeyList": [], "selection.current": { files: found },
    "db.run": async (steps: any) => steps.map(() => []),
    "held.release": async (data: Data) => (said.push(["release", data]), null), "job.stop": async (data: Data) => (said.push(["stop", data]), null),
    "files.info": async ({ paths }: any) => (said.push(["looks", paths]), paths.map((path: string) => ({ path, size: 1000_000 }))),
    "image.info": async ({ path }: any) => { if (path.includes("坏")) throw new Error("failed:notImage"); return { width: 400, height: 300, count: 1 }; },
    "image.thumb": async () => DOT, "image.view": held("view"), "pdf.fromImages": work,
    "image.make": (data: Data) => (data.beside || data.replace ? work(data) : (said.push(["try", data]), Promise.resolve({ path: "/held/试.jpg", size: 250_000, width: 400, height: 300, old: 1000_000 }))),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1000, height: 720, host: { handlers } } as never);
  const run = (command: string, files?: string[]) => app.host.send("run", { command, input: files ? { files } : null } as never);
  const finish = (path: string, made: unknown) => going.get(path)!(made);
  return { app, ran, run, finish };
}

test("换活不用重新选图；做完写着省了多少，再换一件从头算", async () => {
  const { app, ran, run, finish } = await start();
  await run("convert", ["/图/甲.heic", "/图/乙.png", "/图/说明.txt"]);
  await app.waitFor("role:button[转换 2 张]");
  await app.waitUntil(() => app.shows("减少 75%"));
  await run("shrink");
  await app.waitFor("role:button[压缩 2 张]");
  await app.waitUntil(() => ran("try").at(-1)?.smaller === true);
  // 只试试的不碰用户的文件夹
  expect(ran("try").at(-1)).toMatchObject({ path: "/图/甲.heic", smaller: true, quality: 0.72, steps: [] });
  await app.press("role:button[压缩 2 张]");
  await app.waitUntil(() => ran("work").length === 2);
  expect(ran("work").map((one) => [one.path, one.beside, one.add, one.replace])).toEqual([["/图/甲.heic", "/图/甲.heic", " 小", undefined], ["/图/乙.png", "/图/乙.png", " 小", undefined]]);
  finish("/图/甲.heic", { path: "/图/甲 小.heic", size: 400_000, width: 4, height: 3, old: 1000_000 });
  finish("/图/乙.png", "failed:notSmallEnough");
  await app.waitFor("已完成 1 张，节省 600 KB\n1 张失败");
  expect(app.shows("无法压缩到此大小")).toBe(true);
  await app.press("role:radio[水印]");
  await app.waitFor("role:button[为 2 张添加水印]");
  expect(app.shows("无法压缩到此大小")).toBe(false);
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
  await app.waitFor("role:button[为 1 张添加水印]");
  await app.press("role:button[为 1 张添加水印]");
  expect([ran("work").length, ran("try").length]).toEqual([0, 0]);
  await app.type("label:水印文字", "样张");
  await app.waitUntil(() => ran("try").length > 0);
  expect(ran("try").at(-1)!.steps).toEqual([{ do: "mark", size: 0.2, alpha: 0.6, place: "bottom-right", text: "样张", color: "#FFFFFF" }, { do: "strip" }]);
  await app.press("role:button[为 1 张添加水印]");
  await app.waitUntil(() => ran("work").length === 1);
  expect(ran("work")[0]!.path).toBe("/图/甲.jpg");
});
test("PDF 按排好的先后；替换过原图以后，大小重新读", async () => {
  const { app, ran, run, finish } = await start();
  await run("convert", ["/图/甲.jpg", "/图/乙.jpg"]);
  await app.press("role:radio[PDF]");
  await app.press("role:button[后移 甲.jpg]");
  await app.press("role:button[合成一个 PDF]");
  await app.waitUntil(() => ran("work").length === 1);
  expect(ran("work")[0]!.paths).toEqual(["/图/乙.jpg", "/图/甲.jpg"]);
  finish("/图/乙.jpg", { path: "/图/乙.pdf", size: 9, pages: 2 });
  await app.waitFor("PDF 已生成，共 2 页");
  await run("shrink");
  await app.press("role:switch[替换原图]");
  await app.press("role:button[压缩 2 张]");
  await app.waitUntil(() => ran("work").length === 3);
  expect(ran("work").slice(1).map((one) => [one.replace, one.beside])).toEqual([["/图/乙.jpg", undefined], ["/图/甲.jpg", undefined]]);
  const before = ran("looks").length;
  for (const path of ["/图/乙.jpg", "/图/甲.jpg"]) finish(path, { path, size: 1, width: 4, height: 3, old: 1000_000 });
  await app.waitFor("role:button[继续处理这些图片]");
  await app.press("role:radio[更小]");
  await app.waitUntil(() => ran("looks").length > before);
});
test("同时做三张；取消就都停下，后面的不再开始", async () => {
  const { app, ran, run } = await start();
  await run("convert", ["/图/甲.jpg", "/图/乙.jpg", "/图/丙.jpg", "/图/丁.jpg"]);
  await app.waitUntil(() => app.shows("减少 75%"));
  const stops = ran("stop").length;
  await app.press("role:button[转换 4 张]");
  await app.waitUntil(() => ran("work").length === 3);
  await app.press("role:button[取消]");
  await app.waitUntil(() => ran("stop").length === stops + 3);
  expect(ran("work").length).toBe(3);
});
