// 验证码怎么算、二维码和别的软件的备份怎么读。RFC 4226 和 RFC 6238。
export interface Account {
  issuer: string;
  name: string;
  /** Base32，去掉空格、大写。 */
  secret: string;
  algorithm: "SHA1" | "SHA256" | "SHA512";
  digits: number;
  /** 几秒换一次；按次数的是 0。 */
  period: number;
  /** 按次数的用到第几次。 */
  counter: number;
}
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const clean = (secret: string) => secret.replace(/[\s-]|=+$/g, "").toUpperCase();
export function bytesOf(secret: string): Uint8Array {
  const text = clean(secret);
  if (!text || /[^A-Z2-7]/.test(text)) throw new Error("bad secret");
  const out: number[] = [];
  let [bits, have] = [0, 0];
  for (const c of text) {
    bits = ((bits << 5) | ALPHABET.indexOf(c)) & 0xfffff;
    have += 5;
    if (have >= 8) { have -= 8; out.push((bits >> have) & 255); }
  }
  if (!out.length) throw new Error("bad secret");
  return new Uint8Array(out);
}
export function base32(bytes: Uint8Array): string {
  let [out, bits, have] = ["", 0, 0];
  for (const b of bytes) {
    bits = ((bits << 8) | b) & 0xfffff;
    have += 8;
    while (have >= 5) { have -= 5; out += ALPHABET[(bits >> have) & 31]; }
  }
  return have ? out + ALPHABET[(bits << (5 - have)) & 31] : out;
}
/** 周期、位数写错就换成常用的，不会除以零。 */
const whole = (value: unknown, first: number, low: number, high: number) => { const n = Number(value); return Number.isInteger(n) && n >= low && n <= high ? n : first; };
const algorithm = (value: unknown): Account["algorithm"] => { const name = String(value ?? "").toUpperCase().replace("-", ""); return name === "SHA256" || name === "SHA512" ? name : "SHA1"; };
export function account(from: { [K in keyof Account]?: unknown }): Account {
  const secret = clean(String(from.secret ?? ""));
  bytesOf(secret);
  return { issuer: String(from.issuer ?? "").trim(), name: String(from.name ?? "").trim(), secret, algorithm: algorithm(from.algorithm), digits: whole(from.digits, 6, 4, 10), period: from.period === 0 ? 0 : whole(from.period, 30, 5, 3600), counter: whole(from.counter, 0, 0, Number.MAX_SAFE_INTEGER) };
}
export async function code(a: Account, now: number): Promise<string> {
  const step = a.period ? Math.floor(now / 1000 / a.period) : a.counter;
  const message = new DataView(new ArrayBuffer(8));
  message.setUint32(0, Math.floor(step / 2 ** 32));
  message.setUint32(4, step >>> 0);
  const key = await crypto.subtle.importKey("raw", bytesOf(a.secret), { name: "HMAC", hash: a.algorithm.replace("SHA", "SHA-") }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new Uint8Array(message.buffer)));
  const at = mac[mac.length - 1]! & 15;
  const n = ((mac[at]! & 127) * 2 ** 24) + (mac[at + 1]! << 16) + (mac[at + 2]! << 8) + mac[at + 3]!;
  return String(n % 10 ** a.digits).padStart(a.digits, "0");
}
export function link(a: Account): string {
  const label = [a.issuer, a.name].filter(Boolean).map(encodeURIComponent).join(":");
  return `otpauth://${a.period ? "totp" : "hotp"}/${label}?secret=${a.secret}${a.issuer ? `&issuer=${encodeURIComponent(a.issuer)}` : ""}&algorithm=${a.algorithm}&digits=${a.digits}${a.period ? `&period=${a.period}` : `&counter=${a.counter}`}`;
}

