// 编码和解码。解不开的不给，不猜。
export interface Code {
  title: string;
  zh: string;
  en: string;
}
const utf8 = new TextEncoder();
const fromUtf8 = (bytes: Uint8Array): string | null => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
};
/** 有看不见的控制字符，多半不是文字。 */
// eslint-disable-next-line no-control-regex
const readable = (text: string | null): string | null => (text && !/[\u0000-\u0008\u000e-\u001f\ufffd]/.test(text) ? text : null);
const attempt = <T,>(run: () => T): T | null => {
  try {
    return run();
  } catch {
    return null;
  }
};

export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x6000) out += btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000)));
  return out; // 0x6000 是 3 的倍数，分段接起来和整段一样
}
export function fromBase64(text: string): Uint8Array | null {
  const plain = text.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (!plain || plain.length % 4 === 1 || !/^[A-Za-z0-9+/]+$/.test(plain)) return null;
  return attempt(() => Uint8Array.from(atob(plain + "=".repeat((4 - (plain.length % 4)) % 4)), (c) => c.charCodeAt(0)));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", reg: "®", trade: "™", hellip: "…", mdash: "—", ndash: "–", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", times: "×", middot: "·", yen: "¥", euro: "€" };
const point = (n: number) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : null);
const unHtml = (text: string) => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (all, dec?: string, hex?: string, name?: string) => (name ? ENTITIES[name] : point(dec ? Number(dec) : parseInt(hex!, 16))) ?? all);
const toHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const unEscape = (text: string) => text.replace(/\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, (all, long?: string, four?: string, two?: string) => (long ? point(parseInt(long, 16)) ?? all : String.fromCharCode(parseInt(four ?? two!, 16))));

export interface Token {
  header: string;
  payload: string;
  /** 什么时候过期，毫秒；没写就没有。 */
  expires?: number;
}
export function readJwt(text: string): Token | null {
  const parts = text.trim().replace(/^bearer\s+/i, "").split(".");
  if (parts.length !== 3) return null;
  const [header, payload] = parts.slice(0, 2).map((part) => attempt(() => JSON.parse(fromUtf8(fromBase64(part)!)!) as Record<string, unknown>));
  if (!header || !payload || typeof header !== "object" || typeof payload !== "object") return null;
  // 直接用原文排版，大的数字不会变
  const raw = parts.slice(0, 2).map((part) => fromUtf8(fromBase64(part)!)!);
  return { header: raw[0]!, payload: raw[1]!, expires: typeof payload.exp === "number" ? payload.exp * 1000 : undefined };
}

/** 能解开的在前，编码的在后。`all` 是界面里，选中文字时只给解开的。 */
export function convert(text: string, all: boolean): Code[] {
  const out: Code[] = [];
  const add = (title: string | null | undefined, zh: string, en: string) => {
    if (title && title !== text && !out.some((o) => o.title === title)) out.push({ title, zh, en });
  };
  const one = text.trim();
  if (!one) return [];
  const token = readJwt(one);
  if (token) {
    add(token.payload, "JWT 内容，未验证签名", "JWT payload, signature not verified");
    add(token.header, "JWT 头", "JWT header");
  } else {
    const url = attempt(() => (/^[a-z][a-z0-9+.-]*:\/\//i.test(one) ? new URL(one) : null));
    for (const [name, value] of url ? url.searchParams : []) add(`${name} = ${value}`, "网址参数", "URL parameter");
    if (/%[0-9a-f]{2}/i.test(one)) {
      add(attempt(() => decodeURIComponent(one)), "网址解码", "URL decoded");
      if (one.includes("+")) add(attempt(() => decodeURIComponent(one.replace(/\+/g, " "))), "表单解码，加号视为空格", "Form decoded, + as space");
    }
    if (/&[#a-z0-9]+;/i.test(one)) add(unHtml(one), "HTML 解码", "HTML decoded");
    if (/\\u|\\x/i.test(one)) add(unEscape(one), "Unicode 转义解码", "Unicode unescaped");
    // 普通的英文单词也像 Base64，所以要解出来全是能看的字才算
    if (one.length >= 8 || /[=+/]/.test(one)) add(readable(fromUtf8(fromBase64(one) ?? new Uint8Array())), "Base64 解码", "Base64 decoded");
    const hex = one.replace(/^0x/i, "").replace(/[\s:]+/g, "");
    if (/^([0-9a-f]{2}){2,}$/i.test(hex)) add(readable(fromUtf8(Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16)))), "十六进制解码", "Hex decoded");
  }
  if (!all) return out;
  const bytes = utf8.encode(text);
  add(toBase64(bytes), "Base64", "Base64");
  add(toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), "Base64，网址安全", "Base64, URL safe");
  add(attempt(() => encodeURIComponent(text)), "网址编码，用于参数", "URL encoded, for a parameter");
  add(attempt(() => encodeURI(text)), "网址编码，用于整个网址", "URL encoded, for a whole URL");
  add(toHtml(text), "HTML 编码", "HTML encoded");
  add([...text].map((c) => (c.codePointAt(0)! < 128 ? c : [...Array(c.length)].map((_, i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, "0")}`).join(""))).join(""), "Unicode 转义", "Unicode escaped");
  add([...bytes].map((b) => b.toString(16).padStart(2, "0")).join(" "), "十六进制", "Hex");
  return out;
}
