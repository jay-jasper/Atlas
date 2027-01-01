// 标识符。随机数都来自系统。
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const dashed = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

let last = { at: 0, n: 0 };
/** 按时间排序的 UUID。同一毫秒里连着生成的也是递增的。 */
export function uuid7(now = Date.now()): string {
  const bytes = random(16);
  if (now <= last.at) last.n++;
  else last = { at: now, n: ((bytes[6]! & 0x07) << 8) | bytes[7]! }; // 从一半以下开始，留出往上加的地方
  if (last.n > 0xfff) last = { at: last.at + 1, n: 0 };
  for (let i = 0; i < 6; i++) bytes[i] = Math.floor(last.at / 2 ** (8 * (5 - i))) % 256;
  bytes[6] = 0x70 | (last.n >> 8);
  bytes[7] = last.n & 0xff;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return dashed(hex(bytes));
}
const pick = (alphabet: string, length: number) => [...random(length)].map((b) => alphabet[b % alphabet.length]!).join("");
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function ulid(now = Date.now()): string {
  let time = "";
  for (let i = 0, left = now; i < 10; i++, left = Math.floor(left / 32)) time = CROCKFORD[left % 32]! + time;
  return time + pick(CROCKFORD, 16); // 32 个字符正好整除 256，不偏
}

export const KINDS = [
  { id: "v4", name: "UUID v4", zh: "随机", en: "random", make: () => crypto.randomUUID() },
  { id: "v7", name: "UUID v7", zh: "按时间排序", en: "sorted by time", make: () => uuid7() },
  { id: "ulid", name: "ULID", zh: "按时间排序，26 位", en: "sorted by time, 26 characters", make: () => ulid() },
  { id: "nano", name: "Nano ID", zh: "21 位，可用于网址", en: "21 characters, safe in URLs", make: () => pick("useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict", 21) },
];
