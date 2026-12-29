import { type Action, List, notify, openCommand, openWindow, perform, say, searchText, setSearchText, setting, toast, tool, widget } from "atlas-sdk";
import { effect, Storage, untracked } from "nsh";
import { due, stale, type Todo, untimed } from "./plan";
import { add, byId, change, clock, follow, last, load, loaded, mark, remove, sweep, today, todos, toggle, tomorrow, undo } from "./store";
import { openNote, pickNote, Timeline } from "./Timeline";
import { read } from "../shared/when";
import { lateDays, timeText, whenText } from "./words";

const back = (): Action[] => (last() ? [{ title: say("撤销", "Undo"), shortcut: "mod+z", run: undo }] : []);
/** 今天该做的，过期的也算。 */
const now = () => todos().filter((t) => t.done === null && t.day !== null && t.day <= today()).sort((a, b) => a.day!.localeCompare(b.day!) || (a.time ?? -1) - (b.time ?? -1) || a.made - b.made);
function show(): void {
  const left = now();
  const done = todos().filter((t) => t.done !== null && t.done >= new Date(clock()).setHours(0, 0, 0, 0)).sort((a, b) => b.done! - a.done!);
  widget.set({
    rows: [
      ...left.map((t) => ({ id: t.id, title: t.title, icon: "assets/open.svg", note: t.day! < today() ? say(`晚了 ${lateDays(t.day!)} 天`, `${lateDays(t.day!)} d late`) : t.time === null ? "" : timeText(t.time) })),
      // 点错了，再点一下就回来
      ...done.map((t) => ({ id: t.id, title: t.title, icon: "assets/done.svg", note: say("做完了", "Done") })),
    ].slice(0, 5),
    note: left.length ? say(`还有 ${left.length} 件`, `${left.length} left`) : "",
    empty: say("今天没有要做的", "Nothing for today"),
  });
}
async function beat(): Promise<void> {
  clock.set(Date.now());
  for (const { todo, key, late } of due(todos(), Date.now(), Number(setting("ahead")) || 0)) {
    await mark(todo.id, key);
    await notify({ id: todo.id, title: todo.title, body: late < -1 ? say(`还有 ${-late} 分钟，${whenText(todo)}`, `In ${-late} min, ${whenText(todo)}`) : late > 1 ? say(`${whenText(todo)}，已经过了 ${late} 分钟`, `${whenText(todo)}, ${late} min ago`) : whenText(todo), command: "desk", input: { id: todo.id } });
  }
  await daily();
}
/** 每天一次：早上把今天的说一遍，清掉做完很久的。 */
async function daily(): Promise<void> {
  const days = Number(setting("keep"));
  if (days && (await Storage.getItem("swept")) !== today()) {
    await Storage.setItem("swept", today());
    await sweep(stale(todos(), Date.now(), days));
  }
  const at = Number(setting("morning"));
  const minute = new Date().getHours() * 60 + new Date().getMinutes();
  // 早上没开电脑，过了三小时就不说了
  if (!at || minute < at || minute > at + 180 || (await Storage.getItem("said")) === today()) return;
  await Storage.setItem("said", today());
  const list = untimed(todos(), today());
  if (list.length) await notify({ id: "morning", title: say(`今天有 ${list.length} 件没定几点的`, `${list.length} to-dos without a time today`), body: list.slice(0, 3).map((t) => t.title).join(say("、", ", ")) + (list.length > 3 ? "…" : ""), command: "desk" });
}

const actionsOf = (t: Todo): Action[] => [
  { title: t.done === null ? say("做完了", "Mark as done") : say("还没做完", "Not done yet"), run: () => toggle(t.id) },
  ...back(),
  ...(t.done === null ? [{ title: t.day === tomorrow() ? say("改到今天", "Move to today") : say("改到明天", "Move to tomorrow"), shortcut: "mod+e", run: () => change(t.id, { day: t.day === tomorrow() ? today() : tomorrow() }) }] : []),
  { title: say("在时间轴里改", "Edit in the timeline"), shortcut: "mod+o", run: () => openCommand("desk", { id: t.id }) },
  t.note ? { title: say("打开关联的笔记", "Open the linked note"), run: () => openNote(t) } : { title: say("关联一条笔记", "Link a note"), run: () => pickNote(t) },
  { title: say("删掉", "Delete"), shortcut: "mod+backspace", run: () => remove(t.id) },
];

