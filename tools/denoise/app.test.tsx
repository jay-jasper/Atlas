import { expect, open, test } from "nsh/test";

type Data = Record<string, any>;
test("试听能来回换，停了就放掉", async () => {
  const said: [string, Data][] = [];
  const note = (name: string, answer: unknown = null) => async (data: Data) => (said.push([name, data]), answer);
  const handlers = {
    "tool.ready": null, "ui.set": null, "settings.all": {}, "commands.hotkeyList": [], "selection.current": { files: ["/音/甲.m4a"] }, "db.run": async (steps: any) => steps.map(() => []),
    "media.compare": note("compare"), "job.tell": note("tell", true), "job.stop": note("stop"), "media.clean": note("clean", { path: "/音/甲（去噪）.m4a", size: 9 }),
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 720, height: 560, host: { handlers } } as never);
  const of = (what: string) => said.filter(([name]) => name === what).map(([, data]) => data);
  await app.host.send("run", { command: "clean", input: null } as never);
  await app.press("role:button[试听 12 秒]");
  await app.waitFor("role:button[正在准备]");
  expect(of("compare")[0]).toMatchObject({ path: "/音/甲.m4a", amount: 100, gate: false });
  const id = of("compare")[0]!.job;
  await app.host.send("job", { id, what: { say: { ready: true } } } as never);
  await app.press("role:button[换成原来的]");
  expect(of("tell")[0]).toMatchObject({ id, data: { which: 0 } });
  await app.waitFor("正在放原来的");
  await app.press("role:button[停]");
  expect(of("stop")).toEqual([{ id }]);
  await app.press("role:button[去掉噪声]");
  await app.waitUntil(() => of("clean").length === 1);
  expect(of("clean")[0]).toMatchObject({ beside: "/音/甲.m4a", add: "（去噪）" });
});