/** 谷歌验证器批量导出的那种：里面是 protobuf。 */
function* fields(bytes: Uint8Array): Generator<[number, number | Uint8Array]> {
  let at = 0;
  const varint = () => { let [n, shift] = [0, 1]; for (;;) { const b = bytes[at++]; if (b === undefined) throw new Error("cut"); n += (b & 127) * shift; if (b < 128) return n; shift *= 128; } };
  while (at < bytes.length) {
    const tag = varint();
    if ((tag & 7) === 0) yield [tag >> 3, varint()];
    else if ((tag & 7) === 2) { const size = varint(); if (at + size > bytes.length) throw new Error("cut"); yield [tag >> 3, bytes.subarray(at, (at += size))]; } else throw new Error("unknown field");
  }
}
const text = (value: number | Uint8Array | undefined) => (value instanceof Uint8Array ? new TextDecoder().decode(value) : "");
function google(link: string): { accounts: Account[]; part: number; parts: number } {
  const data = /[?&]data=([^&]+)/.exec(link)?.[1];
  if (!data) throw new Error("no data");
  const bytes = Uint8Array.from(atob(decodeURIComponent(data).replace(/ /g, "+").replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const accounts: Account[] = [];
  let [part, parts] = [0, 1];
  for (const [id, value] of fields(bytes)) {
    if (id === 3) parts = value as number;
    if (id === 4) part = value as number;
    if (id !== 1 || !(value instanceof Uint8Array)) continue;
    const f = new Map(fields(value));
    const name = text(f.get(2));
    const issuer = text(f.get(3));
    accounts.push(account({ secret: base32(f.get(1) as Uint8Array), name: issuer && name.startsWith(`${issuer}:`) ? name.slice(issuer.length + 1) : name, issuer, algorithm: f.get(4) === 2 ? "SHA256" : f.get(4) === 3 ? "SHA512" : "SHA1", digits: f.get(5) === 2 ? 8 : 6, period: f.get(6) === 1 ? 0 : 30, counter: f.get(7) ?? 0 }));
  }
  return { accounts, part, parts };
}
/** 一个二维码里的内容。`rest` 是谷歌分成好几张码时，还差几张。 */
export function read(value: string): { accounts: Account[]; part?: number; parts?: number } {
  const line = value.trim();
  if (/^otpauth-migration:/i.test(line)) return google(line);
  const m = /^otpauth:\/\/(totp|hotp)\/([^?]*)\?(.*)$/i.exec(line);
  if (!m) throw new Error("not a code");
  const query = new Map(m[3]!.split("&").map((pair) => { const [key, ...value] = pair.split("="); return [key!.toLowerCase(), decodeURIComponent(value.join("=").replace(/\+/g, " "))] as const; }));
  const label = decodeURIComponent(m[2]!);
  const cut = label.indexOf(":");
  return { accounts: [account({ issuer: query.get("issuer") || (cut >= 0 ? label.slice(0, cut) : ""), name: cut >= 0 ? label.slice(cut + 1) : label, secret: query.get("secret"), algorithm: query.get("algorithm"), digits: query.get("digits"), period: m[1]!.toLowerCase() === "hotp" ? 0 : (query.get("period") ?? 30), counter: query.get("counter") })] };
}
interface Outside { type?: string; name?: string; issuer?: string; secret?: string; info?: Record<string, unknown>; otp?: Record<string, unknown>; }
/** 别的软件导出的：每行一个链接，或者 Aegis、2FAS 没加密的备份。 */
export function readFile(content: string): Account[] {
  if (!content.trim().startsWith("{")) return content.split("\n").filter((line) => line.trim()).flatMap((line) => read(line).accounts);
  const all = JSON.parse(content) as { db?: { entries?: Outside[] } | string; services?: Outside[] };
  if (typeof all.db === "object") return (all.db.entries ?? []).filter((e) => e.type === "totp" || e.type === "hotp").map((e) => account({ issuer: e.issuer, name: e.name, secret: e.info?.secret, algorithm: e.info?.algo, digits: e.info?.digits, period: e.type === "hotp" ? 0 : e.info?.period, counter: e.info?.counter }));
  if (all.services) return all.services.map((s) => account({ issuer: s.otp?.issuer || s.name, name: s.otp?.account, secret: s.secret, algorithm: s.otp?.algorithm, digits: s.otp?.digits, period: s.otp?.tokenType === "HOTP" ? 0 : s.otp?.period, counter: s.otp?.counter }));
  throw new Error("unknown file");
}

// 备份：密码用 PBKDF2 变成钥匙，AES-GCM 加密。密码错了或者文件被改过，都打不开。
const ROUNDS = 600_000;
const pack = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
const unpack = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
async function keyOf(password: string, salt: Uint8Array, rounds: number) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function lock(accounts: Account[], password: string): Promise<string> {
  const [salt, iv] = [crypto.getRandomValues(new Uint8Array(16)), crypto.getRandomValues(new Uint8Array(12))];
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyOf(password, salt, ROUNDS), new TextEncoder().encode(JSON.stringify(accounts)));
  return JSON.stringify({ atlas: "codes", version: 1, rounds: ROUNDS, salt: pack(salt), iv: pack(iv), data: pack(new Uint8Array(data)) });
}
export const locked = (content: string) => /^\s*\{\s*"atlas":\s*"codes"/.test(content);
export async function unlock(content: string, password: string): Promise<Account[]> {
  const all = JSON.parse(content) as { rounds: number; salt: string; iv: string; data: string };
  const rounds = whole(all.rounds, ROUNDS, 100_000, 5_000_000);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unpack(all.iv) }, await keyOf(password, unpack(all.salt), rounds), unpack(all.data));
  return (JSON.parse(new TextDecoder().decode(plain)) as Account[]).map(account);
}
