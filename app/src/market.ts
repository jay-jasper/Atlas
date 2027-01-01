// 应用市场：拿总表，找工具，下载，更新。装之前都要经过安装页。
import { Search, Tools } from "atlas-native";
import { computed, effect, signal, Storage } from "nsh";
import command from "../assets/command.svg";
import { t } from "./text";
import type { CategoryId, PaletteColor } from "./categories";
import { start, stopTool } from "./runner";
import { languages } from "./settings";
import type { ToolLook } from "./state";
import { fromNative, refreshTools, startsItself, type Tool, toolOf } from "./tools";
import { lookForUpdate } from "./update";

/** 工具能用在哪，和 Rust 那边 `Manifest::has` 对应。 */
export type Place = "window" | "menuBar" | "widget" | "results" | "sync";
/** 官方挑的一组常用工具。 */
export interface Picked {
  title: string;
  note: string;
  symbol: string;
  tools: string[];
}

/** 市场里的一个工具，和 Rust 那边 `tools::market` 对应。 */
export interface Offer {
  id: string;
  name: string;
  summary: string;
  /** 每种语言的名字，搜索用。 */
  names: string[];
  category: CategoryId;
  color?: PaletteColor | null;
  repo: string;
  official: boolean;
  version: string;
  url: string;
  sha256: string;
  size: number;
  installed: boolean;
  update: boolean;
  /** 收录、最近一次更新是什么时候，毫秒。 */
  added: number;
  published: number;
  /** 新版多要了哪些权限，要用户同意。 */
  extra: string[];
  /** 随应用一起来的，不用下载。 */
  folder?: string;
  icon?: string | null;
  /** 长一点的介绍，空行分段。 */
  about?: string;
  /** 介绍没有用户的语言时，给他看的是哪种。 */
  foreign?: string | null;
  languages?: string[];
  background?: boolean;
  /** 工具自己的彩色图标，和截图。 */
  logo?: string | null;
  pictures?: string[];
  /** 作者配的几套样子。 */
  looks?: ToolLook[];
  /** 除了命令还能用在哪。 */
  has?: Place[];
  /** 能装在哪几个系统上。Mac 只有一种芯片的包时是 `macos-aarch64` 这样。 */
  platforms?: string[];
  /** 这台电脑为什么装不了：不支持这个系统、没有这种芯片的包、要新一点的 Atlas。能装的是空的。 */
  lacks?: "system" | "chip" | "atlas" | null;
  /** 这一版改了什么，和最近几版。 */
  notes?: string;
  history?: { version: string; published: number; notes: string }[];
  /** 有哪些命令，和建议的快捷键。 */
  actions?: { title: string; icon?: string; keys?: string | null }[];
  permissions?: { name: string; why: string; sensitive: boolean }[];
}

const INDEX = "https://jay-jasper.github.io/atlas-plugins/index.json";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_BYTES = 100 << 20;
const AUTO_KEY = "autoUpdate";
const SEEN_KEY = "marketSeen";

