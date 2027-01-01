// 自动化怎么跑：轮到了就一步步做、记下来。没有开着的自动化就什么都不听。
import { ask, calendar as days, commands, files, notify, say, setProblem, system, toast, tools } from "atlas-sdk";
import { appName as app } from "../shared/appList";
import { saved } from "../shared/saved";
import { here } from "../shared/paths";
import { signal } from "nsh";
import { act, copy } from "./deeds";
import { matches, whole } from "./due";
import { follow, situation } from "./ears";
import { listening } from "./listen";
import { type Done, noted, unmet } from "./only";
import { cleanLinks, gives, lacks, type Rule, sayThen, sayWhen, type With } from "./rules";

export const rules = saved<Rule[]>("rules", []);
export const log = saved<Done[]>("log", []);
/** 一下全停的时候，哪几条本来开着。 */
const paused = saved<string[]>("paused", []);
export { app };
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
      const title = (then.text ?? "").replaceAll("{app}", given.name ?? "").replaceAll("{file}", given.file ? here.nameOf(given.file) : "").replaceAll("{text}", (given.text ?? "").slice(0, 100)).replaceAll("{event}", given.name || say("未命名的日程", "Untitled event"));
      if (!dry) await notify({ id: rule.id, title, body: rule.name });
      said.push(sayThen({ ...then, text: title }, app));
    } else if (then.kind === "tool") {
      if (dry) {
        if (!(await tools.list()).some((c) => c.id === then.command)) throw new Error(say(`“${then.title}”目前无法使用，所属工具未安装或已停用`, `“${then.title}” isn’t available. Its tool isn’t installed or is turned off`));
      } else if (!(await tools.run(then.command!))) throw new Error(say(`“${then.title}”未能运行，所属工具未安装或已停用`, `“${then.title}” didn’t run. Its tool isn’t installed or is turned off`));
      said.push(sayThen(then, app));
    } else if (then.kind === "clean") {
      const text = cleanLinks(given.text ?? "");
      // 没有要去的就当没发生过
      if (text === given.text) return dry ? [say("网址中没有跟踪参数，未更改", "No tracking found, so nothing was changed")] : [];
      said.push(await copy(text, dry));
    } else said.push(await act(then, given, dry));
  }
  return said;
}
const often = new Map<string, number[]>();
async function fire(rule: Rule, given: With): Promise<void> {
  const why = rule.only?.length ? unmet(rule.only, await situation(rule.only.map((c) => c.kind)), new Date(), app) : [];
  if (why.length) return void record(rule.name, true, say(`因为${why.join("，且")}`, `Because ${why.join(" and ")}`), true);
  // 一分钟里十次以上，多半是自己触发自己
  const lately = [...(often.get(rule.id) ?? []).filter((at) => Date.now() - at < 60_000), Date.now()];
  often.set(rule.id, lately);
  if (lately.length > 10 && rule.when.kind !== "folder" && rule.when.kind !== "clipboard" || lately.length > 200) {
    await change({ ...rule, on: false });
    await record(rule.name, false, say("一分钟内运行次数过多，已停用", "Ran too many times in a minute, so it was turned off"));
    return void notify({ id: rule.id, title: say(`“${rule.name}”已停用`, `“${rule.name}” was turned off`), body: say("一分钟内运行次数过多，可能触发了自身", "It ran too often and may be triggering itself"), command: "desk" });
  }
  try {
    const said = await carry(rule, given);
    if (said.length) await record(rule.name, true, said.join(say("；", "; ")));
  } catch (error) {
    await record(rule.name, false, (error as Error).message);
    void notify({ id: rule.id, title: say(`“${rule.name}”运行失败`, `“${rule.name}” failed`), body: (error as Error).message, command: "log" });
  }
}

