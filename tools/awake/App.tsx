import { apps, List, menuBar, type RunningApp, say, searchText, setting, toast, tool, widget } from "atlas-sdk";
import { effect, Image, signal, untracked } from "nsh";
import { saved } from "../shared/saved";
import { untilOf } from "../shared/until";
import { keep, type Keeping, type Why } from "./keep";
import { about, barNow, clock, type Kept, lasting, menuOf, moved } from "./plan";

const kept = signal<Kept | null>(null);
/** 上次选的几分钟，0 是一直。开关和菜单栏点一下就用它。 */
const last = saved("last", 0);
function show(now: Kept | null): void {
  kept.set(now);
  widget.set({ rows: now ? [{ id: "stop", title: about(now), note: say("点击停止", "Click to stop") }] : [], empty: say("电脑照常睡眠", "Your Mac sleeps as usual") });
}

let running: Keeping | undefined;
/** 第几次开始的。后来的一次开始了，先前那次就不算数。 */
let round = 0;
const WHY: Record<Why | "asked", [string, string, boolean]> = {
  asked: ["已停止，电脑照常睡眠", "Stopped. Your Mac sleeps as usual", false],
  time: ["到时间了，电脑照常睡眠", "Time’s up. Your Mac sleeps as usual", false], app: ["应用已退出，电脑照常睡眠", "The app quit. Your Mac sleeps as usual", false],
  downloaded: ["下载已完成，电脑照常睡眠", "Downloads finished. Your Mac sleeps as usual", false], stalled: ["下载已停滞 10 分钟，电脑照常睡眠", "The download made no progress for 10 minutes. Your Mac sleeps as usual", false],
  nothing: ["下载文件夹中没有正在下载的文件", "Nothing is downloading in your Downloads folder", true],
  folder: ["无法读取下载文件夹。请在“系统设置 › 隐私与安全性 › 文件与文件夹”中允许 Atlas", "Can’t read your Downloads folder. Allow Atlas in System Settings › Privacy & Security › Files & Folders", true],
  unplugged: ["未接通电源，电脑照常睡眠", "Not plugged in. Your Mac sleeps as usual", false],
  battery: ["电量低，已停止保持唤醒", "Battery is low. Your Mac can sleep again", false], failed: ["系统未允许保持唤醒", "macOS didn’t allow it to stay awake", true],
};
const tellWhy = (why: Why | "asked") => { const [zh, en, bad] = WHY[why]; toast(say(zh, en), bad); };
const rules = () => ({ screen: setting<boolean>("screen") ?? true, least: Number(setting("battery") ?? 20) });
async function start(next: Kept): Promise<void> {
  const mine = ++round;
  let made: Keeping;
  try {
    made = await keep(next, rules(), (why) => {
      if (mine !== round) return;
      running = undefined;
      show(null);
      tellWhy(why);
    });
  } catch (error) {
    if (mine === round) tellWhy((error as Error).message as Why);
    return;
  }
  if (mine !== round) return made.stop();
  running?.stop();
  running = made;
  show(next);
  toast(say(`正在保持唤醒：${about(next)}`, `Staying awake: ${about(next)}`));
}
async function span(minutes: number): Promise<void> {
  await start(minutes ? { from: Date.now(), until: Date.now() + minutes * 60_000 } : {});
  await last.set(minutes);
}
async function stop(): Promise<void> {
  if (!kept()) return toast(say("当前未保持唤醒", "Keep awake isn’t on"));
  round++;
  running?.stop();
  running = undefined;
  show(null);
  tellWhy("asked");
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
  if (now && !text) return toast(say(`已在保持唤醒：${about(now)}`, `Already staying awake: ${about(now)}`));
  return start({ plugged: true });
};

function Start() {
  const open = signal<RunningApp[]>([]);
  void apps.running({ icons: 32 }).then((all) => open.set(all));
  const rows = () => {
    const typed = searchText().trim();
    const at = untilOf(typed, Date.now());
    const row = (id: string, title: string, run: () => unknown, detail = "", icon = "") => ({ id, title, detail, icon, run });
    const fixed = [
      ...(kept() ? [row("stop", say("停止保持唤醒", "Stop"), stop, about(kept()!))] : []),
      row("forever", say("一直保持唤醒", "Until I stop it"), () => span(0)),
      ...[30, 60, 90, 120, 240].map((n) => row(`${n}`, n === 90 ? say("90 分钟", "90 minutes") : lasting(n), () => span(n), say(`到 ${clock(Date.now() + n * 60_000)}`, `until ${clock(Date.now() + n * 60_000)}`))),
      row("downloads", say("下载完成前保持唤醒", "Until downloads finish"), () => start({ downloads: true }), say("检查下载文件夹", "Watches your Downloads folder")),
      row("plugged", say("接通电源时保持唤醒", "While plugged in"), () => start({ plugged: true }), say("断开电源后停止", "Stops when unplugged")),
      ...open().map((app) => row(`app ${app.pid}`, say(`直到 ${app.name} 退出`, `Until ${app.name} quits`), () => start({ app }), "", app.icon ?? "")),
    ].filter((one) => one.title.toLowerCase().includes(typed.toLowerCase()));
    return at === null ? fixed : [row("typed", say(`到 ${clock(at)}`, `Until ${clock(at)}`), () => start({ from: Date.now(), until: at }), say(`${Math.round((at - Date.now()) / 60_000)} 分钟后`, `${Math.round((at - Date.now()) / 60_000)} minutes from now`)), ...fixed];
  };
  return (
    <List
      items={rows()}
      id={(row) => row.id}
      title={(row) => row.title}
      detail={(row) => row.detail}
      icon={(row) => <If when={row.icon}><Image src={row.icon} style={{ width: 24, height: 24 }} /></If>}
      selectFirst={searchText() !== ""}
      placeholder={say("输入时长或结束时间，例如 45、2 小时、18:30", "Duration or end time, such as 45, 2h or 18:30")}
      empty={say("无法识别这个时间", "Time not recognized")}
      actions={(row) => [{ title: say("选择", "Choose"), run: row.run }]}
    />
  );
}

widget.onPick(() => stop());
/** 滚轮来得很密，攒一小会儿再一起算。 */
const GATHER_MS = 60;
let steps = 0;
let gathering: ReturnType<typeof setTimeout> | undefined;
menuBar.onScroll((more) => {
  if (!kept()?.until) return;
  steps += more;
  gathering ??= setTimeout(() => {
    const [now, n] = [kept(), steps];
    [gathering, steps] = [undefined, 0];
    if (!now?.until) return;
    const until = moved(now.until, n, Date.now());
    running?.move(until);
    show({ ...now, until });
  }, GATHER_MS);
});
tool({
  start: { view: () => <Start /> }, stop: { run: stop }, toggle: { run: ({ text }) => toggle(text) },
  downloads: { run: () => start({ downloads: true }) }, plugged: { run: ({ text }) => plugged(text) },
}, () => {
  show(null);
  // 开着时改了设置，马上照新的来
  effect(() => {
    const now = rules();
    untracked(() => running?.change(now));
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
