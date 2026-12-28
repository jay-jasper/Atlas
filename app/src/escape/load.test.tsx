import { expect, open, test } from "nsh/test";

// 用 `sdk/escape/run.sh` 跑，先要 `tools/build.sh` 构建好
const STEP = 15;
for (let from = 0; from < 135; from += STEP) {
  test(`官方工具都能装上、界面都打得开：第 ${from + 1} 个起`, async () => {
    const app = await open("./load.stage.tsx", { width: 800, height: 540, locale: "zh-CN" });
    app.host.send("load", { from, to: from + STEP });
    await app.waitUntil(() => app.texts("id:report")[0]?.startsWith("{") === true, { timeout: 120_000 });
    const { bad, count } = JSON.parse(app.texts("id:report")[0]!) as { bad: string[]; count: number };
    expect(bad).toEqual([]);
    expect(count <= 135).toBe(true); // 再多就要加一段
  }, 130_000);
}
