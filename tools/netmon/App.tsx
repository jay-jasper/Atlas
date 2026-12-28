import { colors, db, List, openCommand, program, say, searchText, setting, tool, widget } from "atlas-sdk";
import { cleanup, computed, Image, resource, signal, Text, View } from "nsh";
import { saved } from "../shared/saved";
import { sizeText, speedText } from "../shared/units";
import { add, dayOf, monthStart, type Use } from "./usage";

const SECONDS = 5;
type Row = [string, number, number];
const now = signal<Row[]>([]);
/** 还没写进数据库的，每分钟写一次。 */
let pending = new Map<string, Use>();
const today = signal(new Map<string, Use>());
let day = dayOf(new Date());
const icons = saved<Record<string, string>>("icons", {});
const problem = signal("");

async function write(): Promise<void> {
  const [rows, on] = [[...pending.values()], day];
  pending = new Map();
  if (rows.length) await db.run(rows.map(({ app, down, up }) => ({
    sql: "INSERT INTO used (day, app, down, up) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (day, app) DO UPDATE SET down = down + ?3, up = up + ?4", params: [on, app, down, up],
  })));
}
async function take(rows: Row[]): Promise<void> {
  now.set(rows);
  const date = dayOf(new Date());
  if (date !== day) {
    await write();
    day = date;
    today.set(new Map());
  }
  pending = add(pending, rows);
  today.update((all) => add(all, rows));
  const total = rows.reduce((sum, [, down, up]) => [sum[0]! + down, sum[1]! + up], [0, 0]);
  const top = [...rows].sort((a, b) => b[1] + b[2] - a[1] - a[2]).slice(0, 4);
  widget.set({ rows: top.map(([app, down, up]) => ({ id: app, title: app, note: `↓ ${speedText(down / SECONDS)}  ↑ ${speedText(up / SECONDS)}`, image: icons()[app] })), note: `↓ ${speedText(total[0]! / SECONDS)}`, empty: say("现在没有应用在用网", "Nothing is using the network") });
}
async function start(): Promise<void> {
  await db.run([{ sql: "CREATE TABLE IF NOT EXISTS used (day TEXT, app TEXT, down REAL, up REAL, PRIMARY KEY (day, app))" }, { sql: "DELETE FROM used WHERE day < ?", params: [dayOf(new Date(Date.now() - 400 * 86_400_000))] }]);
  today.set(new Map((await db.query<{ app: string; down: number; up: number }>("SELECT app, down, up FROM used WHERE day = ?", [day])).map((use) => [use.app, use])));
  setInterval(() => void write(), 60_000);
  await program.start<{ apps: Row[]; icons: Record<string, string> }>("netmon", [], {
    keep: true,
    message({ apps, icons: fresh }) {
      problem.set("");
      if (Object.keys(fresh).length) void icons.set({ ...icons(), ...fresh });
      void take(apps);
    },
    end: ({ err }) => problem.set(err || say("记录停了", "Recording stopped")),
  });
}

interface Host {
  address: string;
  port: string;
  name: string;
  count: number;
}
function Hosts(props: { app: string }) {
  const hosts = resource(() => program.json<Host[]>("netmon", ["hosts", props.app], { seconds: 15 }));
  const since = resource(async () => (await db.query<{ day: string }>("SELECT min(day) AS day FROM used WHERE app = ?", [props.app]))[0]?.day ?? "");
  return (
    <View style={{ padding: 16, gap: 8 }}>
      <Text style={{ fontSize: 13, color: colors().sub }}>{since() ? say(`第一次记到它联网：${since()}`, `First seen on the network: ${since()}`) : ""}</Text>
      <Text style={{ fontSize: 13, fontWeight: 600, color: colors().text }}>{say("现在连着", "Connected to")}</Text>
      <If when={hosts()?.length} else={<Text style={{ fontSize: 13, color: colors().sub }}>{hosts() ? say("现在没有连着谁", "Nothing right now") : say("正在查…", "Looking…")}</Text>}>
        <Each of={(hosts() ?? []).slice(0, 14)}>
          {(host) => <Text style={{ numberOfLines: 1, fontSize: 13, color: colors().text }}>{`${host().name || host().address}:${host().port}`}</Text>}
        </Each>
      </If>
    </View>
  );
}

type Span = "now" | "today" | "month";
function Apps() {
  const span = signal<Span>("now");
  const month = signal<Use[]>([]);
  const loadMonth = async () => {
    await write();
    month.set(await db.query("SELECT app, sum(down) AS down, sum(up) AS up FROM used WHERE day >= ? GROUP BY app", [monthStart(new Date(), Number(setting("day") ?? 1))]) as unknown as Use[]);
  };
  void loadMonth();
  const timer = setInterval(() => void loadMonth(), 60_000);
  cleanup(() => clearInterval(timer));
  const rows = computed<Use[]>(() => {
    const all = span() === "month" ? month() : span() === "today" ? [...today().values()] : now().map(([app, down, up]) => ({ app, down: down / SECONDS, up: up / SECONDS }));
    return all.filter((use) => use.app.toLowerCase().includes(searchText().trim().toLowerCase())).sort((a, b) => b.down + b.up - a.down - a.up);
  });
  const text = (n: number) => (span() === "now" ? speedText(n) : sizeText(n));
  const next: Record<Span, Span> = { now: "today", today: "month", month: "now" };
  const names: Record<Span, () => string> = { now: () => say("现在", "Now"), today: () => say("今天", "Today"), month: () => say("这个月", "This month") };
  const total = () => rows().reduce((sum, use) => sum + use.down + use.up, 0);
  return (
    <List
      items={rows()}
      id={(use) => use.app}
      title={(use) => use.app}
      detail={(use) => `↓ ${text(use.down)}   ↑ ${text(use.up)}`}
      icon={(use) => <If when={icons()[use.app]} else={<View style={{ width: 24 }} />}>{(src) => <Image src={src()} style={{ width: 24, height: 24 }} />}</If>}
      preview={(use) => <Hosts app={use.app} />}
      selectFirst={searchText() !== ""}
      placeholder={say("找一个应用", "Find an app")}
      status={problem() || `${names[span()]()}：${text(total())}`}
      empty={span() === "now" ? say("现在没有应用在用网。只算 Atlas 开着的时候", "Nothing is using the network. Only counted while Atlas is open") : say("还没有记录。只算 Atlas 开着的时候", "Nothing recorded yet. Only counted while Atlas is open")}
      actions={() => [{ title: say(`看${names[next[span()]]()}的`, `Show ${names[next[span()]]().toLowerCase()}`), run: () => span.set(next[span()]) }]}
      always={[{ title: say("换一段时间", "Change period"), shortcut: "mod+t", run: () => span.set(next[span()]) }]}
    />
  );
}

widget.onPick(() => openCommand("apps"));
tool({ apps: { view: () => <Apps /> } }, () => void start());
