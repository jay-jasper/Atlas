import { expect, test } from "nsh/test";
import { due, matches, since, sorted, whole } from "./due";
import type { When } from "./rules";
import { NONE, pick, plan } from "./plan";
import type { Scene } from "./scenes";

test("文件名、种类、没下完的", () => {
  expect([matches("a.ZIP", ".zip, 截屏"), matches("截屏 1.png", ".zip, 截屏"), matches("b.png", ".zip"), matches("x", "")]).toEqual([true, true, false, true]);
  expect([whole("a.crdownload"), whole(".DS_Store"), whole("a.pdf")]).toEqual([false, false, true]);
  expect(["a.dmg", "b.JPG", "c.tar.gz", "d.md", "e", ".env"].map((name) => sorted(name)[0])).toEqual(["安装包", "图片", "压缩包", "文档", "其他", "其他"]);
});
const MIN = 60_000;
const event = (title: string, start: number, more: object = {}) => ({ title, start: start * MIN, end: (start + 30) * MIN, guests: false, allDay: false, ...more }) as never;
test("日程：提前、开始、结束，两份日历里同一场只算一次", () => {
  const all = [event("例会", 100), event("例会", 100), event("一对一", 100, { guests: true }), event("生日", 100, { allDay: true })];
  const at = (when: Partial<When>, from: number, to: number) => due({ kind: "event", ...when } as When, all, from * MIN, to * MIN).map((one: { title: string }) => one.title);
  expect(at({ moment: "before", minutes: 10 }, 89, 90)).toEqual(["例会", "一对一"]);
  expect(at({ moment: "before", minutes: 10 }, 90, 91)).toEqual([]);
  expect(at({ moment: "start", guests: true }, 99, 100)).toEqual(["一对一"]);
  expect(at({ moment: "end", match: "例" }, 129, 130)).toEqual(["例会"]);
});
test("睡过、停过太久、钟往回拨，错过的不补", () => {
  expect([since(0, 1e9), since(1e9, 1e9 + 5000), since(1e9, 1e9 + 600_000), since(1e9, 1e9 - 5000)]).toEqual([undefined, 1e9, undefined, undefined]);
});
test("换场景只还原没被人动过的", () => {
  let now: Record<string, string> = { dark: "off", volume: "50", stage: "off" };
  let kept = NONE;
  const seen: object[] = [];
  // 工作场景改深色和音量；期间用户自己把音量调成 35；夜里改深色和台前调度；最后离开
  for (const put of [{ dark: "on", volume: "20" }, { dark: "on", stage: "on" }, {}] as Record<string, string>[]) {
    if (put.stage) now = { ...now, volume: "35" };
    const { change, was } = plan(kept, put, now);
    now = { ...now, ...change };
    kept = { ...NONE, scene: "x", was, put };
    seen.push(now);
  }
  expect(seen).toEqual([{ dark: "on", volume: "20", stage: "off" }, { dark: "on", volume: "35", stage: "on" }, { dark: "off", volume: "35", stage: "off" }]);
  expect(plan(NONE, { wallpaper: "/a.png" }, {})).toEqual({ change: {}, was: {}, skipped: ["wallpaper"] });
});
test("挑场景：排前面的优先，读不到的不算对上，自己选的最大", () => {
  const scene = (id: string, conditions: object[], more: object = {}) => ({ id, name: id, on: true, any: false, conditions, set: {}, open: [], close: false, ...more }) as Scene;
  const all = [scene("desk", [{ kind: "display" }, { kind: "power" }]), scene("mail", [{ kind: "front", apps: ["m"] }, { kind: "power", on: false }], { any: true }), scene("hand", [])];
  const which = (state: object, manual = "") => pick(all, manual, state, new Date(), (id) => id)?.scene.id;
  const outside = [{ id: "b", name: "B", inside: false }];
  expect([which({ displays: outside, plugged: true, front: "m" }), which({ displays: outside, front: "m" }), which({ plugged: false }), which({}), which({}, "hand"), which({ displays: outside, plugged: true }, "none")]).toEqual(["desk", "mail", "mail", undefined, "hand", undefined]);
});
