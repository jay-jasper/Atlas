// MD5。系统的加密接口不给算，这里自己算。只用来核对文件，不能用来保护密码。
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0);
const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];

export function md5(input: Uint8Array): Uint8Array {
  const length = ((input.length + 8) >> 6) * 64 + 64;
  const data = new Uint8Array(length);
  data.set(input);
  data[input.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(length - 8, (input.length * 8) >>> 0, true);
  view.setUint32(length - 4, Math.floor(input.length / 2 ** 29), true);
  let [a0, b0, c0, d0] = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
  const m = new Int32Array(16);
  for (let at = 0; at < length; at += 64) {
    for (let i = 0; i < 16; i++) m[i] = view.getInt32(at + i * 4, true);
    let [a, b, c, d] = [a0, b0, c0, d0];
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      const f = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
      const g = round === 0 ? i : round === 1 ? (5 * i + 1) % 16 : round === 2 ? (3 * i + 5) % 16 : (7 * i) % 16;
      const sum = (a + f + K[i]! + m[g]!) | 0;
      const s = S[round * 4 + (i % 4)]!;
      [a, d, c, b] = [d, c, b, (b + ((sum << s) | (sum >>> (32 - s)))) | 0];
    }
    [a0, b0, c0, d0] = [(a0 + a) | 0, (b0 + b) | 0, (c0 + c) | 0, (d0 + d) | 0];
  }
  const out = new DataView(new ArrayBuffer(16));
  [a0, b0, c0, d0].forEach((word, i) => out.setInt32(i * 4, word, true));
  return new Uint8Array(out.buffer);
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
export const NAMES = ["MD5", "SHA-1", "SHA-256", "SHA-384", "SHA-512"] as const;
export async function hashes(bytes: Uint8Array): Promise<{ name: string; value: string }[]> {
  return Promise.all(NAMES.map(async (name) => ({ name, value: hex(name === "MD5" ? md5(bytes) : new Uint8Array(await crypto.subtle.digest(name, bytes as never))) })));
}
/** 从"期望值"里拿出哈希：可能带文件名、前缀、空格或大写。 */
export const expected = (text: string) => /(?:^|[^0-9a-f])((?:[0-9a-f]{2}){16,64})(?![0-9a-f])/i.exec(` ${text.trim()}`)?.[1]?.toLowerCase() ?? "";