// MARK: 听
/** 系统让不让读日历；还不知道是 `null`。没有日历规则就不会去看。 */
export const calendar = signal<boolean | null>(null);
export const wantsCalendar = () => rules().some((rule) => rule.on && rule.when.kind === "event");
/** 让读日历：没问过就弹系统的问句，问过了只能去系统设置里开。 */
export const allowCalendar = async () => { if (!(await days.allow())) await system.guide("calendar"); tune(); };
const tune = follow(
  listening({ rules: () => rules().filter((rule) => rule.on && !lacks(rule)), fire: (rule, given) => void fire(rule, given), onCalendar: calendar.set }),
  (text) => { setProblem(text); void record(say("自动化", "Automations"), false, text); },
);
/** 规则变了就重新对一遍该听什么。`asking` 只在用户刚存好、刚打开规则时给：里面有日历的，这时候才问能不能读。 */
export async function tellHelper(asking = false): Promise<void> {
  if (asking && wantsCalendar() && !(await days.access()).allowed) await days.allow();
  tune();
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
  const why = unmet(rule.only, await situation(rule.only.map((c) => c.kind)), new Date(), app);
  return [why.length ? say(`当前不满足附加条件：${why.join("，且")}。此时触发也不会执行`, `Conditions aren’t met right now: ${why.join(" and ")}. It wouldn’t run`) : say("当前满足所有附加条件", "All conditions are met right now")];
}
/** 手动做一次。整理文件夹的，对里面现有的每个文件做。 */
export async function now(rule: Rule, dry = false): Promise<string[]> {
  if (rule.when.kind === "event") return carry(rule, { name: say("示例日程", "Sample event"), text: say("示例日程", "Sample event") }, dry);
  if (rule.when.kind !== "folder") return carry(rule, rule.when.kind === "clipboard" ? { text: dry ? "https://example.com/?id=1&utm_source=test" : "" } : gives(rule.when.kind) === "app" ? { app: rule.when.apps?.[0] ?? "", name: rule.when.apps?.[0] ? app(rule.when.apps[0]) : say("该应用", "the app") } : {}, dry);
  const found = (await files.list(rule.when.folder!)).filter((one) => whole(one.name) && matches(one.name, rule.when.match)).map((one) => one.path).sort();
  if (!found.length) return [say("没有符合条件的文件", "No matching files")];
  const said: string[] = [];
  for (const file of dry ? found.slice(0, 8) : found) said.push(...(await carry(rule, { file, name: here.nameOf(file) }, dry)));
  if (dry && found.length > 8) said.push(say(`另有 ${found.length - 8} 个文件同样处理`, `The same for ${found.length - 8} more`));
  return said;
}
export async function once(rule: Rule): Promise<void> {
  if (rule.when.kind === "folder" && (await ask(say(`对文件夹中所有符合条件的现有文件执行此操作？`, "Run this on every matching file already in the folder?"), [say("执行", "Run"), say("取消", "Cancel")])) !== 0) return;
  try {
    const said = await now(rule);
    await record(rule.name, true, said.join(say("；", "; ")) || say("没有需要执行的操作", "Nothing to do"));
    toast(said.length > 1 ? say(`已完成，共 ${said.length} 步`, `Done, ${said.length} steps`) : said[0] ?? say("没有需要执行的操作", "Nothing to do"));
  } catch (error) {
    await record(rule.name, false, (error as Error).message);
    throw error;
  }
}
/** 现在是不是被 `pauseAll` 一起停掉的。 */
export const isPaused = () => paused().length > 0 && rules().length > 0 && !rules().some((rule) => rule.on);
/** 一下全停，或者把上次停掉的那几条开回来。本来就关着的不动。 */
export const pauseAll = async () => {
  await Promise.all([rules.ready, paused.ready]);
  if (!rules().length) return toast(say("还没有自动化", "No automations yet"));
  const on = rules().filter((rule) => rule.on).map((rule) => rule.id);
  const back = on.length ? [] : paused().length ? paused() : rules().filter((rule) => !lacks(rule)).map((rule) => rule.id);
  await paused.set(on);
  await rules.set(rules().map((rule) => ({ ...rule, on: back.includes(rule.id) })));
  await tellHelper(!on.length);
  toast(on.length ? say("已暂停全部自动化", "All automations paused") : say(`已恢复 ${back.length} 条自动化`, `Automations resumed: ${back.length}`));
};
