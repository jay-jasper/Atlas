import { ask, db, List, notify, say, searchText, type Sensor, setting, system, tool, widget, why } from "atlas-sdk";
import { resource, signal } from "nsh";
import { saved } from "../shared/saved";

type Kind = "mic" | "cam" | "scr" | "loc";
interface Using {
  kind: Kind;
  id: string;
  name: string;
}
interface Row extends Using {
  key: string;
  from: number;
  to: number | null;
}
/** 记录里一直用短的。 */
const KIND: Record<Sensor["kind"], Kind> = { microphone: "mic", camera: "cam", screen: "scr", location: "loc" };
const now = signal<(Using & { from: number })[]>([]);
const problem = signal("");
const changed = signal(0);
/** 用户说过"以后不用告诉我"的，写成 `mic com.app`。 */
const trusted = saved<string[]>("trusted", []);
const words = (kind: Kind) => ({ mic: say("麦克风", "microphone"), cam: say("摄像头", "camera"), scr: say("录屏", "screen recording"), loc: say("定位", "location") })[kind];
const ready = db.run([
  { sql: "CREATE TABLE IF NOT EXISTS used (key TEXT PRIMARY KEY, kind TEXT, id TEXT, name TEXT, since INTEGER, until INTEGER)" },
  // 上次没来得及记结束的，不知道用到几点
  { sql: "DELETE FROM used WHERE since < ?", params: [Date.now() - 30 * 86_400_000] },
]);
async function take(next: Using[]): Promise<void> {
  await ready;
  await trusted.ready;
  const same = (a: Using, b: Using) => a.kind === b.kind && a.id === b.id;
  const before = now();
  const added = next.filter((n) => !before.some((b) => same(b, n))).map((n) => ({ ...n, from: Date.now() }));
  const gone = before.filter((b) => !next.some((n) => same(b, n)));
  now.set([...before.filter((b) => !gone.includes(b)), ...added]);
  await db.run([
    ...added.map((a) => ({ sql: "INSERT OR REPLACE INTO used (key, kind, id, name, since, until) VALUES (?, ?, ?, ?, ?, NULL)", params: [`${a.kind} ${a.id} ${a.from}`, a.kind, a.id, a.name, a.from] })),
    ...gone.map((g) => ({ sql: "UPDATE used SET until = ? WHERE key = ?", params: [Date.now(), `${g.kind} ${g.id} ${g.from}`] })),
  ]);
  const tell = (setting("tell") as string | undefined) ?? "both";
  for (const a of added) {
    if (tell === "none" || trusted().includes(`${a.kind} ${a.id}`) || (tell === "both" && a.kind !== "mic" && a.kind !== "cam")) continue;
    void notify({ id: `${a.kind} ${a.id}`, title: say(`${a.name} 开始用${words(a.kind)}`, `${a.name} is using the ${words(a.kind)}`), silent: true, command: "show" });
  }
  changed.update((n) => n + 1);
  show();
}
const show = () => widget.set({ rows: now().map((u) => ({ id: "show", title: u.name, note: words(u.kind) })), empty: problem() || say("没有应用在用麦克风或摄像头", "Nothing is using the microphone or camera") });
const length = (s: number) => (s < 60 ? say(`${Math.round(s)} 秒`, `${Math.round(s)} s`) : s < 3600 ? say(`${Math.round(s / 60)} 分钟`, `${Math.round(s / 60)} min`) : say(`${(s / 3600).toFixed(1)} 小时`, `${(s / 3600).toFixed(1)} h`));
function History() {
  const rows = resource(() => ({ n: changed() }), async () => (await ready, db.query<Row>("SELECT key, kind, id, name, since AS \"from\", until AS \"to\" FROM used ORDER BY since DESC LIMIT 1000")));
  const live = (r: Row) => now().some((u) => u.kind === r.kind && u.id === r.id && u.from === r.from);
  const mark = (r: Row) => `${r.kind} ${r.id}`;
  return (
    <List
      items={(rows() ?? []).filter((r) => `${r.name} ${words(r.kind)}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={rows.loading()}
      id={(r) => r.key}
      title={(r) => say(`${r.name} 用了${words(r.kind)}`, `${r.name} used the ${words(r.kind)}`)}
      detail={(r) => `${new Date(r.from).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}  ${live(r) ? say("正在用", "now") : r.to ? length((r.to - r.from) / 1000) : say("不知道用到几点", "end unknown")}`}
      selectFirst={searchText() !== ""}
      placeholder={say("找应用", "Find an app")}
      status={problem() || (now().length ? say(`${now().length} 个正在用`, `${now().length} in use`) : say("现在没有在用的", "Nothing in use"))}
      empty={say("从现在开始记，还没有应用用过", "Watching from now on. Nothing yet")}
      actions={(r) => [
        trusted().includes(mark(r))
          ? { title: say(`它再用${words(r.kind)}时告诉我`, `Tell me when it uses the ${words(r.kind)}`), run: () => trusted.set(trusted().filter((t) => t !== mark(r))) }
          : { title: say(`它用${words(r.kind)}不用告诉我`, `Don’t tell me about this`), run: () => trusted.set([...trusted(), mark(r)]) },
        {
          title: say("清空记录", "Clear history"),
          async run() {
            if ((await ask(say("清空全部记录？", "Clear all history?"), [say("清空", "Clear"), say("取消", "Cancel")])) !== 0) return;
            await db.run([{ sql: "DELETE FROM used" }]);
            changed.update((n) => n + 1);
          },
        },
      ]}
    />
  );
}
tool({ show: { view: () => <History /> } }, () => {
  show();
  const stopped = (reason: string) => { problem.set(reason || say("停了", "Stopped")); show(); };
  system.onSensors((all) => void take(all.map((one) => ({ ...one, kind: KIND[one.kind] }))), (code) => stopped(why(code))).catch((error: Error) => stopped(error.message));
});
