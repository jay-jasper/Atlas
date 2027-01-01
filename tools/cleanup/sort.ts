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

const noAccess = () => say("没有“完全磁盘访问权限”，无法查看", "Not visible without Full Disk Access");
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
    if (one.owner === "macOS") return story({ ...base, kind: "system", level: "keep", what: say("macOS 自身的数据", "macOS’s own data"), how: say("由系统管理，无需处理", "macOS manages it") }, one);
    if (one.owner) return story({ ...base, kind: "app", level: "judge", name: say(`“${one.owner}”的数据`, `${one.owner} data`), what: say("应用保存的数据，可能包含你的文件和设置", "Data the app stores, which may include your files and settings"), how: say("请在应用的设置中清理，不要直接删除文件夹", "Clear it in the app’s settings rather than deleting the folder") }, one);
    return story({ ...base, kind: "other", level: "judge", what: say("无法识别所属应用", "Couldn’t tell which app this belongs to"), how: say("请先在访达中查看，不确定时不要删除", "Look at it in Finder first, and leave it if you’re not sure") }, one);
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
        return { ...story(spot, {id: one.id}), why: !whole && one.home ? noAccess() : say("仅系统可以访问", "Only macOS can access this") };
      }
      if (one.size >= LEAST) return story(spot, one);
      return void small(one);
    },
    /** 都量完了，零碎的合成一行。 */
    left(): Found | undefined {
      const { count, parts, ...sum } = rest;
      if (!count) return undefined;
      return story({ id: "rest", kind: "app", level: "judge", name: say(`${count} 个较小的文件夹`, `${count} smaller ${count === 1 ? "folder" : "folders"}`), what: say("每个不足 500 MB，此处为合计大小", "Each is under 500 MB. This is the total"), how: say("逐个清理意义不大", "Not worth going through one by one"), paths: [] },
        { id: "rest", ...sum, own: 0, parts: parts.filter((part) => part.size > LEAST).sort((a, b) => b.size - a.size).slice(0, 5) });
    },
  };
}

/** 系统单独放的几个卷和快照：普通程序进不去，但系统肯说有多大。 */
export function system({ volumes = [], snapshots = 0 }: { volumes?: { role: string; size: number }[]; snapshots?: number }, whole: boolean): Found[] {
  const words: Record<string, [string, string, string]> = {
    VM: [say("内存不足时使用的磁盘空间", "Disk space used when memory runs out"), say("打开的应用越多，占用越大", "Grows with how much you have open"), say("退出占用内存较多的应用，或重新启动", "Quit apps that use a lot of memory, or restart")],
    Preboot: [say("启动所需的文件", "Startup files"), say("系统启动和登录前使用", "Used while starting up, before you log in"), say("缺少这些文件将无法启动", "Your Mac can’t start without them")],
    Recovery: [say("恢复工具", "Recovery tools"), say("系统损坏时用于重新安装", "Used to reinstall macOS if something breaks"), say("请保留以备不时之需", "Keep them for emergencies")],
    Update: [say("系统更新文件", "System update files"), say("等待安装，或安装后尚未清理", "Waiting to install, or not cleared yet after installing"), say("更新完成后系统会自动清理", "macOS clears them once the update is done")],
  };
  const out: Found[] = volumes.flatMap(({ role, size }) => {
    const [name, what, how] = words[role] ?? [];
    return name ? [{ id: `volume.${role}`, kind: "system", level: "keep", name, what: what!, how: how!, paths: [], size, own: size, shut: 0 }] : [];
  });
  if (snapshots) out.push({ id: "snapshots", kind: "system", level: "keep", name: say(`本机快照 ${snapshots} 个`, `${snapshots} local ${snapshots === 1 ? "snapshot" : "snapshots"}`), what: say("由时间机器创建或在系统更新前创建，用于恢复", "Taken by Time Machine and before updates, so you can go back"), how: say("空间不足时系统会自动删除。此命令仅列出快照，不会删除。", "macOS deletes them when space runs low. The command only lists them."), paths: [], command: "tmutil listlocalsnapshots /", why: say("系统不提供其大小", "macOS doesn’t report their size") });
  if (!whole) out.push({ id: "containers", kind: "app", level: "judge", name: say("应用沙盒中的数据", "Sandboxed app data"), what: say("从 App Store 安装的应用大多将数据保存在这里", "Most App Store apps keep their data here"), how: say("请在各应用中清理", "Clear it in each app"), paths: [], why: noAccess() });
  return out;
}
