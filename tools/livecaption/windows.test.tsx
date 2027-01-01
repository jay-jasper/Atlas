import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

const LANGUAGES = [{ id: "en-US", name: "英语" }, { id: "zh-CN", name: "中文" }];
/** `has` 是下载过哪几样：`speech`、`en`、`zh`（翻成哪种的）。`answers` 是小窗里依次点了第几个。 */
async function start(has: string[], answers: (number | null)[] = [], platform: "macos" | "windows" = "windows") {
  const got = new Set(has);
  const fetched: string[] = [];
  const atlas = fake({
    manifest, "speech.languages": LANGUAGES, "audio.apps": [], "job.tell": true, "overlay.captions": null,
    "speech.ready": () => ({ language: "zh-CN", name: "中文", pack: got.has("speech") ? "ready" : "download", mic: "yes" }),
    "speech.fetch": () => { fetched.push("speech"); got.add("speech"); return null; },
    "language.translate": ({ to, texts, download }: any) => {
      const pack = to.slice(0, 2);
      if (!got.has(pack)) {
        if (!download) throw new Error("failed:translate.download");
        fetched.push(pack);
        got.add(pack);
      }
      return texts;
    },
    "ui.ask": () => answers.shift() ?? null,
  });
  const app = await open("./App.tsx", { platform, locale: "zh-CN", width: 800, height: 640, host: atlas.host } as never);
  const run = async (command: string, text?: string) => { await app.host.send("run", { command, input: text === undefined ? null : { text } } as never); await app.wait(120); };
  return { app, atlas, fetched, run, opened: () => atlas.calls("overlay.captions").map((one) => one.now.to), asked: () => atlas.calls("ui.ask").map((one) => [one.text, one.options[1]]) };
}

test("没下载过：打开以前一起问，同意了一样一样下，下完就开；下次不再问", async () => {
  const { app, run, opened, asked, fetched } = await start([], [0]);
  await run("toggle");
  await app.waitUntil(() => opened().length === 1);
  expect(asked()).toEqual([["需要先下载语音识别模型（约 150 MB）和翻译模型（约 80 MB），之后可离线使用。现在下载吗？", "以后再说"]]);
  expect([fetched, opened()]).toEqual([["speech", "zh"], ["zh-Hans"]]);
  await run("toggle");
  await run("toggle");
  await app.waitUntil(() => opened().length === 2);
  expect(asked().length).toBe(1);
});
test("不下载就不开，字幕窗不会自己去下", async () => {
  const { run, opened, fetched, asked } = await start([], [1]);
  await run("toggle");
  expect([asked().length, opened(), fetched]).toEqual([1, [], []]);
});
test("只缺翻译的可以先看原文；换字号不会又带上译文；再选译文时重新问", async () => {
  const { app, atlas, run, opened, asked, fetched } = await start(["speech"], [1, 0]);
  await run("toggle");
  await app.waitUntil(() => opened().length === 1);
  expect([asked()[0]![1], opened()]).toEqual(["仅显示原文", [""]]);
  await run("pick", "size 30");
  expect(atlas.calls("job.tell").at(-1).data).toEqual({ to: "", size: 30 });
  await run("pick", "to zh-Hans");
  await app.waitUntil(() => fetched.length === 1);
  await app.wait(60);
  expect([asked().length, atlas.calls("job.tell").at(-1).data]).toEqual([2, { to: "zh-Hans", size: 30 }]);
});
test("设置里能先下载；译文只列中文和英文；菜单里选了还不会的语言会说清楚", async () => {
  const { app, atlas, run, fetched } = await start([]);
  await run("setup");
  await app.waitFor("需要先下载语音识别模型（约 150 MB），之后可离线使用");
  expect(["不翻译", "简体中文", "English", "日本語", "繁體中文"].map((name) => app.shows(`role:radio[${name}]`))).toEqual([true, true, true, false, false]);
  await app.press("role:button[下载]");
  await app.waitUntil(() => fetched.length === 1);
  await app.waitUntil(() => !app.shows("id:download"));
  await run("pick", "to ja");
  await run("pick", "language yue-CN");
  expect(atlas.toasts()).toEqual(["目前只支持中文和英文", "目前只支持中文和英文"]);
});
test("Mac 上不看模型，也不问", async () => {
  const { atlas, run, opened } = await start([], [], "macos");
  await run("toggle");
  expect([opened(), atlas.calls("speech.ready").length, atlas.calls("language.translate").length, atlas.calls("ui.ask").length]).toEqual([["zh-Hans"], 0, 0, 0]);
});
