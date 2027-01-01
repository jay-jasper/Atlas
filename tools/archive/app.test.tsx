import { expect, open, test } from "nsh/test";

type Data = Record<string, any>;
async function start(files: string[], answers: Record<string, (data: Data) => unknown>) {
  const said: [string, Data][] = [];
  const handlers: Record<string, unknown> = { "tool.ready": null, "ui.set": null, "ui.close": null, "ui.progress": null, "settings.all": {}, "commands.hotkeyList": [], "selection.current": { files }, "db.run": async (steps: any) => steps.map(() => []) };
  const plain: typeof answers = { "ui.toast": () => null, "files.reveal": () => true };
  for (const [name, answer] of Object.entries({ ...plain, ...answers })) handlers[name] = async (data: Data) => { said.push([name, data]); return answer(data); };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 720, height: 560, host: { handlers } } as never);
  const of = (what: string) => said.filter(([name]) => name === what).map(([, data]) => data);
  return { app, of, run: (command: string) => app.host.send("run", { command, input: null } as never) };
}

test("解压选中的：一个要密码，别的照样解开，在访达里显示", async () => {
  const { app, of, run } = await start(["/包/甲.zip", "/包/乙.7z", "/包/说明.txt"], {
    "archive.unpack": ({ path }) => { if (path.includes("乙")) throw new Error("failed:password"); return { path: "/包/甲" }; },
  });
  await run("extract");
  await app.waitUntil(() => of("ui.toast").length === 1);
  expect(of("archive.unpack").map((data) => [data.path, data.beside])).toEqual([["/包/甲.zip", "/包/甲.zip"], ["/包/乙.7z", "/包/乙.7z"]]);
  expect(of("files.reveal")[0]!.paths).toEqual(["/包/甲"]);
  expect(of("ui.toast")[0]).toMatchObject({ text: "乙.7z 需要密码，请用“查看压缩包内容”打开", failed: true });
});
test("看里面，只解一个；要密码就问，填了再解", async () => {
  const { app, of, run } = await start(["/包/甲.zip"], {
    "archive.list": () => ({ entries: [{ name: "a.txt", size: 2000, folder: false, locked: true, time: 0 }], count: 1, size: 2000 }),
    "archive.unpack": ({ password }) => { if (password !== "密码1") throw new Error("failed:password"); return { path: "/包/a.txt" }; },
  });
  await run("look");
  await app.waitFor("a.txt");
  await app.press("role:option[a.txt]");
  await app.waitFor("此压缩包需要密码");
  await app.type("label:密码", "密码1");
  await app.press("role:button[解压]");
  await app.waitUntil(() => of("files.reveal").length === 1);
  expect(of("archive.unpack").at(-1)).toMatchObject({ only: ["a.txt"], password: "密码1" });
  // 密码只给解压的那一次，不写进别处
  expect(JSON.stringify([of("ui.toast"), of("files.reveal")]).includes("密码1")).toBe(false);
});
