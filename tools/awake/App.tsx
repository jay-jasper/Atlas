import { List, program, type Running, say, searchText, setting, toast, tool, widget } from "atlas-sdk";
import { Image, signal } from "nsh";
import { untilOf } from "../shared/until";

interface Kept {
  until?: number;
  app?: { pid: number; name: string };
}
interface App {
  pid: number;
  name: string;
  icon: string;
}
const kept = signal<Kept | null>(null);
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const about = (now: Kept) => (now.app ? say(`直到 ${now.app.name} 退出`, `Until ${now.app.name} quits`) : now.until ? say(`到 ${clock(now.until)}`, `Until ${clock(now.until)}`) : say("一直，直到你停掉", "Until you stop it"));
function show(now: Kept | null): void {
  kept.set(now);
  widget.set({ rows: now ? [{ id: "stop", title: about(now), note: say("点一下停掉", "Click to stop") }] : [], empty: say("电脑照常睡眠", "Your Mac sleeps as usual") });
}

let helper: Promise<Running> | undefined;
const WHY: Record<string, [string, string, boolean]> = {
  time: ["到时间了，电脑照常睡眠", "Time’s up. Your Mac sleeps as usual", false], app: ["应用退出了，电脑照常睡眠", "The app quit. Your Mac sleeps as usual", false],
  battery: ["电量低，已停止保持唤醒", "Battery is low. Your Mac can sleep again", false], failed: ["系统没答应保持唤醒", "macOS refused to stay awake", true],
};
const connect = () => (helper ??= program.start<{ on: boolean; why: string }>("awake", [], {
  message({ why }) {
    show(null);
    const said = WHY[why];
    if (said) toast(say(said[0], said[1]), said[2]);
  },
  end() {
    helper = undefined;
    if (kept()) toast(say("保持唤醒意外停了", "Staying awake stopped unexpectedly"), true);
    show(null);
  },
}));
async function start(next: Kept): Promise<void> {
  const running = await connect();
  await running.send({ on: true, screen: setting<boolean>("screen") ?? true, least: Number(setting("battery") ?? 20), until: next.until, app: next.app?.pid });
  show(next);
  toast(say(`保持唤醒：${about(next)}`, `Staying awake: ${about(next)}`));
}
async function stop(): Promise<void> {
  if (!kept()) return toast(say("没有在保持唤醒", "Not keeping awake"));
  await (await connect()).send({ on: false });
  toast(say("已停止，电脑照常睡眠", "Stopped. Your Mac sleeps as usual"));
}

function Start() {
  const apps = signal<App[]>([]);
  void program.json<App[]>("awake", ["apps"], { seconds: 10 }).then((all) => apps.set(all));
  const rows = () => {
    const typed = searchText().trim();
    const at = untilOf(typed, Date.now());
    const hours = (n: number) => ({ id: `${n}`, title: n < 1 ? say(`${n * 60} 分钟`, `${n * 60} minutes`) : say(`${n} 小时`, n === 1 ? "1 hour" : `${n} hours`), detail: say(`到 ${clock(Date.now() + n * 3_600_000)}`, `until ${clock(Date.now() + n * 3_600_000)}`), icon: "", run: () => start({ until: Date.now() + n * 3_600_000 }) });
    const fixed = [
      ...(kept() ? [{ id: "stop", title: say("停止保持唤醒", "Stop"), detail: about(kept()!), icon: "", run: stop }] : []),
      { id: "forever", title: say("一直保持", "Until I stop it"), detail: "", icon: "", run: () => start({}) },
      ...[0.5, 1, 2, 4].map(hours),
      ...apps().map((app) => ({ id: `app ${app.pid}`, title: say(`直到 ${app.name} 退出`, `Until ${app.name} quits`), detail: "", icon: app.icon, run: () => start({ app }) })),
    ].filter((row) => row.title.toLowerCase().includes(typed.toLowerCase()));
    return at === null ? fixed : [{ id: "typed", title: say(`到 ${clock(at)}`, `Until ${clock(at)}`), detail: say(`还有 ${Math.round((at - Date.now()) / 60_000)} 分钟`, `${Math.round((at - Date.now()) / 60_000)} minutes from now`), icon: "", run: () => start({ until: at }) }, ...fixed];
  };
  return (
    <List
      items={rows()}
      id={(row) => row.id}
      title={(row) => row.title}
      detail={(row) => row.detail}
      icon={(row) => <If when={row.icon}><Image src={row.icon} style={{ width: 24, height: 24 }} /></If>}
      selectFirst={searchText() !== ""}
      placeholder={say("多久，或者到几点：45、2 小时、18:30", "How long, or until when: 45, 2h, 18:30")}
      empty={say("看不懂这个时间", "That isn’t a time")}
      actions={(row) => [{ title: say("就这样", "Choose"), run: row.run }]}
    />
  );
}

widget.onPick(() => stop());
tool({ start: { view: () => <Start /> }, stop: { run: stop } }, () => show(null));
