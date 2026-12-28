import { activity, beforeLeaving, Button, colors, List, notify, openCommand, program, say, searchText, setChrome, setting, toast, tool, widget } from "atlas-sdk";
import { resource, Scroll, signal, Text, View } from "nsh";
import { change, has, type Who } from "./hooks";

type State = "waiting" | "working" | "done" | "unsure" | "new";
interface Session {
  id: string;
  who: Who;
  state: State;
  folder: string;
  at: number;
}
const sessions = signal<Session[]>([]);
const problem = signal("");
const nameOf = (who: Who) => (who === "claude" ? "Claude Code" : "Codex");
const words = (state: State) => ({ waiting: say("在等你", "Waiting for you"), working: say("在忙", "Working"), done: say("做完了", "Done"), unsure: say("很久没消息，不确定", "Quiet for a while, not sure"), new: say("刚打开", "Just opened") })[state];
const folder = (s: Session) => s.folder.split("/").filter(Boolean).at(-1) ?? "";
const ago = (at: number) => {
  const m = Math.floor((Date.now() - at) / 60_000);
  return m < 1 ? say("刚刚", "now") : m < 60 ? say(`${m} 分钟`, `${m} min`) : say(`${Math.floor(m / 60)} 小时`, `${Math.floor(m / 60)} h`);
};
const jump = (id: string) => program.json("agents", ["jump", id], { seconds: 15 });
let started = false;
function take(next: Session[]): void {
  const before = sessions();
  sessions.set(next);
  for (const s of next) {
    const old = before.find((b) => b.id === s.id);
    if (s.state === "waiting") activity.set({ id: s.id, title: `${nameOf(s.who)}  ${folder(s)}`, note: words(s.state), waiting: true, command: "go", input: { id: s.id } });
    else if (old?.state === "waiting") activity.end(s.id);
    // 从忙变成等或做完才说；刚打开 Atlas 时不把旧的都弹一遍
    if (!started || !old || old.state === s.state) continue;
    if ((s.state === "waiting" && setting("waiting") !== false) || (s.state === "done" && (old.state === "working" || old.state === "unsure") && setting("done") !== false)) void notify({ id: s.id, title: `${nameOf(s.who)} ${words(s.state)}`, body: folder(s), command: "go", input: { id: s.id } });
    else if (s.state === "working") notify.close(s.id);
  }
  for (const b of before) if (!next.some((s) => s.id === b.id)) { activity.end(b.id); notify.close(b.id); }
  started = true;
  const order: State[] = ["waiting", "done", "working", "unsure", "new"];
  widget.set({ rows: [...next].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state)).slice(0, 5).map((s) => ({ id: s.id, title: folder(s) || nameOf(s.who), note: words(s.state) })), empty: say("没有开着的 AI 会话", "No AI sessions running") });
}
function All() {
  const order: State[] = ["waiting", "done", "working", "unsure", "new"];
  return (
    <List
      items={sessions().filter((s) => `${s.folder} ${nameOf(s.who)}`.toLowerCase().includes(searchText().trim().toLowerCase())).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || b.at - a.at)}
      id={(s) => s.id}
      title={(s) => folder(s) || nameOf(s.who)}
      detail={(s) => `${nameOf(s.who)}  ${words(s.state)}  ${ago(s.at)}`}
      selectFirst={searchText() !== ""}
      placeholder={say("找会话", "Find a session")}
      status={problem()}
      empty={say("没有开着的会话。没连上的话按 ⌘K，选“连接”", "No sessions. If you haven’t connected yet, press ⌘K and choose Connect")}
      actions={(s) => [{ title: say("回到那个终端", "Go to its terminal"), run: () => jump(s.id) }]}
      always={[{ title: say("连接 Claude Code 和 Codex", "Connect Claude Code and Codex"), run: () => openCommand("setup") }]}
    />
  );
}
interface File {
  text: string;
  /** 这个软件的文件夹在不在，不在就是没装。 */
  home: boolean;
  hook: string;
}
function Setup() {
  const round = signal(0);
  const load = (who: Who) => resource(async () => (round(), program.json<File>("agents", ["read", who])));
  const files = { claude: load("claude"), codex: load("codex") };
  setChrome({ search: false, title: say("连接 AI 会话", "Connect AI sessions") });
  const flip = async (who: Who, on: boolean) => {
    const file = files[who]()!;
    let next: string;
    try { next = change(file.text, who, file.hook, on); } catch { throw new Error(say("它的设置文件看不懂，没敢动", "Its settings file couldn’t be read, so it was left alone")); }
    await program.json("agents", ["write", who], { input: JSON.stringify({ was: file.text, now: next }) });
    round.update((n) => n + 1);
    toast(on ? say("连上了，新开的会话会出现", "Connected. New sessions will show up") : say("去掉了，设置和原来一样", "Removed. Your settings are as they were"));
  };
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 20 }}>
        <Text style={{ fontSize: 13, lineHeight: 20, color: colors().sub }}>{say("会在它的设置里加几行，让它开始、等你、做完时告诉 Atlas。只记会话编号、文件夹和状态，不看你们说了什么，也不替你批准。加之前会备份。", "This adds a few lines to its settings so it tells Atlas when it starts, waits or finishes. Only the session number, folder and state are kept. It never reads your conversation or approves anything for you. A backup is made first.")}</Text>
        <Each of={["claude", "codex"] as Who[]}>
          {(who) => {
            const file = () => files[who()]();
            const on = () => !!file() && has(file()!.text, file()!.hook);
            return (
              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 15, fontWeight: 600, color: colors().text }}>{nameOf(who())}</Text>
                <Text style={{ fontSize: 13, lineHeight: 19, color: colors().sub }}>{files[who()].error() ? String((files[who()].error() as Error).message) : !file() ? "" : !file()!.home ? say("这台电脑上没装", "Not installed on this Mac") : on() ? (who() === "codex" ? say("已连上。第一次运行时 Codex 会问你信不信任，选信任", "Connected. Codex asks whether to trust it the first time. Choose to trust it") : say("已连上", "Connected")) : say("还没连", "Not connected")}</Text>
                <If when={file()?.home}><Button title={on() ? say("去掉", "Disconnect") : say("连接", "Connect")} onPress={() => void flip(who(), !on()).catch((error: Error) => toast(error.message, true))} /></If>
              </View>
            );
          }}
        </Each>
      </View>
    </Scroll>
  );
}
// 停用、删除以前，把加进去的几行去掉
beforeLeaving(async () => {
  for (const who of ["claude", "codex"] as Who[]) {
    const file = await program.json<File>("agents", ["read", who]);
    if (has(file.text, file.hook)) await program.json("agents", ["write", who], { input: JSON.stringify({ was: file.text, now: change(file.text, who, file.hook, false) }) });
  }
});
widget.onPick(jump);
tool({ list: { view: () => <All /> }, setup: { view: () => <Setup /> }, go: { run: (input) => { const id = input.id ?? sessions().find((s) => s.state === "waiting")?.id; return id ? jump(id) : openCommand("list"); } } }, () => {
  take([]);
  started = false;
  void program.start<{ sessions: Session[] }>("agents", ["stay"], { message: (m) => take(m.sessions), end: ({ err }) => problem.set(err.trim() || say("停了", "Stopped")), keep: true });
});
