// 一小块圆角的颜色，画成 PNG 给菜单栏图标和菜单用：那里的彩色图只收图片。
const SIDE = 32;
const ROUND = 9;
/** 边上空几点，和旁边的线条图标一样大。 */
const SPACE = 3;

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (bytes: number[]) => (bytes.reduce((c, byte) => CRC[(c ^ byte) & 255]! ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
const four = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
function chunk(name: string, body: number[]): number[] {
  const inside = [...Array.from(name, (c) => c.charCodeAt(0)), ...body];
  return [...four(body.length), ...inside, ...four(crc(inside))];
}
/** 离圆角方块的边多远，里面是负的。 */
function away(x: number, y: number): number {
  const [half, middle] = [(SIDE - SPACE * 2) / 2, SIDE / 2];
  const [dx, dy] = [Math.abs(x + 0.5 - middle) - half + ROUND, Math.abs(y + 0.5 - middle) - half + ROUND];
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - ROUND;
}
/** `#rrggbb` 或 `#rrggbbaa`。描一圈灰边，黑白两种菜单栏上都看得出形状。 */
export function swatch(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
  const rows: number[] = [];
  for (let y = 0; y < SIDE; y++) {
    rows.push(0);
    for (let x = 0; x < SIDE; x++) {
      const far = away(x, y);
      const alpha = Math.round(Math.min(1, Math.max(0, 0.5 - far)) * 255);
      const line = Math.min(1, Math.max(0, far + 2.5)) * 0.55;
      rows.push(...[r, g, b].map((v) => Math.round(v * (1 - line) + 128 * line)), alpha);
    }
  }
  let [low, high] = [1, 0];
  for (const byte of rows) { low = (low + byte) % 65521; high = (high + low) % 65521; }
  // 不压缩，直接放：一共 4 KB
  const data = [0x78, 1, 1, rows.length & 255, rows.length >> 8, ~rows.length & 255, (~rows.length >> 8) & 255, ...rows, ...four(((high << 16) | low) >>> 0)];
  const png = [137, 80, 78, 71, 13, 10, 26, 10, ...chunk("IHDR", [...four(SIDE), ...four(SIDE), 8, 6, 0, 0, 0]), ...chunk("IDAT", data), ...chunk("IEND", [])];
  return `data:image/png;base64,${btoa(Array.from(png, (byte) => String.fromCharCode(byte)).join(""))}`;
}
