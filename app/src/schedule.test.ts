import { expect, test } from "nsh/test";
import { due, onDue, plan, planned, unplan } from "./schedule";
import { runsWhen, setTools, startsItself, type Tool } from "./tools";

const MINUTE = 60_000;
/** 离现在很远，真的定时器不会来捣乱。 */
const T = Date.now() + 1000 * 86_400_000;
const tool = (more: Partial<Tool> = {}) => ({ id: "a.b", name: "a", enabled: true, commands: [], ...more }) as unknown as Tool;

test("每隔几分钟：第一次马上做，重新登记不改时间，错过几次只补一次", () => {
  setTools([tool()]);
  const did: string[] = [];
  onDue((id, plan) => did.push(`${id} ${plan}`));
  plan("a.b", { id: "x", minutes: 5 }, T);
  due(T);
  expect(did.length).toBe(1);
  plan("a.b", { id: "x", minutes: 5 }, T + 4 * MINUTE);
  due(T + 4 * MINUTE);
  expect(did.length).toBe(1);
  due(T + 5 * MINUTE);
  expect(did.length).toBe(2);
  due(T + 60 * MINUTE);
  due(T + 61 * MINUTE);
  expect(did.length).toBe(3);
  // 改短了就早点做，改得比一分钟还短也按一分钟
  plan("a.b", { id: "x", minutes: 0 }, T + 61 * MINUTE);
  due(T + 61.5 * MINUTE);
  expect(did.length).toBe(3);
  due(T + 62 * MINUTE);
  expect(did.length).toBe(4);
  unplan("a.b");
  due(T + 600 * MINUTE);
  expect(did.length).toBe(4);
});

test("到一刻做一次；过了的不算；停用了就忘掉", () => {
  setTools([tool()]);
  const did: string[] = [];
  onDue((_, plan) => did.push(plan));
  plan("a.b", { id: "old", at: T - 1 }, T);
  expect(planned("a.b")).toBe(false);
  plan("a.b", { id: "one", at: T + MINUTE }, T);
  due(T + MINUTE);
  due(T + 2 * MINUTE);
  expect([did, planned("a.b")]).toEqual([["one"], false]);
  plan("a.b", { id: "gone", at: T + MINUTE }, T);
  plan("a.b", { id: "gone" }, T);
  plan("a.b", { id: "off", at: T + MINUTE }, T);
  setTools([tool({ enabled: false })]);
  due(T + MINUTE);
  expect([did, planned("a.b")]).toEqual([["one"], false]);
});

test("哪些工具会自己启动", () => {
  const timed = (decision: "allowed" | "denied") => tool({ permissions: [{ name: "schedule", decision }] as Tool["permissions"] });
  expect([tool(), tool({ background: true }), timed("allowed"), timed("denied")].map((one) => [runsWhen(one), startsItself(one)])).toEqual([["never", false], ["always", true], ["timed", true], ["timed", false]]);
});
