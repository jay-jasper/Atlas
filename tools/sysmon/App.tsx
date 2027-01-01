import { ask, beforeLeaving, colors, List, menuBar, openCommand, openWindow, say, searchText, setChrome, setting, toast, tool, widget } from "atlas-sdk";
import { computed, effect, Image, Scroll, signal, Text, View } from "nsh";
import { Spark } from "../shared/Spark";
import { sizeText, speedText } from "../shared/units";
import { culprit, itemOf, menuOf, MOST, NET, partOf, percent, said } from "./bar";
import { Dashboard } from "./Desk";
import { Glance } from "./Glance";
import { type Minute, type Sample, slots, type Timed } from "./history";
import { busiest, end, endTitle, type Process, reveal, type Row, single, sorted, type Target } from "./processes";
import { follow } from "./devices";
import { record } from "./net";
import { quietText, toggleQuiet } from "./quiet";
import { freeAll, isSlow, slowDown, speedUp } from "./slow";
import { words } from "./verdict";
import { current, has, latest, limits, live, mainPieces, minutes, pressure, problem, refresh, restart, start, verdict, watch } from "./sampler";
import { Setup } from "./Setup";

const LIVE = 60;
const memoryText = (s: Sample) => `${sizeText(s.memory.used, 1024)} / ${sizeText(s.memory.all, 1024)}`;

/** 一项：名字、现在多少、最近一分钟和 24 小时的走势。 */
function Meter(props: { name: string; value: string; note?: string; now: number[]; day?: (number | null)[]; most?: number }) {
  return (
    <View role="group" style={{ flex: 1, gap: 4 }}>
      <Text style={{ fontSize: 12, color: colors().sub }}>{props.name}</Text>
      <Text style={{ fontSize: 22, fontWeight: 600, color: colors().text }}>{props.value}</Text>
      <Text style={{ fontSize: 12, height: 16, color: colors().sub }}>{props.note ?? ""}</Text>
      <Spark height={44} most={props.most} values={wide() && props.day ? props.day : [...Array<null>(Math.max(0, LIVE - props.now.length)).fill(null), ...props.now]} label={say(`${props.name}的走势`, `${props.name} over time`)} />
    </View>
  );
}
const wide = signal(false);

/** 先请它退；不肯退，再问要不要强制。`force` 是一上来就要强制的。 */
async function finish(one: Target, force = false): Promise<void> {
  const sure = (text: string) => ask(text, [say("强制结束", "Force quit"), say("取消", "Cancel")]);
  if (force && (await sure(say(`强制结束 ${one.name}？未保存的内容会丢失。`, `Force ${one.name} to quit? Unsaved work will be lost.`))) !== 0) return;
  let done = await end(one, force);
  if (!done && !force) {
    if ((await sure(say(`${one.name} 没有退出，可能正在询问是否保存。强制结束会丢失未保存的内容。`, `${one.name} didn’t quit. It may be asking you to save. Forcing it to quit loses unsaved work.`))) !== 0) return;
    done = await end(one, true);
  }
  toast(done ? say(`${one.name} 已结束`, `${one.name} ended`) : say("未能结束", "Couldn’t end it"), !done);
  refresh();
}
/** 从面板里一下就结束的，先问一句。 */
async function askFirst(one: Target): Promise<void> {
  if ((await ask(one.app ? say(`结束整个 ${one.name}？`, `Quit all of ${one.name}?`) : say(`结束 ${one.name}？未保存的内容可能会丢失。`, `End ${one.name}? Unsaved work may be lost.`), [say("结束", "End"), say("取消", "Cancel")])) === 0) await finish(one);
}

