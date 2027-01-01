// 菜单栏图标：点一下开始或结束说话，正在听时变红，AI 整理时转圈；右键换语言、麦克风，也能复制最近说过的。
import { audio, type BarContent, type BarItem, copyText, menuBar, say, speech } from "atlas-sdk";
import { effect, signal } from "nsh";
import { blocked, change, changed, listening, now, type Said, saidWith, spoken, tidying } from "./voice";

interface One { id: string; name: string }
export function barNow(hearing: boolean, busy: boolean, stuck: boolean): BarContent {
  if (hearing) return { parts: [{ symbol: "mic.fill", color: "red" }], tip: say("正在聆听，点击结束", "Listening. Click to finish") };
  if (busy) return { busy: true, tip: say("正在用 AI 整理", "Tidying up with AI") };
  if (stuck) return { parts: [{ icon: "assets/bar.svg" }, { symbol: "exclamationmark.triangle" }], tip: say("无法监听按键，按住说话不可用。请在“系统设置 › 隐私与安全性 › 辅助功能”中允许 Atlas。点击图标仍可说话", "Can’t detect the key, so hold-to-talk is off. Allow Atlas in System Settings › Privacy & Security › Accessibility. You can still click to speak") };
  return { tip: say("点击开始说话，再次点击结束", "Click to start speaking, and click again to finish") };
}

const FIRST = ["zh-CN", "en-US", "yue-CN", "zh-TW", "ja-JP", "ko-KR"];
/** 常用的语言排前面。 */
export const inOrder = (all: One[]) => { const rank = (id: string) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length); return [...all].sort((a, b) => rank(a.id) - rank(b.id)); };
/** 菜单里一句最多写几个字。 */
const LONG = 24;
const short = (text: string) => { const all = [...text.replace(/\s+/g, " ").trim()]; return all.length > LONG ? `${all.slice(0, LONG).join("")}…` : all.join(""); };
export function menuOf(o: ReturnType<typeof now>, language: string, languages: One[], mics: One[], recent: Said[]): BarItem[] {
  const group = (what: string, title: string, symbol: string, value: string, all: One[]): BarItem => ({
    title, symbol, items: all.map((one) => ({ id: `${what} ${one.id}`, title: one.name, symbol: one.id === value ? "checkmark.circle.fill" : "circle", on: one.id === value })),
  });
  return [
    { command: "talk", symbol: "mic" }, "-",
    ...(languages.length ? [group("language", say("语音语言", "Spoken language"), "globe", language, inOrder(languages))] : []),
    group("mic", say("麦克风", "Microphone"), "mic", o.mic, [{ id: "", name: say("自动", "Automatic") }, ...mics]),
    { id: "tidy", title: say("说完用 AI 整理", "Tidy up with AI"), symbol: "pencil", on: o.tidy },
    { id: "pill", title: say("说话时显示悬浮条", "Show the floating bar while listening"), symbol: "eye", on: o.pill }, "-",
    ...(recent.length ? [{ title: say("复制最近的听写", "Copy recent dictation"), symbol: "doc.on.doc", items: recent.map((one) => ({ id: `copy ${one.id}`, title: short(one.text), symbol: "text.quote" })) }] : []),
    { command: "history", symbol: "clock.arrow.circlepath" }, { command: "desk", symbol: "macwindow" },
  ];
}

/** 右键菜单里列最近几句。 */
const RECENT = 5;
export function keepBar(): void {
  const [languages, mics, recent] = [signal<One[]>([]), signal<One[]>([]), signal<Said[]>([])];
  menuBar.onItem((id) => {
    const [what = "", ...rest] = id.split(" ");
    const value = rest.join(" ");
    if (what === "language" || what === "mic") return change({ [what]: value });
    if (what === "tidy") return change({ tidy: !now().tidy });
    if (what === "pill") return change({ pill: !now().pill });
    const one = what === "copy" && recent().find((said) => String(said.id) === value);
    if (one) return copyText(one.text);
  });
  effect(() => {
    if (!menuBar.on()) return;
    void speech.languages().then(languages.set, () => languages.set([]));
    void audio.mics().then(mics.set, () => mics.set([]));
  });
  effect(() => {
    changed();
    if (menuBar.on()) void saidWith("").then((all) => recent.set(all.slice(0, RECENT)), () => recent.set([]));
  });
  effect(() => { if (menuBar.on()) menuBar.set(barNow(listening(), tidying(), blocked())); });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(now(), spoken(), languages(), mics(), recent())); });
}
