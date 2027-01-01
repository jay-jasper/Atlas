import { expect, open, test } from "nsh/test";

test("定时的工具：一开 Atlas 先启动，叫它做一次，做完就停，卡片里的内容还在", async () => {
  const did: string[] = [];
  let push: ((event: unknown) => void) | undefined;
  const queue: unknown[] = [];
  const say = (name: string, data: unknown = null) => {
    const event = { tool: "a.b", name, data };
    if (push) push(event);
    else queue.push(event);
    push = undefined;
  };
  const app = await open("./runner.stage.tsx", {
    modules: {
      "atlas-native": {
        "Tools.safeMode": false, "Tools.settled": null, "Tools.lastRunning": [],
        "Tools.next": () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((resolve) => { push = resolve; setTimeout(() => { if (push === resolve) push = undefined; resolve({ tool: "", name: "none", data: null }); }, 100); })),
        "Tools.stop": () => void did.push("stop"), "Tools.hasProgram": false,
        "Tools.send": (_: string, name: string) => {
          did.push(name);
          if (name === "start") say("plan", { id: "x", minutes: 5 });
          if (name === "ping") say("alive");
          if (name === "schedule") {
            say("card", null);
            say("widget", { rows: [{ id: "1", title: "新的" }] });
            say("planDone");
          }
        },
      },
    },
  });
  await app.waitFor("text:新的");
  for (let n = 0; n < 40 && !did.includes("stop"); n++) await new Promise((done) => setTimeout(done, 50));
  expect(did.filter((one) => one !== "ping")).toEqual(["start", "schedule", "stop"]);
  expect(app.shows("text:新的")).toBe(true);
});