function Overview() {
  watch("desk");
  busiest();
  const slow = () => { const now = verdict(); return now && now.kind !== "fine" && now.row?.mine ? now.row : undefined; };
  effect(() =>
    setChrome({
      search: false, title: say("系统监控", "System monitor"), status: wide() ? say("最近 24 小时", "Last 24 hours") : say("最近一分钟", "Last minute"),
      actions: [
        { title: wide() ? say("显示最近一分钟", "Show the last minute") : say("显示最近 24 小时", "Show the last 24 hours"), run: () => wide.set(!wide()) },
        { title: say("最忙的程序", "Busiest programs"), shortcut: "mod+p", run: () => openCommand("processes") },
        ...(slow() ? [{ title: endTitle(slow()!), run: () => askFirst(slow()!) }] : []),
        ...(problem() ? [{ title: say("重新启动监控程序", "Restart monitoring"), run: restart }] : []),
      ],
    }),
  );
  const day = (of: (m: Minute) => number) => slots(minutes(), of, Date.now());
  const recent = (of: (s: Timed) => number) => live().slice(-LIVE).map(of);
  return (
    <Scroll style={{ flex: 1 }}>
      <If when={latest()} else={<Text style={{ padding: 24, fontSize: 13, color: colors().sub }}>{problem() ? say(`监控程序已停止：${problem()}`, `Monitoring stopped: ${problem()}`) : say("正在读取…", "Reading…")}</Text>}>
        {(s) => (
          <View style={{ paddingHorizontal: 24, paddingVertical: 12, gap: 24 }}>
            <If when={verdict()}>
              {(now) => (
                <View role="group" style={{ gap: 2 }}>
                  <Text role="header" style={{ fontSize: 18, fontWeight: 700, numberOfLines: 1, color: colors().text }}>{words(now(), s()).title}</Text>
                  <Text style={{ fontSize: 13, numberOfLines: 1, color: colors().sub }}>{words(now(), s()).note}</Text>
                </View>
              )}
            </If>
            <View style={{ flexDirection: "row", gap: 28 }}>
              <Meter name={say("处理器", "CPU")} value={percent(s().cpu)} note={say(`${s().cores.length} 个核心，最忙的 ${percent(Math.max(0, ...s().cores))}`, `${s().cores.length} cores, busiest ${percent(Math.max(0, ...s().cores))}`)} most={100} now={recent((x) => x.cpu)} day={day((m) => m.cpu)} />
              <Meter name={say("内存", "Memory")} value={percent((100 * s().memory.used) / s().memory.all)} note={`${memoryText(s())}${say("，", ", ")}${pressure(s().memory.pressure)}`} most={100} now={recent((x) => (100 * x.memory.used) / x.memory.all)} day={day((m) => m.memory)} />
            </View>
            <View style={{ flexDirection: "row", gap: 28 }}>
              <Meter name={say("下载", "Download")} value={speedText(s().down)} now={recent((x) => x.down)} day={day((m) => m.down)} />
              <Meter name={say("上传", "Upload")} value={speedText(s().up)} now={recent((x) => x.up)} day={day((m) => m.up)} />
            </View>
            <View style={{ flexDirection: "row", gap: 28 }}>
              <Meter name={say("磁盘读写", "Disk activity")} value={speedText(s().read + s().write)} note={say(`读 ${speedText(s().read)}，写 ${speedText(s().write)}`, `Read ${speedText(s().read)}, write ${speedText(s().write)}`)} now={recent((x) => x.read + x.write)} />
              <If when={has().includes("gpu")} else={<View style={{ flex: 1 }} />}>
                <Meter name={say("显卡", "GPU")} value={percent(s().gpu ?? 0)} most={100} now={recent((x) => x.gpu ?? 0)} />
              </If>
            </View>
            <Text style={{ fontSize: 13, lineHeight: 20, color: colors().sub }}>
              {[
                s().size ? say(`磁盘还剩 ${sizeText(s().free)}，共 ${sizeText(s().size)}`, `${sizeText(s().free)} free of ${sizeText(s().size)}`) : "",
                s().memory.swap > 0 ? say(`交换到磁盘的内存 ${sizeText(s().memory.swap, 1024)}`, `${sizeText(s().memory.swap, 1024)} swapped to disk`) : "",
                [s().heat === null ? "" : said("heat", s()), s().power === null ? "" : said("power", s())].filter(Boolean).join(say("，", ", ")),
                s().fans.length ? say(`风扇 ${s().fans.map((n) => `${n} 转`).join("、")}`, `Fans ${s().fans.map((n) => `${n} rpm`).join(", ")}`) : "",
                s().battery ? `${said("battery", s())}${say("，", ", ")}${said("left", s())}` : "",
              ].filter(Boolean).join("\n")}
            </Text>
          </View>
        )}
      </If>
    </Scroll>
  );
}

