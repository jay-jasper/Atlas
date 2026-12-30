// 自动化怎么跑：听着的程序、一步步做、记下来。没有开着的自动化就不开程序。
import { ask, commands, notify, program, type Running, say, setProblem, toast, tools } from "atlas-sdk";
import { appName } from "../shared/apps";
import { saved } from "../shared/saved";
import { signal } from "nsh";
import { type Done, noted, type State, unmet } from "./only";
import { cleanLinks, gives, lacks, type Rule, sayThen, sayWhen, type With } from "./rules";

export const rules = saved<Rule[]>("rules", []);
export const log = saved<Done[]>("log", []);
/** 一下全停的时候，哪几条本来开着。 */
const paused = saved<string[]>("paused", []);
export const app = (id: string) => appName("automation", id);
export const byId = (id?: string) => rules().find((rule) => rule.id === id);

// MARK: 做
let writing: Promise<unknown> = Promise.resolve();
const record = (name: string, ok: boolean, text: string, skip = false) => (writing = writing.then(() => log.set(noted(log(), { at: Date.now(), name, ok, text, ...(skip ? { skip } : {}) }))));
/** 依次做，一步没成就停在那。返回每一步的话。 */
async function carry(rule: Rule, given: With, dry = false): Promise<string[]> {
  const said: string[] = [];
  for (const then of rule.then) {
    if (then.kind === "wait") {
      if (!dry) await new Promise((done) => setTimeout(done, (then.seconds ?? 5) * 1000));
      said.push(sayThen(then, app));
    } else if (then.kind === "notify") {
      const title = (then.text ?? "").replaceAll("{app}", given.name ?? "").replaceAll("{file}", given.file?.split("/").at(-1) ?? "").replaceAll("{text}", (given.text ?? "").slice(0, 100)).replaceAll("{event}", given.name || say("没有名字的日程", "Untitled event"));
      if (!dry) await notify({ id: rule.id, title, body: rule.name });
      said.push(sayThen({ ...then, text: title }, app));
    } else if (then.kind === "tool") {
      if (dry) {
        if (!(await tools.list()).some((c) => c.id === then.command)) throw new Error(say(`“${then.title}”现在用不了，工具没装或者停用了`, `“${then.title}” isn’t available. Its tool is missing or off`));
      } else if (!(await tools.run(then.command!))) throw new Error(say(`“${then.title}”没能运行，工具没装或者停用了`, `“${then.title}” didn’t run. Its tool is missing or off`));
      said.push(sayThen(then, app));
    } else if (then.kind === "clean") {
      const text = cleanLinks(given.text ?? "");
      // 没有要去的就当没发生过
      if (text === given.text) return dry ? [say("里面没有追踪参数，不动", "No tracking found. Left as is")] : [];
      said.push(await program.json<string>("automation", ["act"], { input: JSON.stringify({ then: { kind: "copy", text }, with: {}, dry }) }));
    } else said.push(await program.json<string>("automation", ["act"], { input: JSON.stringify({ then, with: given, dry }), seconds: 600 }));
  }
  return said;
}
const often = new Map<string, number[]>();
async function fire(rule: Rule, given: With, state?: State): Promise<void> {
  const why = rule.only?.length ? unmet(rule.only, state, new Date(), app) : [];
  if (why.length) return void record(rule.name, true, say(`因为${why.join("，而且")}`, `Because ${why.join(" and ")}`), true);
  // 一分钟里十次以上，多半是自己触发自己
  const lately = [...(often.get(rule.id) ?? []).filter((at) => Date.now() - at < 60_000), Date.now()];
  often.set(rule.id, lately);
  if (lately.length > 10 && rule.when.kind !== "folder" && rule.when.kind !== "clipboard" || lately.length > 200) {
    await change({ ...rule, on: false });
    await record(rule.name, false, say("一分钟里跑了太多次，先停掉了", "Ran too many times in a minute, so it was turned off"));
    return void notify({ id: rule.id, title: say(`“${rule.name}”停掉了`, `“${rule.name}” was turned off`), body: say("一分钟里跑了太多次，可能是自己触发了自己", "It ran too often and may be triggering itself"), command: "desk" });
  }
  try {
    const said = await carry(rule, given);
    if (said.length) await record(rule.name, true, said.join(say("；", "; ")));
  } catch (error) {
    await record(rule.name, false, (error as Error).message);
    void notify({ id: rule.id, title: say(`“${rule.name}”没做成`, `“${rule.name}” failed`), body: (error as Error).message, command: "log" });
  }
}

