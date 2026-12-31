import { expect, open, test } from "nsh/test";

// 用 `sdk/escape/run.sh` 跑，它会把工具放到 /private/tmp/atlas-escape-tool
test("工具逐项越权，每项都被拒绝，也看不到 Atlas 的存储", async () => {
  const app = await open("./escape.stage.tsx", { width: 400, height: 300 });
  app.host.send("install", true);
  await app.waitUntil(() => app.texts("id:results")[0]?.startsWith("{") === true, { timeout: 60_000 });
  const results = JSON.parse(app.texts("id:results")[0]!) as Record<string, string>;
  const { "存储里有什么": keys, ...attempts } = results;
  expect(Object.keys(attempts).length).toBeGreaterThan(120);
  expect(Object.entries(attempts).filter(([, result]) => !result.startsWith("REFUSED"))).toEqual([]);
  expect(keys?.split(",").sort()).toEqual(["own", "results"]);
}, 90_000);