type Line = { row: Row; part?: Process };
function Processes() {
  const { all, problem: missing } = busiest();
  const byMemory = signal(false);
  /** 展开了哪几个应用。 */
  const open = signal<string[]>([]);
  const found = computed(() => {
    const words = searchText().trim().toLowerCase();
    return sorted((all() ?? []).filter((row) => [row, ...row.parts].some((one) => one.name.toLowerCase().includes(words))), byMemory()).slice(0, 40);
  });
  const shown = computed(() => found().flatMap((row): Line[] => [{ row }, ...(row.count > 1 && open().includes(row.id) ? sorted(row.parts, byMemory()).map((part) => ({ row, part })) : [])]));
  const target = ({ row, part }: Line) => (part ? single(part) : row);
  return (
    <List
      items={shown()}
      loading={all() === null && !missing()}
      id={({ row, part }) => (part ? `${row.id}/${part.pid} ${part.started}` : row.id)}
      title={({ row, part }) => part?.name ?? row.name}
      detail={({ row, part }) => `${!part && row.count > 1 ? say(`${row.count} 个进程    `, `${row.count} ${row.count === 1 ? "process" : "processes"}    `) : ""}${(part ?? row).cpu.toFixed(1)}%    ${sizeText((part ?? row).memory, 1024)}`}
      icon={({ row, part }) => <If when={!part && row.icon} else={<View style={{ width: part ? 40 : 24 }} />}><Image src={row.icon} style={{ width: 24, height: 24 }} /></If>}
      selectFirst={searchText() !== ""}
      placeholder={say("查找程序", "Find a program")}
      status={byMemory() ? say("按内存排序", "Sorted by memory") : say("按处理器排序", "Sorted by CPU")}
      empty={all() === null ? missing() : say("没有找到", "Nothing found")}
      actions={(line) => [
        ...((line.part ?? line.row).mine ? [{ title: endTitle(target(line)), run: () => finish(target(line)) }, { title: say("强制结束", "Force quit"), run: () => finish(target(line), true) }] : []),
        ...(line.row.count > 1 && !line.part ? [{
          title: open().includes(line.row.id) ? say("收起", "Collapse") : say(`显示 ${line.row.count} 个进程`, `Show ${line.row.count} processes`), shortcut: "mod+o",
          run: () => open.update((ids) => (ids.includes(line.row.id) ? ids.filter((id) => id !== line.row.id) : [...ids, line.row.id])),
        }] : []),
        ...(line.row.mine && !line.part ? [isSlow(line.row.id) ? { title: say("恢复正常速度", "Restore normal speed"), run: () => speedUp(line.row.id) } : { title: say("放慢", "Slow down"), run: () => slowDown(line.row) }] : []),
        { title: say("在访达中显示", "Show in Finder"), run: () => reveal(target(line)) },
      ]}
      always={[{ title: byMemory() ? say("按处理器排序", "Sort by CPU") : say("按内存排序", "Sort by memory"), shortcut: "mod+s", run: () => byMemory.set(!byMemory()) }]}
    />
  );
}

/** 用户没放图标，就不算。 */
function paintBar(): void {
  effect(() => {
    if (!menuBar.on()) return;
    const now = latest();
    const all = mainPieces().map((piece) => ({ item: itemOf(piece), part: partOf(piece, live(), limits()) })).filter((one) => one.part);
    // 越线时说名字，默认关：会把左边别人的图标挤开一次
    const line = limits();
    const who = setting("blame") === true && now && ((line.cpu > 0 && now.cpu > line.cpu) || (line.memory && now.memory.pressure >= 4)) ? current()?.who[0] : undefined;
    menuBar.set({
      parts: [...(who ? [culprit(who.name, who.cpu)] : []), ...all.map((one) => one.part!)].slice(0, MOST),
      tip: now ? [...new Set(all.map((one) => one.item))].map((item) => said(item, now)).join("\n") : say("系统监控", "System monitor"),
    });
  });
}
const net = menuBar.icon(NET);
/** 单独的网速图标。 */
function paintNet(): void {
  effect(() => {
    const now = latest();
    if (net.on() && now) net.set({ parts: [partOf("network.lines", live(), limits())!], tip: said("network", now) });
  });
}
menuBar.panel(() => <Glance />, { width: 320 });
net.panel(() => <Glance />, { width: 320 });
menuBar.onItem((id) => (id === "quiet" ? toggleQuiet() : openWindow("settings")));
beforeLeaving(freeAll);

widget.onPick((id) => (id === "network" || id === "battery" ? openWindow("desk", { id: id === "battery" ? "power" : id }) : openCommand("overview")));
tool({
  overview: { view: () => <Overview /> },
  desk: { window: { title: () => say("监控台", "Monitor desk"), width: 1080, height: 780, minWidth: 860, minHeight: 520, view: (input) => <Dashboard page={input.id} /> } },
  ...Object.fromEntries(["network", "power", "devices"].map((id) => [id, { run: () => openWindow("desk", { id }) }])),
  processes: { view: () => <Processes /> },
  settings: { window: { title: () => say("系统监控设置", "System monitor settings"), width: 760, height: 760, minWidth: 640, minHeight: 480, view: () => <Setup /> } },
}, () => {
  paintBar();
  paintNet();
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(quietText())); });
  record();
  follow();
  void start().catch((error: unknown) => problem.set(error instanceof Error ? error.message : String(error)));
}, undefined, () => openWindow("settings"));
