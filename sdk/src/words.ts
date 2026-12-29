// 文案都按 Mac 写。在 Windows 上，按键和系统里东西的名字换成那边的叫法。
import { platform } from "nsh";

const KEYS: Record<string, string> = { "⌃": "Ctrl", "⌥": "Alt", "⇧": "Shift", "⌘": "Ctrl", "↩": "Enter" };
const NAMES: [string, string][] = [
  ["访达", "文件资源管理器"], ["Finder", "File Explorer"],
  ["系统设置", "设置"], ["System Settings", "Settings"],
  ["旁白", "讲述人"], ["VoiceOver", "Narrator"],
  ["废纸篓", "回收站"], ["the Trash", "the Recycle Bin"],
  ["这台 Mac", "这台电脑"], ["this Mac", "this PC"], ["your Mac", "your PC"],
  ["文本编辑", "记事本"], ["TextEdit", "Notepad"],
  ["macOS", "Windows"],
];

export function forWindows(text: string): string {
  const keys = text.replace(/([⌃⌥⇧⌘↩]+)(?=([\p{L}\p{N}])?)/gu, (_, run: string, next?: string) => [...run].map((key) => KEYS[key]).join("+") + (next && !run.endsWith("↩") ? "+" : ""));
  return NAMES.reduce((all, [mac, windows]) => all.replaceAll(mac, windows), keys);
}

export const words = (text: string): string => (platform.os === "windows" ? forWindows(text) : text);
