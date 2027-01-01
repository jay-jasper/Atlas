import { expect, open, test } from "nsh/test";

// 用 `sdk/escape/run.sh` 跑，它会把工具放到 /private/tmp/atlas-allowed-tool，并开一个本机网页
test("写明了、答应了的，每项都真的做得成", async () => {
  const app = await open("./allowed.stage.tsx", { width: 400, height: 300 });
  app.host.send("install", true);
  await app.waitUntil(() => app.texts("id:results")[0]?.startsWith("{") === true, { timeout: 80_000 });
  const results = JSON.parse(app.texts("id:results")[0]!) as Record<string, string>;
  app.host.send("abilities", true);
  await app.waitUntil(() => Boolean(app.texts("id:able")[0]), { timeout: 20_000 });
  const [hello, more, wrong, gone] = JSON.parse(app.texts("id:able")[0]!) as unknown[];
  expect(hello).toEqual({ said: "你好，小林" });
  expect(more).toEqual({ other: "more" });
  expect(String(wrong)).toContain("unknown input");
  expect(String(gone).length).toBeGreaterThan(0);
  expect(Object.entries(results).filter(([, result]) => result !== "OK")).toEqual([]);
}, 90_000);
