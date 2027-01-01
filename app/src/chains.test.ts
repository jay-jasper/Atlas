import { expect, test } from "nsh/test";
import type { Ability } from "./abilities";
import { chainAbility, type Does, firstInput, needsOf, rearranged, runChain, whyNotAi } from "./chains";
import { type Chain, checked, type Step } from "./prefs";
import { setTools, type Tool } from "./tools";

const field = (id: string, more = {}) => ({ id, title: id, type: "text" as const, describe: "", optional: false, options: [], ...more });
const ability = (id: string, effect: Ability["effect"], input: Ability["input"], more = {}): Ability => ({ id, title: id, name: `t_${id}`, describe: "D", effect, private: false, input, output: { items: "list" }, ...more });
setTools([{ id: "a.t", name: "工具", enabled: true, commands: [], abilities: [ability("find", "read", [field("text")], { private: true }), ability("add", "add", [field("title"), field("memo", { optional: true })]), ability("open", "read", [field("file", { type: "file" })])] } as unknown as Tool]);

const find: Step = { kind: "ability", value: "a.t/find", title: "找", input: { text: { is: "text" } } };
const add: Step = { kind: "ability", value: "a.t/add", title: "加", input: { title: { is: "step", step: 0, at: ["items", 0, "name"] }, memo: { is: "ask" } } };
const chain = (...steps: Step[]): Chain => ({ id: "c1", name: "记下来", steps, tell: "Saves it." });
const does = (log: unknown[], more: Partial<Does> = {}): Does => ({
  command: () => true, settled: async () => {}, say: (text) => void log.push(text), gather: async (_, needs) => Object.fromEntries(needs.map((one) => [one.key, `填的 ${one.key}`])),
  ability: async (key, input) => { log.push([key, input]); return key === "a.t/find" ? { items: [{ name: "合同" }] } : null; }, ai: async (text) => { log.push(text); return "答"; }, ...more,
});

test("连着做：选中的、问我的、上一步给的都传得过去；上一步没给就停，不拿空的去做", async () => {
  const log: unknown[] = [];
  expect(needsOf(chain(find, add)).map((one) => one.key)).toEqual(["text", "step2_memo"]);
  expect((await runChain(chain(find, add), does(log))).ok).toBe(true);
  expect(log).toEqual([["a.t/find", { text: "填的 text" }], ["a.t/add", { title: "合同", memo: "填的 step2_memo" }]]);
  const empty: unknown[] = [];
  const done = await runChain(chain(find, add), does(empty, { ability: async (key) => { empty.push(key); return { items: [] }; } }));
  expect([done.ok, empty.filter((one) => one === "a.t/add").length]).toEqual([false, 0]);
  // 不填了就什么都不做，也不报错
  const none: unknown[] = [];
  expect(await runChain(chain(find, add), does(none, { gather: async () => null }))).toEqual({ ok: false, why: "" });
  expect(none).toEqual([]);
});

test("连着做：问 AI 时带上前面的文字，能力出错写明第几步和为什么", async () => {
  const log: unknown[] = [];
  await runChain(chain(find, { kind: "ai", value: "翻成英文", title: "翻", input: { text: { is: "step", step: 0, at: ["items", 0, "name"] } } }), does(log));
  expect(log[1]).toBe("翻成英文\n\n合同");
  const said: string[] = [];
  await runChain(chain(find), does([], { ability: async () => { throw new Error("坏了"); }, say: (text) => void said.push(text) }));
  expect(said[0]!.includes("1") && said[0]!.includes("坏了")).toBe(true);
});

test("连着做：换顺序、拿掉以后，指着前面的跟着改，指不到的改成问我", () => {
  const wait: Step = { kind: "wait", value: "1", title: "等" };
  expect(rearranged([find, wait, add], [0, 2])[1]!.input!.title).toEqual({ is: "step", step: 0, at: ["items", 0, "name"] });
  expect(rearranged([wait, find, { ...add, input: { title: { is: "step", step: 1, at: [] } } }], [1, 2])[1]!.input!.title).toEqual({ is: "step", step: 0, at: [] });
  expect(rearranged([find, add], [1, 0])[0]!.input!.title).toEqual({ is: "ask" });
  expect(firstInput({ kind: "ability", value: "a.t/add", title: "" }).input).toEqual({ title: { is: "ask" } });
});

test("连着做交给 AI：没写说明、里面问 AI、文件来路看不到的都不给；轻重和私人按里面最重的算", () => {
  const made = chainAbility(chain(find, add))!;
  expect([made.effect, made.private, made.input.map((one) => [one.id, one.optional])]).toEqual(["add", true, [["text", false], ["step2_memo", true]]]);
  expect(chainAbility(chain(find, { kind: "command", value: "x/y", title: "" }))!.effect).toBe("change");
  expect(chainAbility({ ...chain(find), tell: " " })).toBe(undefined);
  expect(whyNotAi(chain(find, { kind: "ai", value: "x", title: "" }))).toBe("ai");
  expect(whyNotAi(chain(find, { kind: "ability", value: "a.t/open", title: "", input: { file: { is: "step", step: 0, at: [] } } }))).toBe("file");
  expect(whyNotAi(chain({ kind: "ability", value: "a.t/open", title: "", input: { file: { is: "ask" } } }))).toBe(undefined);
  expect(whyNotAi(chain({ kind: "ability", value: "gone/x", title: "" }))).toBe("missing");
});

test("存着的步骤写坏了就不要", () => {
  expect(checked({ chains: [chain(find, add)] }).chains?.length).toBe(1);
  for (const input of [{ a: { is: "step", step: -1, at: [] } }, { a: { is: "run" } }, { a: null }, null]) expect(checked({ chains: [chain({ ...find, input } as never)] }).chains).toBe(undefined);
});
