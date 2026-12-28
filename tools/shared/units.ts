// 大小和速度写成人看的。存储按 1000 进，和访达一致；内存按 1024 进。
const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];
export function sizeText(bytes: number, base: 1000 | 1024 = 1000): string {
  let n = Math.max(0, bytes);
  let unit = 0;
  while (n >= base - 0.5 && unit < UNITS.length - 1) {
    n /= base;
    unit++;
  }
  return `${unit === 0 || n >= 99.95 ? Math.round(n) : n.toFixed(n >= 9.995 || unit < 3 ? 1 : 2).replace(/\.0+$/, "")} ${UNITS[unit]}`;
}
export const speedText = (bytes: number) => `${sizeText(bytes)}/s`;
/** 过了多久，写成 `3:05` 或 `1:02:05`。 */
export function clock(seconds: number): string {
  const all = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  const [h, m, s] = [Math.floor(all / 3600), Math.floor(all / 60) % 60, all % 60];
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