const found = signal<Found>({ time: 0, tools: [] });
interface Found { time: number; tools: Offer[]; picks?: Picked[] }
/** 随应用一起来的工具，没联网也能装。 */
const bundled = signal<Tool[]>([]);
export const setBundled = (list: Tool[]) => bundled.set(list.filter((tool) => !tool.problem));
const parts = (version: string) => version.split(".").map((part) => Number(part) || 0);
/** 版本号从前往后比，大的在后。 */
export const byVersion = (a: string, b: string) => parts(a).reduce((found, part, i) => found || part - (parts(b)[i] ?? 0), 0);
/** 市场里的，加上随应用来的；这台电脑装不了的也在里面。两边都有的看新的那份，一样新就用随应用来的，不用下载。 */
export const everyOffer = computed(() => {
  const listed = found().tools;
  const own = new Map(bundled().map((tool) => [tool.id, fromBundle(tool)]));
  const both = listed.map((one) => {
    const mine = own.get(one.id);
    own.delete(one.id);
    const ahead = mine ? (one.lacks ? 1 : byVersion(mine.version, one.version)) : -1;
    return !mine || ahead < 0 ? one : ahead ? { ...mine, repo: one.repo, added: one.added } : { ...one, folder: mine.folder };
  });
  return [...both, ...own.values()];
});
/** 这台电脑能装的和已经装着的。推荐、分类、计数都看它。 */
export const offers = computed(() => everyOffer().filter((offer) => offer.installed || !offer.lacks));
function fromBundle(tool: Tool): Offer {
  return {
    id: tool.id, name: tool.name, summary: tool.summary ?? "", names: [tool.name, ...tool.commands.map((c) => c.title)], category: tool.category, color: tool.color,
    repo: tool.repo ?? "", official: true, version: tool.version ?? "", url: "", sha256: "", size: tool.size ?? 0, installed: !!toolOf(tool.id), update: false,
    added: 0, published: 0, extra: [], folder: tool.folder, icon: tool.commands[0]?.icon, logo: tool.logo, pictures: tool.pictures, looks: tool.looks, has: tool.has,
    about: tool.about, foreign: tool.foreign, languages: tool.languages, background: tool.background, permissions: tool.permissions,
    actions: tool.commands.filter((c) => !c.hidden).map((c) => ({ title: c.title, icon: c.icon, keys: c.suggested ?? c.hotkey })), platforms: tool.platforms,
  };
}
const SYSTEM_NAMES: Record<string, string> = { macos: "macOS", windows: "Windows" };
/** 支持哪几个系统，写给人看。 */
export const systemsOf = (offer: Offer) =>
  (offer.platforms ?? []).map((one) => {
    const [system = "", chip] = one.split("-");
    const name = SYSTEM_NAMES[system] ?? system;
    return chip ? t(chip === "aarch64" ? "store.appleChip" : "store.intelChip", { name }) : name;
  }).join(t("install.and"));
/** 为什么装不了；能装的是空的。 */
export const whyNot = (offer: Offer) => (offer.installed || !offer.lacks ? "" : offer.lacks === "atlas" ? t("store.needsAtlas") : t("store.onlyOn", { systems: systemsOf(offer) }));
/** 总表里官方新挑的几组。 */
export const listedPicks = () => found().picks;
/** 今天推荐哪个：写了长介绍、还没装的官方工具，每天换一个。 */
export function featured(list: Offer[], now: number): Offer | undefined {
  const able = list.filter((offer) => offer.official && offer.about && !offer.installed).sort((a, b) => a.id.localeCompare(b.id));
  return able[Math.floor(now / DAY) % able.length];
}
/** 工具的图标。没装过的，市场的清单里没有图标。 */
export const offerIcon = (offer: Offer) => offer.icon ?? toolOf(offer.id)?.commands[0]?.icon ?? command.url;
/** 总表是什么时候的；从没拿到过是 0。 */
export const marketTime = () => found().time;
const failure = signal(false);
/** 刚才没连上，显示的是上次的。 */
export const offline = () => failure();
export const updates = computed(() => offers().filter((offer) => offer.update));

const auto = signal(true);
export const autoUpdate = () => auto();
export function setAutoUpdate(on: boolean): void {
  auto.set(on);
  void Storage.setItem(AUTO_KEY, on ? "yes" : "no");
  if (on) void updateQuietly();
}

/** 重新算哪些装了、哪些有新版。装、卸、换语言以后都要调。 */
export const refreshMarket = () => found.set(Tools.market(languages()) as unknown as Found);
let loading: { speaks: string; done: Promise<void> } | undefined;
/** 启动和打开主界面几乎同时要，合成一次。换了语言要重新读。 */
export function loadBundled(): Promise<void> {
  const speaks = languages().join();
  if (loading?.speaks === speaks) return loading.done;
  const mine: NonNullable<typeof loading> = { speaks, done: readBundled(() => loading === mine).finally(() => loading === mine && (loading = undefined)) };
  loading = mine;
  return mine.done;
}
/** 一个个读，不一起读：一起读会一下子多出近百个线程。 */
async function readBundled(wanted: () => boolean): Promise<void> {
  const speaks = languages();
  const read: Tool[] = [];
  for (const folder of (await Tools.official()) ?? []) read.push(fromNative(await Tools.inspect(folder, speaks)));
  if (wanted()) setBundled(read);
}

