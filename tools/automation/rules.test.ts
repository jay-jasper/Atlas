import { expect, test } from "nsh/test";
import awake from "../awake/atlas.json";
import syscmd from "../syscmd/atlas.json";
import { type Done, inTime, noted, type Only, sayOnly, type State, unmet } from "./only";
import { cleanLinks, lacks, sayThen, sayWhen, offered, TEMPLATES, THENS, WHENS } from "./rules";

test("只去掉追踪参数，别的一个字不动", () => {
  expect(cleanLinks("看 https://a.com/x?utm_source=q&id=3&fbclid=9#top 这个")).toBe("看 https://a.com/x?id=3#top 这个");
  expect(cleanLinks("https://b.com/?spm=1.2")).toBe("https://b.com/");
  expect(cleanLinks("https://www.bilibili.com/video/BV1?vd_source=ab&t=30")).toBe("https://www.bilibili.com/video/BV1?t=30");
  // 名字像但不是的留着，编码过的原样
  expect(cleanLinks("https://c.com/?reference=1&q=%E4%BD%A0&ref=x")).toBe("https://c.com/?reference=1&q=%E4%BD%A0&ref=x");
  expect(cleanLinks("没有网址 a?utm_source=1")).toBe("没有网址 a?utm_source=1");
});
test("15 个模板，都能直接用，也都说得清楚", () => {
  expect(TEMPLATES.length).toBe(15);
  expect(WHENS.length >= 12).toBe(true);
  for (const one of TEMPLATES) {
    const rule = { ...one, id: "a", on: true };
    expect(lacks(rule)).toBe("");
    expect(sayWhen(rule.when, (id) => id).includes("…")).toBe(false);
    for (const then of rule.then) expect(sayThen(then, (id) => id).includes("…")).toBe(false);
  }
});
test("对不上的、没填的说得出来", () => {
  const rule = (when: object, then: object[]) => ({ id: "a", name: "", on: true, when, then }) as never;
  expect(lacks(rule({ kind: "time", at: "25:00" }, [{ kind: "sort" }])) !== "").toBe(true);
  expect(lacks(rule({ kind: "time", at: "9:00" }, [{ kind: "sort" }])) !== "").toBe(true);
  expect(lacks(rule({ kind: "wake" }, [{ kind: "quit", app: "{app}" }])) !== "").toBe(true);
  expect(lacks(rule({ kind: "wake" }, [])) !== "").toBe(true);
  expect(lacks(rule({ kind: "wake" }, [{ kind: "wait" }]))).toBe("");
  expect(THENS.length).toBe(13);
});
// 现成的叫了别的工具的命令：那条命令要真的有，还要不开界面，不然自动化运行不了（主程序的 commandRun 只收不开界面的）。
// 新的现成自动化用到别的工具，先把它的清单加到这里。
const manifests: { id: string; commands: { id: string; mode?: string; title: { zh: string; en: string } }[] }[] = [awake, syscmd];
const wrong = (command: string, title: string) => {
  const [tool, id] = command.split("/");
  const found = manifests.find((m) => m.id === tool)?.commands.find((c) => c.id === id);
  if (!found) return `${command} 不存在`;
  if (found.mode === "view" || found.mode === "window") return `${command} 要开界面`;
  return found.title.zh === title || found.title.en === title ? "" : `${command} 现在叫“${found.title.zh}”，不叫“${title}”`;
};
test("现成的自动化叫的命令都有，也不用开界面", () => {
  const used = TEMPLATES.flatMap((one) => one.then).filter((then) => then.kind === "tool");
  expect(used.length).toBe(2);
  expect(used.map((then) => wrong(then.command!, then.title!))).toEqual(["", ""]);
  // 这几种错拦得住
  expect(wrong("atlas.awake/nope", "") !== "" && wrong("atlas.gone/lock", "") !== "" && wrong("atlas.awake/start", "保持唤醒…") !== "").toBe(true);
});

