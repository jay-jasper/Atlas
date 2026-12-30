import { List, menuBar, program, type Running, say, searchText, setting, toast, tool, widget } from "atlas-sdk";
import { effect, Image, signal, untracked } from "nsh";
import { saved } from "../shared/saved";
import { untilOf } from "../shared/until";
import { about, barNow, clock, type Kept, lasting, menuOf } from "./plan";

interface App {
  pid: number;
  name: string;
  icon: string;
}
const kept = signal<Kept | null>(null);
/** 上次选的几分钟，0 是一直。开关和菜单栏点一下就用它。 */
const last = saved("last", 0);
function show(now: Kept | null): void {
  kept.set(now);
  widget.set({ rows: now ? [{ id: "stop", title: about(now), note: say("点一下停掉", "Click to stop") }] : [], empty: say("电脑照常睡眠", "Your Mac sleeps as usual") });
}

let helper: Promise<Running> | undefined;
/** 刚开始的那次，本地程序答应了才说一声。 */
let fresh = false;
const WHY: Record<string, [string, string, boolean]> = {
  asked: ["已停止，电脑照常睡眠", "Stopped. Your Mac sleeps as usual", false],
  time: ["到时间了，电脑照常睡眠", "Time’s up. Your Mac sleeps as usual", false], app: ["应用退出了，电脑照常睡眠", "The app quit. Your Mac sleeps as usual", false],
  downloaded: ["下载完了，电脑照常睡眠", "Downloads finished. Your Mac sleeps as usual", false], stalled: ["下载十分钟没动静，电脑照常睡眠", "The download stopped moving for 10 minutes. Your Mac sleeps as usual", false],
  nothing: ["下载文件夹里没有正在下的东西", "Nothing is downloading in your Downloads folder", true],
  folder: ["看不了下载文件夹。到“系统设置 › 隐私与安全性 › 文件与文件夹”里允许 Atlas", "Can’t look in Downloads. Allow Atlas in System Settings › Privacy & Security › Files & Folders", true],
  unplugged: ["没插电源，电脑照常睡眠", "Not plugged in. Your Mac sleeps as usual", false],
  battery: ["电量低，已停止保持唤醒", "Battery is low. Your Mac can sleep again", false], failed: ["系统没答应保持唤醒", "macOS refused to stay awake", true],
};
const connect = () => (helper ??= program.start<{ on: boolean; why?: string }>("awake", [], {
  message({ on, why }) {
    const now = kept();
    if (on) {
      if (fresh && now) toast(say(`保持唤醒：${about(now)}`, `Staying awake: ${about(now)}`));
      return void (fresh = false);
    }
    show(null);
    const said = WHY[why ?? ""];
    if (said) toast(say(said[0], said[1]), said[2]);
  },
  end() {
    helper = undefined;
    if (kept()) toast(say("保持唤醒意外停了", "Staying awake stopped unexpectedly"), true);
    show(null);
  },
}));
const rules = () => ({ screen: setting<boolean>("screen") ?? true, least: Number(setting("battery") ?? 20) });
async function start(next: Kept): Promise<void> {
  const running = await connect();
  // 先记下再说：本地程序可能马上回“不行”
  show(next);
  fresh = true;
  await running.send({ on: true, ...rules(), until: next.until, app: next.app?.pid, downloads: next.downloads, plugged: next.plugged });
}
async function span(minutes: number): Promise<void> {
  await start(minutes ? { until: Date.now() + minutes * 60_000 } : {});
  await last.set(minutes);
}
async function stop(): Promise<void> {
  if (!kept()) return toast(say("没有在保持唤醒", "Not keeping awake"));
  await (await connect()).send({ on: false });
}
/** 菜单里点了多久就换成多久；没带的才是开关。 */
async function toggle(text?: string): Promise<void> {
  if (text !== undefined && /^\d+$/.test(text)) return span(Number(text));
  if (kept()) return stop();
  return span(await last.ready.then(() => last()));
}
/** 自动化叫它时不带字，可能叫好几次：已经开着就不动，免得把用户定好的换掉。 */
const plugged = (text?: string) => {
  const now = kept();
  if (now && !text) return toast(say(`已经在保持唤醒：${about(now)}`, `Already staying awake: ${about(now)}`));
  return start({ plugged: true });
};

function Start() {
  const apps = signal<App[]>([]);
  void program.json<App[]>("awake", ["apps"], { seconds: 10 }).then((all) => apps.set(all));
  const rows = () => {
    const typed = searchText().trim();
    const at = untilOf(typed, Date.now());
    const row = (id: string, title: string, run: () => unknown, detail = "", icon = "") => ({ id, title, detail, icon, run });
    const fixed = [
      ...(kept() ? [row("stop", say("停止保持唤醒", "Stop"), stop, about(kept()!))] : []),
      row("forever", say("一直保持", "Until I stop it"), () => span(0)),
      ...[30, 60, 90, 120, 240].map((n) => row(`${n}`, n === 90 ? say("90 分钟", "90 minutes") : lasting(n), () => span(n), say(`到 ${clock(Date.now() + n * 60_000)}`, `until ${clock(Date.now() + n * 60_000)}`))),
      row("downloads", say("下载完再睡", "Until downloads finish"), () => start({ downloads: true }), say("看下载文件夹", "Watches your Downloads folder")),
      row("plugged", say("插着电时别睡", "While plugged in"), () => start({ plugged: true }), say("拔掉就停", "Stops when unplugged")),
      ...apps().map((app) => row(`app ${app.pid}`, say(`直到 ${app.name} 退出`, `Until ${app.name} quits`), () => start({ app }), "", app.icon)),
    ].filter((one) => one.title.toLowerCase().includes(typed.toLowerCase()));
    return at === null ? fixed : [row("typed", say(`到 ${clock(at)}`, `Until ${clock(at)}`), () => start({ until: at }), say(`还有 ${Math.round((at - Date.now()) / 60_000)} 分钟`, `${Math.round((at - Date.now()) / 60_000)} minutes from now`)), ...fixed];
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
tool({
  start: { view: () => <Start /> }, stop: { run: stop }, toggle: { run: ({ text }) => toggle(text) },
  downloads: { run: () => start({ downloads: true }) }, plugged: { run: ({ text }) => plugged(text) },
}, () => {
  show(null);
  // 开着时改了设置，马上照新的来
  effect(() => {
    const now = rules();
    untracked(() => { if (kept()) void helper?.then((running) => running.send(now)); });
  });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(kept())); });
  effect(() => {
    if (!menuBar.on()) return;
    const draw = () => menuBar.set(barNow(kept(), last(), Date.now()));
    draw();
    if (!kept()?.until) return;
    const timer = setInterval(draw, 10_000);
    return () => clearInterval(timer);
  });
});