/** 市场怎么排：官方在前、新上架、最近更新、小的在前。 */
export type Order = "official" | "added" | "published" | "size";
export const sortOffers = (list: Offer[], order: Order): Offer[] =>
  [...list].sort((a, b) => (order === "official" ? Number(b.official) - Number(a.official) : order === "size" ? a.size - b.size : b[order] - a[order]) || a.name.localeCompare(b.name));

/** 名单换了就告诉搜索，好按拼音找。 */
effect(() => Search.setOffers(everyOffer().map((one) => ({ id: one.id, title: one.name, alias: "", names: one.names, keywords: [], tool: "" }))));
/** 名字对得上、还没装的。 */
export const missing = (text: string, most: number) =>
  Search.offers(text, 20).flatMap((id) => offers().filter((one) => one.id === id && !one.installed)).slice(0, most);

/** 市场里找。打了字的，装不了的也找得到，排在最后；只是翻翻的不列。 */
export function findOffers(text: string, category: CategoryId | "all", order: Order): Offer[] {
  const wanted = text.trim().toLowerCase();
  const alike = wanted ? Search.offers(text, 200) : [];
  const fits = (offer: Offer) =>
    (category === "all" || offer.category === category) &&
    (!wanted || alike.includes(offer.id) || [...offer.names, offer.summary, offer.repo].some((word) => word.toLowerCase().includes(wanted)));
  const all = sortOffers((wanted ? everyOffer() : offers()).filter(fits), order);
  return [...all.filter((offer) => !whyNot(offer)), ...all.filter(whyNot)];
}

/** 拿新的总表。拿不到就用上次的。 */
export async function checkMarket(): Promise<void> {
  try {
    const response = await fetch(INDEX, { signal: AbortSignal.timeout(20_000), cache: "no-cache" });
    if (!response.ok) throw new Error(String(response.status));
    const stopped = Tools.setIndex(await response.text());
    void Storage.setItem(SEEN_KEY, String(Date.now()));
    failure.set(false);
    for (const id of stopped) stopTool(id);
    if (stopped.length) refreshTools();
  } catch (error) {
    failure.set(true);
    console.warn(`市场：${String(error)}`);
  }
  refreshMarket();
}

