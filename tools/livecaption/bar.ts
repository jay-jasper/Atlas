// 菜单栏图标：点一下开关字幕，开着时换成实心的；右键换听哪里、语言、译文和字号。
import { audio, type BarContent, type BarItem, menuBar, say, speech, toast } from "atlas-sdk";
import { effect, signal } from "nsh";
import { OFFLINE } from "../shared/languages";
import { WINDOWS } from "../shared/models";
import { change, live, now, options, through } from "./live";

interface One { id: string; name: string }
export const barNow = (on: boolean): BarContent => (on ? { parts: [{ icon: "assets/bar-on.svg" }], tip: say("实时字幕已打开。点击关闭", "Live captions are on. Click to turn them off") } : { tip: say("点击打开实时字幕", "Click to turn on live captions") });

const FIRST = ["zh-CN", "en-US", "yue-CN", "zh-TW", "ja-JP", "ko-KR"];
/** 常用的语言排前面。 */
export const inOrder = (all: One[]) => { const rank = (id: string) => (FIRST.indexOf(id) + FIRST.length + 1) % (FIRST.length + 1); return [...all].sort((a, b) => rank(a.id) - rank(b.id)); };
export const sizes = () => [{ value: "17", title: say("小", "Small") }, { value: "22", title: say("中", "Medium") }, { value: "30", title: say("大", "Large") }];
/** 选什么都走隐藏的 `pick` 命令：工具没运行时，清单里那份菜单也能用。 */
export function menuOf(o: ReturnType<typeof now>, on: boolean, passing: boolean, languages: One[], apps: One[]): BarItem[] {
  const group = (what: string, title: string, symbol: string, value: string, all: { value: string; title: string }[]): BarItem => ({
    title, symbol, items: all.map((one) => ({ command: "pick", text: `${what} ${one.value}`, title: one.title, symbol: one.value === value ? "checkmark.circle.fill" : "circle", on: one.value === value })),
  });
  const sources = [{ value: "system", title: say("电脑的所有声音", "All computer audio") }, { value: "mic", title: say("麦克风", "Microphone") }, ...apps.map((app) => ({ value: app.id, title: app.name }))];
  return [
    { command: "toggle", title: on ? say("关闭实时字幕", "Turn off live captions") : say("打开实时字幕", "Turn on live captions"), symbol: "text.quote" },
    { command: "through", on: passing, off: !on }, "-",
    group("source", say("声音来源", "Audio source"), "speaker.wave.2", o.source, sources.some((one) => one.value === o.source) ? sources : [...sources, { value: o.source, title: o.source }]),
    ...(languages.length ? [group("language", say("语音语言", "Spoken language"), "mic", o.language, inOrder(languages).map((one) => ({ value: one.id, title: one.name })))] : []),
    group("to", say("译文语言", "Translate to"), "character.bubble", o.to, [{ value: "", title: say("不翻译", "Don’t translate") }, ...OFFLINE]),
    group("size", say("文字大小", "Text size"), "textformat.123", String(o.size), sizes()), "-",
    { command: "setup", symbol: "gearshape" },
  ];
}
export function pick(text: string): Promise<void> | undefined {
  const [what = "", value = ""] = text.split(" ");
  if (what === "size") return change({ size: Number(value) || 22 });
  // 清单里那份菜单两边共用，列着 Windows 上还不会的语言
  const known = what === "language" ? ["zh-CN", "en-US"].includes(value) : what !== "to" || !value || OFFLINE.some((one) => one.value === value);
  if (WINDOWS && !known) return void toast(say("目前只支持中文和英文", "Only Chinese and English are supported for now"), true);
  return what === "source" || what === "language" || what === "to" ? change({ [what]: value }) : undefined;
}
export function keepBar(): void {
  const [languages, apps] = [signal<One[]>([]), signal<One[]>([])];
  effect(() => {
    if (!menuBar.on()) return;
    live(); // 开关一次再找一次，正在出声的应用会变
    void audio.apps().then((all) => apps.set(all.filter((one) => one.playing)), () => apps.set([]));
  });
  effect(() => { if (menuBar.on()) void speech.languages().then(languages.set, () => languages.set([])); });
  effect(() => { if (menuBar.on()) menuBar.set(barNow(live())); });
  effect(() => { options(); if (menuBar.on()) menuBar.menu(menuOf(now(), live(), through(), languages(), apps())); });
}
