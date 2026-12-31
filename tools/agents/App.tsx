import { activity, agents, apps, AtlasError, beforeLeaving, colors, List, notify, openCommand, say, searchText, setting, toast, tool, widget } from "atlas-sdk";
import { effect, signal, View } from "nsh";
import { saved } from "../shared/saved";
import { type Look, lookOf, next, type Seen, type Session, sorted, step } from "./flow";
import { follow, type Following } from "./live";
import { nameOf, Setup } from "./Setup";
import type { Live } from "./state";

const sessions = signal<Live[]>([]);
const problem = signal("");
/** 正不让电脑睡。 */
const awake = signal(false);
const seen = saved<Seen>("seen", {});
const words = (state: Look) => ({
  waiting: say("在等你", "Waiting for you"), working: say("在忙", "Working"), done: say("做完没看", "Done, unseen"), failed: say("出错了", "Error"), stopped: say("你停下的", "You stopped it"),
  unsure: say("不确定", "Not sure"), new: say("刚打开", "Just opened"), seen: say("看过了", "Seen"),
})[state];
const told = (s: Session) => (s.state === "done" ? say("做完了", "is done") : s.state === "failed" ? say("出错停下了", "stopped with an error") : say("在等你", "is waiting for you"));
/** 颜色只是帮着看，右边都有字。 */
const tint = (state: Look) => (({ waiting: "#F08C2E", failed: "#E5484D", done: "#30A46C", working: "#3E8EF7" }) as Partial<Record<Look, string>>)[state];
const folder = (s: Session) => s.folder.split("/").filter(Boolean).at(-1) ?? "";
const ago = (at: number) => {
  const m = Math.floor((Date.now() - at) / 60_000);
  return m < 1 ? say("刚刚", "now") : m < 60 ? say(`${m} 分钟`, `${m} min`) : say(`${Math.floor(m / 60)} 小时`, `${Math.floor(m / 60)} h`);
};
let before: Session[] | null = null;
let memory: string[] = [];
/** 去那个终端。去了就算看过，通知也收掉；找不准标签时说一声。 */
async function jump(id: string): Promise<void> {
  const one = sessions().find((s) => s.id === id);
  if (!one) throw new Error(say("这个会话已经结束了", "That session has ended"));
  if (one.lost) throw new Error(say("有几个 Codex 开在同一个文件夹里，或者它不在终端里，分不清是哪个，没有跳", "Several Codex sessions share this folder, or it isn’t in a terminal. It’s not clear which one, so nothing was switched"));
  const { tab, app } = await apps.focusTerminal(one);
  if (!tab) toast(say(`打开了 ${app}，但找不准是哪个标签，要自己找一下`, `Opened ${app}, but couldn’t tell which tab it is. You’ll need to find it`));
  await seen.set({ ...seen(), [id]: one.at });
  memory = [...memory, id];
  notify.close(id);
  card();
}
const card = () => widget.set({ rows: sorted(sessions(), seen()).filter((s) => !["seen", "stopped"].includes(lookOf(s, seen()))).slice(0, 5).map((s) => ({ id: s.id, title: folder(s) || nameOf(s.who), note: words(lookOf(s, seen())) })), empty: sessions().length ? say("都看过了", "All caught up") : say("没有开着的 AI 会话", "No AI sessions running") });
function take(now: Live[]): void {
  const done = step(before, now, { seen: seen(), told: memory });
  for (const s of now) if (s.state === "waiting") activity.set({ id: s.id, title: `${nameOf(s.who)}  ${folder(s)}`, note: words("waiting"), waiting: true, command: "go", input: { id: s.id } });
  for (const b of before ?? []) if (b.state === "waiting" && now.find((s) => s.id === b.id)?.state !== "waiting") activity.end(b.id);
  for (const id of done.hush) notify.close(id);
  for (const s of done.tell) if (setting(s.state === "waiting" ? "waiting" : "done") !== false) void notify({ id: s.id, title: `${nameOf(s.who)} ${told(s)}`, body: folder(s), command: "go", input: { id: s.id } });
  memory = done.told;
  before = now;
  sessions.set(now);
  if (JSON.stringify(done.seen) !== JSON.stringify(seen())) void seen.set(done.seen).catch((error: unknown) => console.warn(String(error)));
  card();
}
function Dot(props: { state: Look }) {
  return <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: tint(props.state) ?? "transparent", borderWidth: tint(props.state) ? 0 : 1.5, borderColor: colors().sub }} />;
}
function All() {
  return (
    <List
      items={sorted(sessions(), seen()).filter((s) => `${s.folder} ${nameOf(s.who)}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(s) => s.id}
      icon={(s) => <Dot state={lookOf(s, seen())} />}
      title={(s) => folder(s) || nameOf(s.who)}
      detail={(s) => `${s.who === "claude" ? "Claude" : "Codex"}  ${words(lookOf(s, seen()))}  ${ago(s.at)}`}
      selectFirst={searchText() !== ""}
      placeholder={say("找会话", "Find a session")}
      status={problem() || (awake() ? say("AI 在忙，电脑先不睡", "AI is working, so your Mac stays awake") : "")}
      empty={searchText().trim() ? say("没有这个会话", "No matching session") : say("没有开着的会话。没连上的话按 ⌘K，选“连接”", "No sessions. If you haven’t connected yet, press ⌘K and choose Connect")}
      actions={(s) => [{ title: say("回到那个终端", "Go to its terminal"), run: () => jump(s.id) }]}
      always={[{ title: say("连接 Claude Code 和 Codex", "Connect Claude Code and Codex"), run: () => openCommand("setup") }]}
    />
  );
}
// 停用、删除以前，把加进去的几行去掉
beforeLeaving(() => agents.disconnect());
widget.onPick(jump);
tool({ list: { view: () => <All /> }, setup: { view: () => <Setup /> }, go: { run: (input) => { const id = input.id ?? next(sessions(), seen())?.id; return id ? jump(id) : openCommand("list"); } } }, () => {
  card();
  const following = signal<Following | undefined>(undefined);
  void seen.ready.catch(() => undefined).then(async () => {
    following.set(await follow((now, holding) => { awake.set(holding); take(now); }, () => problem.set(say("看不到会话了，重新打开这个工具试试", "Lost track of the sessions. Try turning this tool off and on"))));
  }).catch((error: Error) => problem.set(error instanceof AtlasError && error.code === "denied" ? say("还没让它看会话的状态，到“工具”页的“权限”里打开", "It isn’t allowed to follow sessions yet. Turn that on under Permissions on the Tools page") : error.message));
  effect(() => following()?.awake(setting("awake") === true));
});