async function download(url: string): Promise<Uint8Array> {
  if (!url.startsWith("https://")) throw new Error("https");
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(String(response.status));
  if (Number(response.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("package.broken: too big");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new Error("package.broken: too big");
  return bytes;
}

/** 下载并解开，返回放在哪个文件夹。指纹对不上会报错。 */
export const fetchOffer = async (offer: Offer) =>
  offer.folder ?? Tools.openPackage(await download(offer.url), offer.official ? "official" : "listed", offer.repo, offer.sha256);

const REPO = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i;
/** 从链接或者 `主人/仓库` 里认出仓库。 */
export function repoOf(text: string): string | null {
  const [, owner, name] = REPO.exec(text.trim()) ?? /^([\w.-]+)\/([\w.-]+)$/.exec(text.trim()) ?? [];
  return owner && name ? `${owner}/${name}` : null;
}

interface Asset {
  name: string;
  browser_download_url: string;
}
/** 几个包里挑这台电脑用的。 */
export function pickAsset(assets: Asset[], platform: string): Asset | undefined {
  const packages = assets.filter((asset) => asset.name.endsWith(".atlasplugin"));
  const other = /-(macos|windows|linux)(-(aarch64|x86_64))?\.atlasplugin$/;
  const named = (place: string) => packages.find((asset) => asset.name.endsWith(`-${place}.atlasplugin`));
  return named(platform) ?? named(platform.split("-")[0]!) ?? packages.find((asset) => !other.test(asset.name));
}

/** 从仓库最新的 Release 里下载。 */
export async function fetchFromGithub(repo: string): Promise<string> {
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) throw new Error(t("github.none"));
  if (response.status === 403 || response.status === 429) throw new Error(t("github.busy"));
  if (!response.ok) throw new Error(String(response.status));
  const asset = pickAsset(((await response.json()) as { assets?: Asset[] }).assets ?? [], Tools.platform());
  if (!asset) throw new Error(t("github.noPackage"));
  return Tools.openPackage(await download(asset.browser_download_url), "github", repo, null);
}

/** 把错误说成人话。 */
export function reasonOf(error: unknown): string {
  const text = String((error as Error)?.message ?? error).replace(/^Error: /, "");
  if (text.startsWith("package.changed")) return t("package.changed");
  if (text.startsWith("package.broken")) return t("package.broken", { detail: text.slice(16) });
  if (text.startsWith("Network request failed")) return t("market.offline");
  return text;
}

const busy = signal<string[]>([]);
/** 正在下载。 */
export const isBusy = (id: string) => busy().includes(id);
/** 做一件要等的事，期间标成正在下载。 */
export async function during<T>(id: string, work: () => Promise<T>): Promise<T> {
  busy.update((all) => [...all, id]);
  try {
    return await work();
  } finally {
    busy.update((all) => all.filter((one) => one !== id));
  }
}

/** 换上新版。只给没多要权限的用。 */
export async function update(offer: Offer): Promise<void> {
  await during(offer.id, async () => {
    const folder = await fetchOffer(offer);
    stopTool(offer.id);
    try {
      Tools.install(folder);
    } finally {
      // 没换上也要把原来的开回来
      refreshTools();
      refreshMarket();
      const tool = toolOf(offer.id);
      if (startsItself(tool) && tool.enabled) start(offer.id);
    }
  });
}

/** 换上全部不用再问的。一个没换上，不耽误别的。 */
export async function updateAll(): Promise<void> {
  const { lost } = await eachOf(updates().filter((offer) => !offer.extra.length && !isBusy(offer.id)), update);
  if (lost) throw new Error(lost);
}
/** 一个个做，做不成的记下来，最后一起说。 */
export async function eachOf<T>(list: Offer[], work: (offer: Offer) => Promise<T>): Promise<{ done: T[]; lost: string }> {
  const done: T[] = [];
  const lost: string[] = [];
  for (const offer of list) {
    try {
      done.push(await work(offer));
    } catch (error) {
      lost.push(list.length > 1 ? t("welcome.lost", { name: offer.name, reason: reasonOf(error) }) : reasonOf(error));
    }
  }
  return { done, lost: lost.join("\n") };
}

/** 正开着界面的不动，下次再说。 */
let inUse: (tool: string) => boolean = () => false;

async function updateQuietly(): Promise<void> {
  if (!auto()) return;
  for (const offer of updates()) {
    if (offer.extra.length || inUse(offer.id) || isBusy(offer.id)) continue;
    await update(offer).catch((error: unknown) => console.warn(`更新 ${offer.id}：${reasonOf(error)}`));
  }
}

/** 开始每天查一次。 */
export async function startMarket(using: (tool: string) => boolean): Promise<void> {
  inUse = using;
  auto.set((await Storage.getItem(AUTO_KEY)) !== "no");
  refreshMarket();
  let seen = Number((await Storage.getItem(SEEN_KEY)) ?? 0);
  const look = async () => {
    if (Date.now() - seen < DAY) return;
    await checkMarket();
    void lookForUpdate(); // Atlas 自己也一天查一次
    // 没连上的，过一小时再试
    if (!failure()) seen = Date.now();
    await updateQuietly();
  };
  setInterval(() => void look(), HOUR);
  setTimeout(() => void look(), 30_000); // 刚开机时让一让
}
