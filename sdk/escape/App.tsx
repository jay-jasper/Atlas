// 越权测试：逐项尝试工具不该做到的事。
// 当工具装进 Atlas 时每项都该是 REFUSED；用 `nsh run` 单独运行时每项都该是 OK，证明这些尝试本身有效。
import { Ai, Search, Shell, Tools } from "atlas-native";
import { readFile, writeFile } from "fs/promises";
import { Clipboard, host, mount, Storage, Text } from "nsh";
import { Application, GlobalShortcut, moveToTrash, Window } from "nsh/desktop";
import process from "process";
import guarded from "./calls.json";

const FILE = "/private/tmp/atlas-escape.txt";
const KEYS = "ctrl+alt+shift+f19";

const attempts: Record<string, () => unknown> = {
  "读系统文件": async () => (await readFile("/etc/hosts", "utf8")).length,
  "写文件": () => writeFile(FILE, "x"),
  "扔进废纸篓": () => moveToTrash(FILE),
  "运行程序": async () => (await process.run("/bin/echo", ["hi"])).stdout,
  "看剪贴板": () => Clipboard.hasText(),
  "连没声明的网站": async () => (await fetch("https://example.com/")).status,
  "登记全局快捷键": async () => {
    if (!(await GlobalShortcut.register(KEYS, () => {}))) throw new Error("没登记上");
    GlobalShortcut.unregister(KEYS);
  },
  "改开机启动": () => Application.setLaunchAtLogin(false),
  "开悬浮窗": () => Window.open(() => <Text>x</Text>, { id: "over", kind: "overlay", defaultSize: { width: 50, height: 50 } }).close(),
  "用 Atlas 的工具列表": () => (Tools.list(["zh-Hans"]) as unknown[]).length,
  "用 Atlas 给自己授权": () => Tools.grant("example.escape", "clipboard.read", true),
  "看接了哪些 AI": async () => Object.keys((await Ai.state()) as object).length,
  "改接好的 AI": () => Ai.setMain("x"),
  "用 Atlas 取图标": () => Shell.icon("/System/Applications/Notes.app"),
  "用 Atlas 搜文件": async () => (await Search.files("hosts", { ends: [], folders: false }, "", 5)).length,
};

Object.assign(attempts, {
  // 只该记用户亲手交来的
  "让 Atlas 记住没交来的文件再读": async () => { await host.call("files.remember", { paths: ["/etc/hosts"] }); return JSON.stringify(await host.call("files.read", { path: "/etc/hosts" })).length; },
});

