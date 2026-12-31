import { expect, open, test } from "nsh/test";

test("再按一次关掉；用户自己关了，再按是打开；换样子不重开", async () => {
  const did: unknown[] = [];
  let job = "";
  const box = new Map<string, string>();
  const app = await open("./App.tsx", {
    platform: "macos", locale: "zh-CN", width: 680, height: 430,
    host: { handlers: {
      "tool.ready": null, "ui.set": null, "ui.toast": async ({ text }: any) => (did.push(text), null), "ui.close": null, "settings.all": {},
      "camera.list": [{ id: "a", name: "甲" }],
      "camera.show": async ({ job: id, ...look }: any) => { job = id; did.push(look); return null; },
      "job.tell": async ({ data, keep }: any) => (did.push(["换", data.size, keep]), true),
      "job.stop": async () => (did.push("关"), null),
      "db.run": (steps: any) => steps.map(({ sql, params = [] }: any) => {
        if (sql.startsWith("INSERT")) box.set(params[0], params[1]);
        return sql.startsWith("SELECT") && box.has(params[0]) ? [{ value: box.get(params[0]) }] : [];
      }),
    } },
  } as never);
  const run = async (command: string) => { await app.host.send("run", { command, input: null }); await app.wait(80); };
  const first = { camera: "", round: true, size: 260 };
  await run("open");
  await run("open");
  expect(did.splice(0)).toEqual([first, "关"]);
  await run("open");
  await app.host.send("job", { id: job, what: { ended: "failed:closed" } } as never);
  await app.wait(30);
  await run("open");
  expect(did.splice(0)).toEqual([first, first]);
  await run("setup");
  await app.waitFor("大小");
  // 三个选单：摄像头、形状、大小
  await app.nativeEvent("id:choice >> nth=2", "change", { value: "420" });
  await app.wait(80);
  expect(did.splice(0)).toEqual([["换", 420, true]]);
  await app.host.send("job", { id: job, what: { ended: "system:camera" } } as never);
  await app.wait(30);
  expect(String(did[0])).toContain("摄像头");
});
