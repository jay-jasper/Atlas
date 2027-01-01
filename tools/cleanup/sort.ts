// Atlas 量到的一处处写成一行行：是什么、谁的、能不能动。不够大的合成一行。
import { say, type Weighed } from "atlas-sdk";
import { type Found, windows } from "./data";
import { type Spot, spots } from "./spots";
import { sweepOnWindows } from "./windows";

/** 没认出来的，多大才单独列一行。 */
const BIG = 500_000_000;
/** 认得出的，不到这么多不列。 */
const LEAST = 1_000_000;

/** 兜底要翻的地方：里面每个文件夹各算各的。没有“完全磁盘访问”时，容器那几处 Atlas 自己会绕开。 */
export const sweep = () => (windows() ? sweepOnWindows : SWEEP);
const SWEEP = [
  // iCloud 和网盘的文件不算系统数据，去翻还会弹窗、会开始下载
  { inside: "~/Library", except: ["Application Support", "Containers", "Group Containers", "Mobile Documents", "CloudStorage", "Calendars", "Reminders", "Daemon Containers"] },
  { inside: "~/Library/Application Support", except: ["AddressBook"] },
  { inside: "~/Library/Containers" }, { inside: "~/Library/Group Containers" },
  // 主目录里只看藏起来的，摆在明面上的是用户自己的
  { inside: "~", hidden: true, except: [".Trash", ".cache", ".config", ".local", ".DS_Store"] },
  { inside: "~/.cache" }, { inside: "~/.config" }, { inside: "~/.local/share" }, { inside: "~/.local/state" },
  { inside: "/Library", except: ["Application Support"] }, { inside: "/Library/Application Support" }, { inside: "/opt" }, { inside: "/usr/local" }, { inside: "/Users/Shared" },
];

const noAccess = () => say("没有“完全磁盘访问权限”，看不到", "Not visible without Full Disk Access");
/** 量到的加上说明。没有大小的写 `why`。 */
const story = (spot: Spot, one: Weighed): Found => ({
  ...spot, paths: one.paths ?? [], size: one.size, own: one.own, shut: one.shut, more: one.shut ? true : undefined, touched: one.changed || undefined, parts: one.parts,
});

/** 没单独列出来、但和以前比时要用的。 */
export interface Minor { id: string; own: number; shut: number }
/** 一次量的结果。`whole` 是有没有“完全磁盘访问”。 */
export function sorter(whole: boolean) {
  const known = new Map(spots().map((spot) => [spot.id, spot]));
  const rest = { size: 0, shut: 0, changed: 0, count: 0, parts: [] as { path: string; size: number }[] };
  const minor: Minor[] = [];
  /** 没量到的，不能当成没有。 */
  const blind: string[] = [];
  const small = (one: Weighed) => void minor.push({ id: one.id, own: one.own!, shut: one.shut ?? 0 });

  function swept(one: Weighed): Found | undefined {
    const path = one.id.slice(3);
    if (one.size === undefined) return void blind.push(one.id);
    if (one.size < BIG) {
      small(one);
      if (!one.size) return;
      rest.size += one.size;
      rest.shut += one.shut ?? 0;
      rest.changed = Math.max(rest.changed, one.changed ?? 0);
      rest.count++;
      rest.parts.push({ path, size: one.size });
      return;
    }
    const base = { id: one.id, name: path.split(/[\\/]/).at(-1)!, paths: [] };
    if (one.owner === "macOS") return story({ ...base, kind: "system", level: "keep", what: say("macOS 自己的数据", "macOS’s own data"), how: say("系统会管，不用动", "macOS looks after it") }, one);
    if (one.owner) return story({ ...base, kind: "app", level: "judge", name: say(`“${one.owner}”的数据`, `${one.owner} data`), what: say("它存的东西，可能有你的文件和设置", "What it stores, maybe including your files and settings"), how: say("到它的设置里清，不要直接删文件夹", "Clear it in the app’s settings rather than deleting the folder") }, one);
    return story({ ...base, kind: "other", level: "judge", what: say("没认出是谁的", "Couldn’t tell whose this is"), how: say("先在访达里看看是什么，认得再动", "Look at it in Finder first, and leave it if you’re not sure") }, one);
  }
  return {
    minor, blind,
    /** 要单独列一行的才返回。 */
    take(one: Weighed): Found | undefined {
      const spot = known.get(one.id);
      if (!spot) return swept(one);
      if (one.size === undefined) {
        // 容器那边单独说过了，装没装都不知道的不必一个个列
        if (one.lost === one.shut) return undefined;
        return { ...story(spot, {id: one.id}), why: !whole && one.home ? noAccess() : say("只有系统自己能看", "Only macOS itself can see this") };
      }
      if (one.size >= LEAST) return story(spot, one);
      return void small(one);
    },
    /** 都量完了，零碎的合成一行。 */
    left(): Found | undefined {
      const { count, parts, ...sum } = rest;
      if (!count) return undefined;
      return story({ id: "rest", kind: "app", level: "judge", name: say(`零零碎碎的 ${count} 个文件夹`, `${count} smaller folders`), what: say("每个都不到 500 MB，加起来这么多", "Each is under 500 MB. This is what they add up to"), how: say("一个个收拾不值当", "Not worth going through one by one"), paths: [] },
        { id: "rest", ...sum, own: 0, parts: parts.filter((part) => part.size > LEAST).sort((a, b) => b.size - a.size).slice(0, 5) });
    },
  };
}

