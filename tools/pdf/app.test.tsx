import { expect, open, test } from "nsh/test";

type Data = Record<string, any>;
async function start(files: string[], job: string, answers: Record<string, (data: Data) => unknown>) {
  const said: [string, Data][] = [];
  const handlers: Record<string, unknown> = {
    "tool.ready": null, "ui.set": null, "settings.all": {}, "commands.hotkeyList": [], "selection.current": { files }, "db.run": async (steps: any) => steps.map((_: unknown, n: number) => (n === 0 && steps[0].sql.startsWith("SELECT") ? [{ value: JSON.stringify(job) }] : [])),
    "job.stop": async (data: Data) => (said.push(["stop", data]), null),
  };
  for (const [name, answer] of Object.entries(answers)) handlers[name] = async (data: Data) => { said.push([name, data]); return answer(data); };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 720, height: 560, host: { handlers } } as never);
  await app.host.send("run", { command: "edit", input: null } as never);
  return { app, said };
}

test("一个打不开不影响别的，结果写在各自后面", async () => {
  const { app, said } = await start(["/文/甲.pdf", "/文/乙.pdf"], "split", {
    "pdf.split": ({ path }) => { if (path.includes("乙")) throw new Error("failed:locked"); return { path: "/文/甲", pages: 12 }; },
  });
  await app.waitFor("role:button[拆分]");
  await app.press("role:button[拆分]");
  await app.waitFor("12 个文件");
  expect(app.shows("这个 PDF 有密码，请在下方的“当前密码”中输入")).toBe(true);
  expect(said.map(([, data]) => [data.path, data.beside])).toEqual([["/文/甲.pdf", "/文/甲.pdf"], ["/文/乙.pdf", "/文/乙.pdf"]]);
});
test("合并是一件活：说从第几页开始，结果只有一个", async () => {
  const { app, said } = await start(["/文/甲.pdf", "/文/乙.pdf"], "merge", { "pdf.merge": () => ({ path: "/文/甲 合并.pdf", size: 9, pages: 15, starts: [1, 13] }) });
  await app.waitFor("role:button[合并]");
  await app.press("role:button[合并]");
  await app.waitFor("从第 13 页开始");
  expect(said.length).toBe(1);
  expect(said[0]![1]).toMatchObject({ paths: ["/文/甲.pdf", "/文/乙.pdf"], beside: "/文/甲.pdf", add: " 合并" });
});