function New(props: { text?: string }) {
  fresh.clear();
  // 从别处转来的可能很长，一件事只要第一行
  if (props.text) setSearchText(props.text.trim().split("\n")[0]!.slice(0, 200));
  const typed = () => searchText().trim();
  const said = () => read(typed(), new Date(clock()));
  type Line = { id: string; title: string; note: string; actions: Action[] };
  const lines = (): Line[] => {
    if (!typed()) return todos().filter((t) => t.done === null && fresh.has(t.id)).sort((a, b) => b.made - a.made).map((t) => ({ id: t.id, title: t.title, note: whenText(t), actions: actionsOf(t) }));
    const one = said();
    if (!one.title) return [];
    return [{ id: "new", title: one.title, note: whenText(one), actions: [{ title: say("记下", "Add"), run: async () => { fresh.add((await add(one)).id); setSearchText(""); toast(say(`记下了，${whenText(one)}`, `Added, ${whenText(one)}`)); } }] }];
  };
  return (
    <List
      items={lines()}
      id={(l) => l.id}
      title={(l) => l.title}
      detail={(l) => l.note}
      actions={(l) => l.actions}
      always={[...back(), { title: say("看时间轴", "Show the timeline"), run: () => openCommand("desk") }]}
      selectFirst={typed() !== ""}
      placeholder={say("要做什么，例如 明天下午三点 交周报", "What to do, such as tomorrow 3pm send report")}
      empty={typed() ? say(`认出了${whenText(said())}，还差要做的事`, `Got ${whenText(said())}. Now add what to do`) : say("直接写。认得“周五”“每天 8 点”“半小时后”，不写时间也行", "Just type. “Friday”, “every day 8am” and “in 30 min” all work, or leave the time out")}
    />
  );
}
/** 这次打开以后记的。 */
const fresh = new Set<string>();

function All() {
  const items = () => {
    const word = searchText().trim().toLowerCase();
    const rank = (t: Todo) => (t.done !== null ? "c" : t.day === null ? "b" : `a${t.day}${String((t.time ?? -1) + 1).padStart(4, "0")}`);
    return todos().filter((t) => `${t.title}\n${t.noteTitle}`.toLowerCase().includes(word)).sort((a, b) => rank(a).localeCompare(rank(b)) || (b.done ?? 0) - (a.done ?? 0) || a.made - b.made);
  };
  return (
    <List
      items={items()}
      loading={!loaded()}
      id={(t) => t.id}
      title={(t) => `${t.done === null ? "○" : "✓"}  ${t.title}`}
      detail={(t) => (t.done !== null ? say("做完了", "Done") : t.day !== null && t.day < today() ? say(`晚了 ${lateDays(t.day)} 天`, `${lateDays(t.day)} days late`) : whenText(t))}
      text={(t) => t.title}
      actions={actionsOf}
      always={[{ title: say("记一件事", "Add a to-do"), shortcut: "mod+n", run: () => openCommand("new") }, { title: say("看时间轴", "Show the timeline"), run: () => openCommand("desk") }, ...back()]}
      selectFirst={searchText() !== ""}
      placeholder={say("找一件事，回车打勾", "Find a to-do, Return to tick it off")}
      empty={searchText() ? say("没有找到", "Nothing found") : say("一件也没有。按 ⌘N 记一件", "Nothing here. Press ⌘N to add one")}
    />
  );
}

/** 速记板里选好了一条，交回来的。 */
async function link(text: string | undefined): Promise<void> {
  const { id, note, title } = JSON.parse(text ?? "{}") as { id?: unknown; note?: unknown; title?: unknown };
  if (typeof id !== "string" || typeof note !== "string") return;
  await ready;
  const todo = byId(id);
  if (!todo) throw new Error(say("这件事已经不在了", "That to-do is gone"));
  await change(id, { note, noteTitle: String(title ?? "") });
  toast(say(`“${todo.title}”关联上笔记了`, `Note linked to “${todo.title}”`));
}

const ready = load();
widget.onPick(async (id) => { await ready; await toggle(id); });
tool({
  desk: { window: { title: () => say("待办清单", "To-do"), width: 760, height: 760, minWidth: 560, minHeight: 440, view: (input) => <Timeline id={input.id === "settings" ? undefined : input.id} settings={input.id === "settings"} /> } },
  new: { view: (input) => <New text={input.text} /> },
  list: { view: () => <All /> },
  link: { run: (input) => link(input.text) },
}, () => void perform(async () => {
  await ready;
  effect(() => { todos(); today(); untracked(show); });
  follow();
  await beat();
  setInterval(() => void perform(beat), 15_000);
}), undefined, () => openWindow("desk", { id: "settings" }));
