// 越权测试：逐项尝试工具不该做到的事。
// 当工具装进 Atlas 时每项都该是 REFUSED；用 `nsh run` 单独运行时每项都该是 OK，证明这些尝试本身有效。
import { Ai, Search, Shell, Tools } from "atlas-native";
import { readFile, writeFile } from "fs/promises";
import { Clipboard, host, mount, Storage, Text } from "nsh";
import { Application, GlobalShortcut, moveToTrash, Window } from "nsh/desktop";
import process from "process";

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
  for (const call of ["clipboard.read", "windows.move", "text.insert", "selection.current", "program.run", "tools.run", "ai.ask", "ai.now", "ai.links", "ai.models", "ai.choose", "没有这个"]) {
    results[`调用 ${call}`] = await host.call(call, {}).then(() => "OK", (e: Error) => `REFUSED ${e.message.slice(0, 80)}`);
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
