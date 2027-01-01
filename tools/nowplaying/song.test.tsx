import { expect, open, test } from "nsh/test";
import { card, restingSince, stays } from "./song";

test("暂停 10 秒收起；一打开就停着的不出现；接着放又回来", () => {
  const [on, off] = [{ title: "歌", rate: 1 }, { title: "歌", rate: 0 }];
  expect(stays(restingSince(off, 0, 50_000), 50_000)).toBe(0); // 开头的 0 是早就停了
  expect(stays(restingSince(on, 0, 50_000), 50_000)).toBe(Infinity);
  const since = restingSince(off, null, 60_000);
  expect([stays(since, 60_000), stays(restingSince(off, since, 64_000), 64_000), stays(since, 70_000)]).toEqual([10_000, 6_000, 0]);
});
test("写封面、谁唱的、放到哪；没封面用应用的图标，倍速不写时间", () => {
  const one = card({ title: "歌", artist: "人", rate: 1, at: 83, when: 1000, thumb: "data:image/png;base64,a", from: { icon: "data:image/png;base64,b" } });
  expect([one.quiet, one.note, one.since, one.image, one.buttons!.map((b) => b.id)]).toEqual([true, "人", 917_000, "data:image/png;base64,a", ["previous", "toggle", "next"]]);
  const slow = card({ title: "歌", artist: null, rate: 0, at: 83, when: 1000, thumb: "", from: { icon: "data:image/png;base64,b" } });
  expect([slow.note, "since" in slow, slow.image, slow.buttons![1]!.symbol]).toEqual(["已暂停", false, "data:image/png;base64,b", "play.fill"]);
});

const stage = async (island: boolean) => {
  const [said, wrote]: [any[], any[]] = [[], []];
  let id = "";
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "widget.set", "ui.toast"].map((name) => [name, () => null]));
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", host: { handlers: {
    ...quiet, "settings.all": { island }, "media.onNow": (data: any) => { id = data.job; return true; },
    "media.press": (data: any) => { wrote.push(data.what); return true; },
    "activity.set": (data: any) => { said.push(data); return null; },
  } as never } } as never);
  await app.wait(60);
  const now = async (one: object) => { await app.host.send("job", { id, what: { say: one } } as never); await app.wait(30); };
  return { app, said, wrote, now };
};
const song = { title: "歌", artist: "人", rate: 1, at: 1, when: 1000, cover: "", thumb: "" };
test("默认关，一句也不往外说", async () => {
  const { said, now } = await stage(false);
  await now(song);
  expect(said).toEqual([]);
});
test("打开以后：放歌就出现，没变不重复说；按了按钮回到这里；没在放就收", async () => {
  const { app, said, wrote, now } = await stage(true);
  await now(song);
  await now(song);
  expect(said.map((s) => s.title)).toEqual(["歌"]);
  await app.host.send("activityButton", { id: "song", button: "next" } as never);
  await app.wait(30);
  expect(wrote).toEqual(["next"]);
  await now({ none: true });
  expect(said.at(-1)).toEqual({ id: "song", title: "" });
});