// MARK: 听
let helper: Promise<Running> | undefined;
/** 系统让不让读日历；还不知道是 `null`。没有日历规则就不会去问。 */
export const calendar = signal<boolean | null>(null);
export const wantsCalendar = () => rules().some((rule) => rule.on && rule.when.kind === "event");
/** 让读日历：没问过就弹系统的问句，问过了只能去系统设置里开。 */
export const allowCalendar = async () => { await tellHelper(true); await program.json("automation", ["privacy"]); };
/** `ask` 只在用户刚存好、刚打开规则时给：里面有日历的，这时候才问能不能读。 */
export async function tellHelper(ask = false): Promise<void> {
  const wanted = () => rules().filter((rule) => rule.on && !lacks(rule)).map(({ id, when, only }) => ({ id, when, ...(only?.length ? { only: true } : {}) }));
  const asking = ask && wanted().some((rule) => rule.when.kind === "event") ? { ask: true } : {};
  if (helper) return void (await (await helper).send({ rules: wanted(), ...asking }));
  if (!wanted().length) return;
  helper = program.start<{ fire?: string; with?: With; now?: State; calendar?: boolean; problem?: string }>("automation", ["stay"], {
    message(m) {
      const rule = byId(m.fire);
      if (rule?.on) void fire(rule, m.with ?? {}, m.now);
      if (m.calendar !== undefined) calendar.set(m.calendar);
      if (m.problem) { setProblem(m.problem); void record(say("自动化", "Automations"), false, m.problem); }
    },
    end({ err }) { helper = undefined; if (err.trim()) setProblem(err.trim()); },
    keep: true,
    first: () => ({ rules: wanted() }),
  });
  const running = await helper;
  if (asking.ask) await running.send(asking);
}
export async function change(rule: Rule): Promise<void> {
  await rules.set(byId(rule.id) ? rules().map((r) => (r.id === rule.id ? rule : r)) : [...rules(), rule]);
  await tellHelper(rule.on);
}
export async function remove(rule: Rule): Promise<boolean> {
  if ((await ask(say(`删除“${rule.name}”？`, `Delete “${rule.name}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) !== 0) return false;
  await rules.set(rules().filter((r) => r.id !== rule.id));
  await commands.delete(rule.id);
  await tellHelper();
  return true;
}
/** 试跑时说一声附加条件现在对不对得上。手动做一次不看它们。 */
export async function standing(rule: Rule): Promise<string[]> {
  if (!rule.only?.length) return [];
  const why = unmet(rule.only, await program.json<State>("automation", ["state"]).catch(() => null), new Date(), app);
  return [why.length ? say(`附加条件现在对不上：${why.join("，而且")}。这时触发了也不会做`, `Conditions aren’t met right now: ${why.join(" and ")}. It wouldn’t run`) : say("附加条件现在都对得上", "All conditions are met right now")];
}
/** 手动做一次。整理文件夹的，对里面现有的每个文件做。 */
export async function now(rule: Rule, dry = false): Promise<string[]> {
  if (rule.when.kind === "event") return carry(rule, { name: say("示例日程", "Sample event"), text: say("示例日程", "Sample event") }, dry);
  if (rule.when.kind !== "folder") return carry(rule, rule.when.kind === "clipboard" ? { text: dry ? "https://example.com/?id=1&utm_source=test" : "" } : gives(rule.when.kind) === "app" ? { app: rule.when.apps?.[0] ?? "", name: rule.when.apps?.[0] ? app(rule.when.apps[0]) : say("那个应用", "the app") } : {}, dry);
  const found = await program.json<string[]>("automation", ["files", rule.when.folder!, rule.when.match ?? ""]);
  if (!found.length) return [say("里面没有对得上的文件", "No matching files")];
  const said: string[] = [];
  for (const file of dry ? found.slice(0, 8) : found) said.push(...(await carry(rule, { file, name: file.split("/").at(-1) }, dry)));
  if (dry && found.length > 8) said.push(say(`另外 ${found.length - 8} 个也一样`, `And ${found.length - 8} more`));
  return said;
}
export async function once(rule: Rule): Promise<void> {
  if (rule.when.kind === "folder" && (await ask(say(`对“${sayWhen(rule.when, app)}”里现有的文件都做一遍？`, "Do this to every matching file already there?"), [say("做", "Do it"), say("取消", "Cancel")])) !== 0) return;
  try {
    const said = await now(rule);
    await record(rule.name, true, said.join(say("；", "; ")) || say("没有要做的", "Nothing to do"));
    toast(said.length > 1 ? say(`做完了，共 ${said.length} 步`, `Done, ${said.length} steps`) : said[0] ?? say("没有要做的", "Nothing to do"));
  } catch (error) {
    await record(rule.name, false, (error as Error).message);
    throw error;
  }
}
/** 一下全停，或者把上次停掉的那几条开回来。本来就关着的不动。 */
export const pauseAll = async () => {
  await Promise.all([rules.ready, paused.ready]);
  const on = rules().filter((rule) => rule.on).map((rule) => rule.id);
  const back = on.length ? [] : paused().length ? paused() : rules().filter((rule) => !lacks(rule)).map((rule) => rule.id);
  await paused.set(on);
  await rules.set(rules().map((rule) => ({ ...rule, on: back.includes(rule.id) })));
  await tellHelper(!on.length);
  toast(on.length ? say("自动化全部停了", "All automations off") : say(`开了 ${back.length} 条自动化`, `${back.length} automations on`));
};
