import { expect, open, test } from "nsh/test";

/** 真的不锁：`lock` 由测试答。 */
async function start(answer: (data: any) => Promise<unknown>) {
  const said: [string, any][] = [];
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.close": null, "settings.all": { seconds: 30 }, "ui.toast": async ({ text }: any) => (said.push(["toast", text]), null),
    "input.lock": async ({ job: _, ...data }: any) => { said.push(["lock", data]); return answer(data); },
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 680, height: 480, host: { handlers } } as never);
  const run = async () => { await app.host.send("run", { command: "lock", input: null }); await app.wait(60); };
  return { run, wait: () => app.wait(60), of: (name: string) => said.filter(([one]) => one === name).map(([, data]) => data) };
}

test("锁到解开才说一声；锁着时再运行不会又锁一次", async () => {
  let unlock = (_: null) => {};
  const { run, wait, of } = await start(() => new Promise((done) => { unlock = done; }));
  await run();
  await run();
  expect([of("lock"), of("toast")]).toEqual([[{ seconds: 30 }], []]);
  unlock(null);
  await wait();
  expect([of("toast"), of("lock").length]).toEqual([["键盘已解锁"], 1]);
  await run();
  expect(of("lock").length).toBe(2);
});
test("没锁上的各说各的；没权限由 Atlas 说", async () => {
  const why = async (code: string) => {
    const { run, of } = await start(async () => { throw new Error(code); });
    await run();
    return of("toast");
  };
  expect([await why("failed:restarted"), await why("denied:files"), await why("system:accessibility"), await why("denied:input.lock")]).toEqual([["未能锁定"], ["准备就绪，请再运行一次以锁定"], [], []]);
});