const id = (one: string) => one;
// 2026-12-28 是周一
const on = (day: number, time: string) => new Date(`2026-12-${day}T${time}:00`);
test("时段和星期几，过夜的后半夜算前一天", () => {
  const work: Only = { kind: "time", days: "work", from: "09:00", to: "18:00" };
  expect([on(28, "09:00"), on(28, "17:59"), on(28, "18:00"), on(27, "10:00")].map((at) => inTime(work, at))).toEqual([true, true, false, false]);
  const friday: Only = { kind: "time", days: "pick", week: [5], from: "22:00", to: "06:00" };
  expect([on(25, "23:00"), on(26, "05:00"), on(26, "23:00"), on(25, "05:00")].map((at) => inTime(friday, at))).toEqual([true, true, false, false]);
  const sunday: Only = { kind: "time", days: "pick", week: [7], from: "22:00", to: "06:00" };
  expect([on(27, "23:00"), on(28, "05:00")].map((at) => inTime(sunday, at))).toEqual([true, true]);
  // 只说哪几天的，是一整天
  expect([on(28, "00:00"), on(29, "12:00")].map((at) => inTime({ kind: "time", days: "pick", week: [1] }, at))).toEqual([true, false]);
  expect(inTime({ kind: "time", days: "work", from: "9:0", to: "18:00" }, on(28, "10:00"))).toBe(false);
});
test("附加条件要全对上；读不到的当作没对上，也说得出来", () => {
  const all: Only[] = [{ kind: "power", on: true }, { kind: "display", screen: "B", screenName: "Studio" }, { kind: "running", apps: ["mail"] }, { kind: "front", apps: ["mail"] }, { kind: "network", network: "n1", networkName: "公司" }];
  const good: State = { plugged: true, displays: [{ id: "A", name: "内建", inside: true }, { id: "B", name: "Studio", inside: false }], running: ["mail"], front: "mail", network: "n1" };
  expect(unmet(all, good, on(28, "10:00"), id)).toEqual([]);
  expect(unmet([], undefined, on(28, "10:00"), id)).toEqual([]);
  for (const nothing of [undefined, null, {}, { plugged: null, displays: null, running: null, front: null, network: null }]) expect(unmet(all, nothing, on(28, "10:00"), id).length).toBe(5);
  // 反过来的条件，读不到时一样不算对上
  expect(unmet([{ kind: "power", on: false }, { kind: "display", on: false }], {}, on(28, "10:00"), id).length).toBe(2);
  const alone = { ...good, displays: [good.displays![0]!] };
  expect([unmet([{ kind: "display" }], alone, on(28, "10:00"), id).length, unmet([{ kind: "display", on: false }], alone, on(28, "10:00"), id).length]).toEqual([1, 0]);
  expect(all.map((c) => sayOnly(c, id)).some((text) => text.includes("…"))).toBe(false);
});
test("没做的记一条，连着同一个原因合起来，不把别的挤掉", () => {
  const skip = (name: string, text: string): Done => ({ at: 1, name, ok: true, text, skip: true });
  let log: Done[] = [];
  for (const one of [skip("a", "未接通电源"), { at: 2, name: "b", ok: true, text: "已完成" }, skip("a", "未接通电源"), skip("a", "未接通电源")]) log = noted(log, one);
  expect(log.map((one) => [one.name, one.times ?? 1])).toEqual([["a", 3], ["b", 1]]);
  log = noted(log, skip("a", "不在时段里"));
  log = noted(noted(log, { at: 3, name: "a", ok: true, text: "已完成" }), skip("a", "不在时段里"));
  expect(log.length).toBe(5);
});
test("日历规则说得清楚；没填完的条件拦得住；旧规则照样能用", () => {
  const rule = (more: object) => ({ id: "a", name: "", on: true, when: { kind: "event", moment: "before", minutes: 10 }, then: [{ kind: "wait" }], ...more }) as never;
  expect(lacks(rule({}))).toBe("");
  expect(new Set(["before", "start", "end"].map((moment) => sayWhen({ kind: "event", moment: moment as never }, id))).size).toBe(3);
  expect([[{ kind: "running" }], [{ kind: "time" }], [{ kind: "time", days: "pick", week: [] }], [{ kind: "time", from: "9", to: "10:00" }]].every((only) => lacks(rule({ only })) !== "")).toBe(true);
  expect(lacks(rule({ only: [{ kind: "power" }, { kind: "time", days: "work" }] }))).toBe("");
});
test("Windows 上不列日历、快捷指令和写着 Mac 应用的模板", () => {
  const { whens, thens, templates } = offered(true);
  expect([whens.length, thens.length, templates.length]).toEqual([WHENS.length - 1, THENS.length - 1, 9]);
  expect(JSON.stringify(templates).includes("com.apple")).toBe(false);
  expect(offered(false).templates.length).toBe(TEMPLATES.length);
});
