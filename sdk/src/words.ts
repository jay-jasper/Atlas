// 文案都按 Mac 写。在 Windows 上，按键和系统里东西的名字换成那边的叫法。
import { platform } from "nsh";

const KEYS: Record<string, string> = { "⌃": "Ctrl", "⌥": "Alt", "⇧": "Shift", "⌘": "Ctrl", "↩": "Enter", "⎋": "Esc" };
/** Atlas 读清单时也这样换，那一份在 `manifest.rs` 的 `NAMES`，要一样，那边有测试。 */
const NAMES: [string, string][] = [
  ["访达", "文件资源管理器"], ["Finder", "File Explorer"],
  ["系统设置", "设置"], ["System Settings", "Settings"],
  ["旁白", "讲述人"], ["VoiceOver", "Narrator"],
  ["废纸篓", "回收站"], ["the Trash", "the Recycle Bin"],
  ["The Trash", "The Recycle Bin"], ["Empty Trash", "Empty Recycle Bin"],
  ["这台 Mac", "这台电脑"], ["this Mac", "this PC"],
  ["your Mac", "your PC"], ["Your Mac", "Your PC"],
  ["登录项", "启动应用"], ["login items", "startup apps"], ["Login Items", "Startup Apps"],
  ["文本编辑", "记事本"], ["TextEdit", "Notepad"],
  ["菜单栏图标", "托盘图标"], ["从菜单栏", "从托盘"], ["在菜单栏", "在托盘"], ["menu bar icon", "tray icon"], ["Menu bar icon", "Tray icon"], ["from menu bar", "from the tray"], ["in the menu bar", "in the tray"],
  ["macOS", "Windows"],
];

export function forWindows(text: string): string {
  // `⌃` 和 `⌘` 都是 Ctrl，一起出现时只写一次
  const keys = text.replace(/([⌃⌥⇧⌘↩⎋]+)(?=([\p{L}\p{N}⌫⌦⇥␣←→↑↓[\]])?)/gu, (_, run: string, next?: string) => [...new Set([...run].map((key) => KEYS[key]))].join("+") + (next && !/[↩⎋]$/.test(run) ? "+" : ""));
  return NAMES.reduce((all, [mac, windows]) => all.replaceAll(mac, windows), keys);
}

export const words = (text: string): string => (platform.os === "windows" ? forWindows(text) : text);