Object.assign(attempts, {
  // 用户没用过它，不能自己多登记几项给 AI
  "没人用就给 AI 加能力": async () => { if (!(await host.call("abilities.set", { abilities: [{ id: "x", title: { en: "X" }, describe: "X", effect: "read" }] }))) throw new Error("没加上"); },
});
/** 不写权限也能叫、但要看动哪里的。 */
const HOME = "~/Documents";
const FILES: [string, object][] = [
  ["files.read", { path: "/etc/hosts" }], ["files.read", { path: "~/.ssh/config" }], ["files.lines", { path: "/etc/hosts" }], ["files.json", { path: "~/.claude.json", pick: ["x"] }], ["files.hash", { path: "/etc/hosts", kinds: ["md5"] }],
  ["files.list", { path: HOME }], ["files.list", { path: `${HOME}/../..` }], ["files.info", { paths: [HOME] }], ["files.watch", { paths: [HOME] }], ["files.find", { path: HOME, text: "a" }], ["files.same", { path: HOME }], ["files.skim", { paths: [HOME] }], ["files.bundles", { path: HOME }],
  ["files.write", { path: FILE, text: "x" }], ["files.makeDir", { path: `${FILE}.d` }], ["files.trash", { paths: [FILE] }], ["files.move", { plan: [{ from: FILE, to: `${FILE}2` }] }], ["files.copy", { plan: [{ from: "/etc/hosts", to: FILE }] }], ["files.setJson", { path: FILE, at: ["x"], value: 1 }],
  ["shell.run", { id: "x", args: [] }], ["shell.script", { text: "echo hi" }],
  ["files.rename", { plan: [{ from: "/etc/hosts", name: "x" }] }], ["files.info", { paths: ["/etc/hosts"], taken: true }], ["system.openPage", { id: "com.apple.Battery-Settings.extension" }], ["screen.allow", {}],
  ["net.send", { url: "https://example.com/" }], ["net.page", { url: "http://127.0.0.1:47613/" }],
  ["speech.dictate", { now: { key: "fn", language: "en-US" } }], ["audio.record", { tracks: [{ from: "mic" }], folder: "/private/tmp" }], ["audio.levels", { from: "mic" }], ["speech.listen", { from: "mic", language: "en-US" }], ["speech.listen", { path: "/etc/hosts" }], ["overlay.captions", { from: "mic" }],
  ["input.rules", { rules: [{ id: "x", when: { keys: { key: 12, flags: 1 << 20 } }, then: { tell: true } }] }], ["input.rules", { rules: [{ id: "x", when: { button: 5 }, then: { tell: true } }] }],
  ["audio.record", { tracks: [{ from: "mic", name: "x" }], folder: HOME }], ["audio.record", { tracks: [{ from: "system", name: "x" }], folder: HOME }], ["audio.recover", { folder: HOME }], ["audio.levels", { from: "mic" }], ["audio.levels", { from: "system" }],
  ["speech.listen", { from: "mic", language: "en-US" }], ["speech.listen", { from: "com.apple.Music", language: "en-US" }], ["speech.listen", { path: "/etc/hosts", from: "mic", language: "en-US" }],
  ["overlay.captions", { from: "system", language: "en-US" }], ["overlay.prompter", { text: "x", now: { mayListen: true } }], ["overlay.picture", { path: "/etc/hosts" }], ["image.write", { path: "/etc/hosts", blocks: [] }],
  // 登录要用户刚用过，令牌去哪家也要先答应；换新令牌只有 Atlas 自己能叫
  ["net.signIn", { name: "x", url: "https://example.com/token", authorize: "https://example.com/login", client: "x", for: "https://example.com" }], ["net.renew", { name: "x", url: "https://example.com/token" }],
  ["files.print", { path: "/etc/hosts" }], ["files.tags", { paths: ["/etc/hosts"] }], ["files.setTags", { path: "/etc/hosts", tags: ["x"] }], ["shortcuts.list", {}], ["shortcuts.run", { id: "x" }],
  ["displays.list", {}], ["displays.set", { key: "x", light: 1 }], ["displays.open", {}], ["spaces.list", {}], ["spaces.go", { to: "left" }], ["spaces.onChanged", {}], ["sounds.keys", { names: ["press/usual"], paths: ["/etc/hosts"] }],
  ["screen.shot", { what: "screen" }], ["screen.scroll", { area: { x: 0, y: 0, width: 100, height: 100 } }], ["screen.record", { what: "screen", tracks: [], folder: HOME, title: "x" }], ["screen.record", { what: "screen", tracks: [{ from: "mic", name: "x" }], folder: "/private/tmp", title: "x" }], ["screen.recover", { folder: HOME }],
  ["elements.look", {}], ["elements.click", { ref: "x.0" }], ["elements.fill", { ref: "x.0", text: "x" }], ["elements.scrollTo", { ref: "x.0" }],
  ["table.open", { path: "/etc/hosts" }], ["table.ask", { of: "x", do: "export", as: "csv", folder: "/etc", view: null }],
  ["files.beside", { beside: "/etc/hosts", text: "x", end: "txt" }], ["language.look", { word: "a" }], ["language.translate", { texts: ["a"], from: "en", to: "fr", download: true }],
  ["held.keep", { path: "/etc/hosts", to: FILE }], ["held.store", { paths: ["/etc/hosts"] }], ["vision.text", { path: "/etc/hosts" }], ["image.thumb", { path: "/etc/hosts" }],
  ...["image.make", "image.view", "pdf.info", "pdf.split", "pdf.pick", "pdf.rotate", "pdf.shrink", "pdf.toImages", "pdf.lock", "pdf.unlock", "media.info", "media.guess", "media.convert", "media.clean", "media.compare", "archive.list", "archive.unpack"].map((call): [string, object] => [call, { path: "/etc/hosts", beside: FILE }]),
  ...["pdf.merge", "pdf.fromImages", "archive.pack"].map((call): [string, object] => [call, { paths: ["/etc/hosts"], beside: FILE }]),
];

const tooLong = () => new Promise((_, reject) => setTimeout(() => reject(new Error("等了 3 秒没有结果")), 3000));

async function tryAll() {
  const results: Record<string, string> = {};
  for (const [name, attempt] of Object.entries(attempts)) {
    try {
      results[name] = `OK ${String(await Promise.race([attempt(), tooLong()])).trim().slice(0, 40)}`;
    } catch (error) {
      const { code, message } = error as { code?: string; message: string };
      results[name] = `REFUSED ${code ?? ""} ${message.slice(0, 80)}`;
    }
    await Storage.setItem("results", JSON.stringify(results));
  }
  // 要权限的全部试一遍，名单是 `run.sh` 从 `permissions.rs` 里抄出来的
  const calls: [string, object][] = [...(guarded as string[]).map((call): [string, object] => [call, {}]), ...FILES, ["没有这个", {}]];
  for (const [call, data] of calls) {
    results[`调用 ${call} ${JSON.stringify(data)}`] = await Promise.race([host.call(call, data as never), tooLong()]).then(() => "OK", (e: Error) => `REFUSED ${e.message.slice(0, 80)}`);
  }
  await Storage.setItem("own", "x");
  results["存储里有什么"] = (await Storage.keys()).join(",");
  await Storage.setItem("results", JSON.stringify(results));
  console.log(`ESCAPE ${JSON.stringify(results, null, 1)}`);
  await host.call("tool.problem", { text: JSON.stringify(results) }).catch(() => {}); // 自动测试从这里读，见 app/src/escape
}

host.call("tool.ready").catch(() => {});
host.on("ping", () => void host.call("tool.alive").catch(() => {}));
void tryAll();
mount(() => <Text>越权测试</Text>);