/** 系统单独放的几个卷和快照：普通程序进不去，但系统肯说有多大。 */
export function system({ volumes = [], snapshots = 0 }: { volumes?: { role: string; size: number }[]; snapshots?: number }, whole: boolean): Found[] {
  const words: Record<string, [string, string, string]> = {
    VM: [say("内存不够时借用的空间", "Space borrowed when memory runs out"), say("开着的东西越多越大", "Grows with how much you have open"), say("退出占内存的应用，或者重新启动", "Quit apps that use a lot of memory, or restart")],
    Preboot: [say("开机要用的文件", "Startup files"), say("系统启动和登录前用的", "Used while starting up, before you log in"), say("没有它开不了机", "Your Mac can’t start without them")],
    Recovery: [say("恢复系统用的工具", "Recovery tools"), say("系统坏了靠它重装", "Used to reinstall macOS if something breaks"), say("留着救急", "Keep it for emergencies")],
    Update: [say("系统更新留下的文件", "System update files"), say("下载好等着装的，或者刚装完还没收走的", "Waiting to install, or not cleared yet after installing"), say("装完更新，系统会收走", "macOS clears them once the update is done")],
  };
  const out: Found[] = volumes.flatMap(({ role, size }) => {
    const [name, what, how] = words[role] ?? [];
    return name ? [{ id: `volume.${role}`, kind: "system", level: "keep", name, what: what!, how: how!, paths: [], size, own: size, shut: 0 }] : [];
  });
  if (snapshots) out.push({ id: "snapshots", kind: "system", level: "keep", name: say(`本机快照 ${snapshots} 个`, `${snapshots} local snapshots`), what: say("时间机器和系统更新前拍下的，用来退回去", "Taken by Time Machine and before updates, so you can go back"), how: say("空间不够时系统会自己删。想现在就看，命令只列出来，不删", "macOS deletes them when space runs low. The command only lists them"), paths: [], command: "tmutil listlocalsnapshots /", why: say("系统不说占了多大", "macOS doesn’t say how much they take") });
  if (!whole) out.push({ id: "containers", kind: "app", level: "judge", name: say("别的应用收在自己地盘里的数据", "Data apps keep to themselves"), what: say("App Store 装的应用大多放在这里", "Most App Store apps keep their data here"), how: say("到各个应用里清", "Clear it in each app"), paths: [], why: noAccess() });
  return out;
}
