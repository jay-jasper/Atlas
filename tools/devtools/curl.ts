// 拆开一条 curl。只看文字，不发请求，也不读命令里写的文件。
import { mask } from "atlas-sdk";

/** 正文或表单里的一段：文字，或者一个文件的名字。 */
export type Part = { text: string } | { file: string; /** `-d @文件` 会去掉换行，`--data-binary` 不会。 */ trim?: boolean; /** `--data-urlencode 名@文件`。 */ name?: string; encode?: boolean };
export interface Field {
  name: string;
  value: string;
  /** 传的是文件。 */
  file?: boolean;
  type?: string;
  filename?: string;
}
export interface Request {
  method: string;
  /** 不带参数的网址。 */
  url: string;
  /** 网址里的参数，已经解码。 */
  params: [string, string][];
  headers: [string, string][];
  /** 正文，几段之间用 `&` 接。 */
  body: Part[];
  form: Field[];
  /** 用户名和密码。 */
  user?: [string, string];
  follow: boolean;
  insecure: boolean;
  /** 最多等几秒。 */
  seconds?: number;
  proxy?: string;
  /** 认得、但换成代码时没带上的选项。 */
  left: string[];
}

/** 按 shell 的规矩拆成一个个词。碰到管道、重定向就停，后面不是 curl 的。 */
export function words(source: string): string[] {
  let text = source.replace(/^\s*[$%>#]\s+/, "");
  // Windows 命令提示符用 ^ 续行和转义，PowerShell 用反引号续行
  if (/\^\r?\n|\^"/.test(text)) text = text.replace(/\^\r?\n/g, " ").replace(/\^([\s\S])/g, "$1");
  text = text.replace(/`\r?\n/g, " ").replace(/\r\n/g, "\n");
  const out: string[] = [];
  let word: string | null = null;
  let i = 0;
  const add = (more: string) => (word = (word ?? "") + more);
  while (i < text.length) {
    const c = text[i]!;
    if (c === "\\") {
      // 续行的反斜杠后面多了空格，是从网页上复制时常有的
      const more = /^\\[ \t]*\n/.exec(text.slice(i, i + 40));
      if (more) i += more[0].length;
      else { add(text[i + 1] ?? ""); i += 2; }
    } else if (c === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) throw new Error("quote");
      add(text.slice(i + 1, end));
      i = end + 1;
    } else if (c === '"') {
      add("");
      for (i++; text[i] !== '"'; i++) {
        if (i >= text.length) throw new Error("quote");
        if (text[i] !== "\\") add(text[i]!);
        else if (text[++i] !== "\n") add('$`"\\'.includes(text[i] ?? "") ? text[i]! : `\\${text[i] ?? ""}`);
      }
      i++;
    } else if (c === "$" && text[i + 1] === "'") {
      add("");
      const m = /^\$'((?:\\[\s\S]|[^'\\])*)'/.exec(text.slice(i));
      if (!m) throw new Error("quote");
      add(ansi(m[1]!));
      i += m[0].length;
    } else if (/\s/.test(c)) {
      if (word !== null) out.push(word);
      word = null;
      i++;
      // 换行就是下一条命令了，除非前面有续行的反斜杠
      if (c === "\n" && out.length && !/^\s*-/.test(text.slice(i))) break;
    } else if (c === "|" || c === ";" || c === ">" || c === "<" || (c === "&" && /^&(&|\s|$)/.test(text.slice(i)))) break;
    else {
      add(c);
      i++;
    }
  }
  if (word !== null) out.push(word);
  return out;
}
const CODES: Record<string, string> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", f: "\f", v: "\v", e: "\x1b", "0": "\0" };
/** `$'…'` 里的转义。\x 写的是字节，几个连着才是一个汉字。 */
const ansi = (text: string) =>
  text.replace(/(?:\\x[0-9a-fA-F]{1,2})+|\\u([0-9a-fA-F]{1,4})|\\U([0-9a-fA-F]{1,8})|\\([\s\S])/g, (all, four?: string, eight?: string, one?: string) =>
    four || eight ? String.fromCodePoint(Math.min(0x10ffff, parseInt((four ?? eight)!, 16))) : one ? (CODES[one] ?? one) : new TextDecoder().decode(Uint8Array.from(all.match(/[0-9a-fA-F]{1,2}/g)!, (hex) => parseInt(hex, 16))));

/** 短选项对应的长名字。 */
const SHORT: Record<string, string> = {
  X: "request", H: "header", d: "data", F: "form", u: "user", A: "user-agent", e: "referer", b: "cookie", G: "get", I: "head", L: "location", k: "insecure", x: "proxy", m: "max-time", T: "upload-file",
  o: "output", O: "remote-name", s: "silent", S: "show-error", v: "verbose", i: "include", f: "fail", c: "cookie-jar", w: "write-out", D: "dump-header", K: "config", E: "cert", r: "range", C: "continue-at", y: "speed-time", Y: "speed-limit", z: "time-cond", U: "proxy-user", Q: "quote", P: "ftp-port", t: "telnet-option", h: "help",
  N: "no-buffer", g: "globoff", j: "junk-session-cookies", q: "disable", n: "netrc", R: "remote-time", a: "append", J: "remote-header-name", "#": "progress-bar", Z: "parallel", "0": "http1.0", "1": "tlsv1", "2": "sslv2", "3": "sslv3", "4": "ipv4", "6": "ipv6", p: "proxytunnel", l: "list-only", B: "use-ascii", M: "manual", V: "version",
};
/** 后面跟着一个值的。不全认得，就会把值当成网址。 */
const TAKES = new Set(("request header data data-raw data-ascii data-binary data-urlencode json form form-string user user-agent referer cookie proxy max-time upload-file url url-query oauth2-bearer output cookie-jar write-out dump-header config cert range continue-at speed-time speed-limit time-cond proxy-user quote ftp-port telnet-option connect-timeout retry retry-delay retry-max-time " +
  "cacert capath cert-type key key-type pass ciphers tls-max tls13-ciphers resolve connect-to interface local-port max-redirs max-filesize limit-rate keepalive-time noproxy preproxy socks4 socks4a socks5 socks5-hostname proxy-header proxy-cacert proxy-cert proxy-key unix-socket abstract-unix-socket dns-servers doh-url aws-sigv4 request-target stderr trace trace-ascii output-dir create-file-mode expect100-timeout happy-eyeballs-timeout-ms parallel-max pinnedpubkey crlfile curves engine netrc-file hostpubmd5 hostpubsha256 krb login-options mail-from mail-rcpt mail-auth proto proto-default proto-redir pubkey random-file rate sasl-authzid service-name proxy-service-name tftp-blksize variable etag-save etag-compare alt-svc hsts delegation").split(" "));
/** 只管怎么显示、存到哪的，不影响请求，不用提。 */
const QUIET = new Set("output remote-name silent show-error verbose include fail fail-with-body write-out dump-header no-buffer globoff progress-bar compressed trace trace-ascii stderr output-dir create-dirs remote-header-name remote-time no-progress-meter styled-output disable http1.1 http2 cookie-jar no-keepalive path-as-is".split(" "));

export const isCurl = (text: string) => /^\s*(?:[$%>#]\s+)?curl(?:\.exe)?\s/.test(text);
/** 认不出来是 `null`；引号没配上抛错。 */
export function readCurl(text: string): Request | null {
  if (!isCurl(text)) return null;
  const all = words(text).slice(1);
  const request: Request = { method: "", url: "", params: [], headers: [], body: [], form: [], follow: false, insecure: false, left: [] };
  const query: string[] = [];
  let [address, get, head, put] = ["", false, false, ""];
  const setHeader = (name: string, value: string) => { request.headers = [...request.headers.filter(([one]) => one.toLowerCase() !== name.toLowerCase()), [name, value]]; };
  /** `-H '名:'` 是不要 curl 自己加的那个。 */
  const dropped = new Set<string>();
  const data = (value: string, trim: boolean) => request.body.push(value.startsWith("@") ? { file: value.slice(1), ...(trim && { trim }) } : { text: value });
  const use = (name: string, value: string) => {
    switch (name) {
      case "url": address ||= value; break;
      case "request": request.method = value.toUpperCase(); break;
      case "header": {
        if (value.startsWith("@")) return void request.left.push(`-H ${value}`);
        const [, key, mark, rest] = /^([^:;]+)([:;])\s*([\s\S]*)$/.exec(value) ?? [];
        if (!key) return;
        // 同名的可以写几次，不能互相盖掉
        if (mark === ";" || rest) request.headers.push([key.trim(), mark === ";" ? "" : rest!.trim()]);
        else dropped.add(key.trim().toLowerCase());
        break;
      }
      case "data": case "data-ascii": data(value, true); break;
      case "data-binary": data(value, false); break;
      case "data-raw": request.body.push({ text: value }); break;
      case "json": data(value, false); for (const key of ["Content-Type", "Accept"]) if (!request.headers.some(([one]) => one.toLowerCase() === key.toLowerCase())) request.headers.push([key, "application/json"]); break;
      case "data-urlencode": {
        // 五种写法：内容、=内容、名=内容、@文件、名@文件
        const at = value.search(/[=@]/);
        const [key, rest] = at < 0 ? ["", value] : [value.slice(0, at), value.slice(at + 1)];
        if (at >= 0 && value[at] === "@") request.body.push({ file: rest, encode: true, ...(key && { name: key }) });
        else request.body.push({ text: `${key && `${key}=`}${encodeURIComponent(rest)}` });
        break;
      }
      case "url-query": query.push(value.startsWith("+") ? value.slice(1) : value.includes("=") ? `${value.slice(0, value.indexOf("="))}=${encodeURIComponent(value.slice(value.indexOf("=") + 1))}` : encodeURIComponent(value)); break;
      case "form": case "form-string": {
        const at = value.indexOf("=");
        const [key, rest] = [value.slice(0, at), value.slice(at + 1)];
        if (at < 0) return;
        if (name === "form-string" || !/^[@<]/.test(rest)) { request.form.push({ name: key, value: rest }); break; }
        const [file, ...more] = rest.slice(1).split(";");
        const extra = (what: string) => more.find((one) => one.trim().startsWith(`${what}=`))?.trim().slice(what.length + 1).replace(/^"|"$/g, "");
        request.form.push({ name: key, value: file!.replace(/^"|"$/g, ""), file: true, ...(extra("type") && { type: extra("type") }), ...(extra("filename") && { filename: extra("filename") }) });
        break;
      }
      case "user": { const at = value.indexOf(":"); request.user = at < 0 ? [value, ""] : [value.slice(0, at), value.slice(at + 1)]; break; }
      case "oauth2-bearer": setHeader("Authorization", `Bearer ${value}`); break;
      case "user-agent": setHeader("User-Agent", value); break;
      case "referer": setHeader("Referer", value.replace(/;auto$/, "")); break;
      // 没有等号的是存 Cookie 的文件
      case "cookie": if (value.includes("=")) setHeader("Cookie", value); else request.left.push(`-b ${value}`); break;
      case "get": get = true; break;
      case "head": head = true; break;
      case "location": case "location-trusted": request.follow = true; break;
      case "insecure": request.insecure = true; break;
      case "max-time": if (Number(value) > 0) request.seconds = Number(value); break;
      case "proxy": request.proxy = value; break;
      case "upload-file": put = value; break;
      default: if (!QUIET.has(name)) request.left.push(`--${name}${TAKES.has(name) ? ` ${value}` : ""}`);
    }
  };
  for (let i = 0; i < all.length; i++) {
    const one = all[i]!;
    // 后面是另一个请求，只看第一个
    if (one === "--next" || one === "-:") { request.left.push("--next"); break; }
    if (one.startsWith("--") && one.length > 2) {
      const name = one.slice(2);
      use(name, TAKES.has(name) ? (all[++i] ?? "") : "");
    } else if (one.startsWith("-") && one.length > 1 && one !== "--") {
      // 几个短的能连着写，值也能贴着写：-sSLXPOST
      for (let at = 1; at < one.length; at++) {
        const name = SHORT[one[at]!] ?? one[at]!;
        if (!TAKES.has(name)) { use(name, ""); continue; }
        use(name, one.slice(at + 1) || (all[++i] ?? ""));
        break;
      }
    } else if (one !== "--") {
      if (address) request.left.push(one);
      else address = one;
    }
  }
  if (!address) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) address = `http://${address}`;
  const [plain] = address.split("#");
  const cut = plain!.indexOf("?");
  request.url = cut < 0 ? plain! : plain!.slice(0, cut);
  if (cut >= 0) query.unshift(plain!.slice(cut + 1));
  if (get) {
    query.push(...request.body.flatMap((part) => ("text" in part ? [part.text] : [])));
    for (const part of request.body) if ("file" in part) request.left.push(`-d @${part.file}`);
    request.body = [];
  }
  const decode = (part: string) => { try { return decodeURIComponent(part.replace(/\+/g, " ")); } catch { return part; } };
  request.params = query.join("&").split("&").filter(Boolean).map((pair) => { const at = pair.indexOf("="); return at < 0 ? [decode(pair), ""] : [decode(pair.slice(0, at)), decode(pair.slice(at + 1))]; });
  // 网址里写着的用户名密码
  const own = /^([a-z][a-z0-9+.-]*:\/\/)([^/@]*)@(.*)$/i.exec(request.url);
  if (own) {
    const [name, ...rest] = own[2]!.split(":");
    request.url = own[1]! + own[3]!;
    request.user ??= [decode(name!), decode(rest.join(":"))];
  }
  if (put) request.body = [{ file: put }];
  const sends = request.body.length > 0;
  if (sends && !put && !dropped.has("content-type") && !request.headers.some(([name]) => name.toLowerCase() === "content-type")) request.headers.push(["Content-Type", "application/x-www-form-urlencoded"]);
  request.method ||= head ? "HEAD" : put ? "PUT" : sends || request.form.length ? "POST" : "GET";
  return request;
}

/** 正文全是文字时的那一整段；有文件的是 `null`。 */
export const bodyText = (request: Request): string | null => (request.body.length && request.body.every((part) => "text" in part) ? request.body.map((part) => (part as { text: string }).text).join("&") : null);

// MARK: 遮住
export const DOTS = "••••••";
const SECRET = /pass(word|wd|phrase)?$|^pwd$|secret|token(?!s|iz)|credential|signature|^sig$|session|api[-_]?key|access[-_]?key|private[-_]?key|(^|[-_])(key|auth|jwt|otp|csrf|xsrf)$|^x-.*-(key|auth)|^(proxy-)?authorization$|^(set-)?cookie$|密码|密钥|令牌/i;
/** 名字一看就是放密钥的。`fooKey` 也算。 */
export const isSecretName = (name: string) => SECRET.test(name) || /[a-z](Key|Auth|Sig)$/.test(name);
const keep = (text: string) => mask(text).replace(/•+/g, DOTS);
const hideValue = (name: string, value: string) => {
  if (!isSecretName(name) || !value) return keep(value);
  // 留着是哪种，例如 Bearer
  const scheme = /^(authorization|proxy-authorization)$/i.test(name) ? /^[A-Za-z][\w-]*\s+(?=\S)/.exec(value)?.[0] : "";
  return `${scheme ?? ""}${DOTS}`;
};
/** 正文里的：JSON 按键遮，表单按名字遮，别的只遮写法一看就是密钥的。 */
function hideText(text: string): string {
  if (/^\s*[[{]/.test(text)) return keep(text.replace(/("((?:[^"\\]|\\.)*)"\s*:\s*)("(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*)/g, (all, head: string, name: string, value: string) => (isSecretName(name) && value !== '""' ? `${head}"${DOTS}"` : all)));
  if (/^[^\s=&]+=/.test(text)) return text.split("&").map((pair) => { const at = pair.indexOf("="); return at < 0 ? keep(pair) : `${pair.slice(0, at + 1)}${hideValue(pair.slice(0, at), pair.slice(at + 1))}`; }).join("&");
  return keep(text);
}
/** 这几家把密钥写在网址的路径里。 */
const hideUrl = (url: string) => keep(url.replace(/(\/bot\d+:)[\w-]+/, `$1${DOTS}`).replace(/(hooks\.slack\.com\/services\/)[\w/-]+/, `$1${DOTS}`).replace(/(\/api\/webhooks\/\d+\/)[\w-]+/, `$1${DOTS}`));
/** 换成遮住密钥的一份。界面显示和换出来的代码都用它，看到的就是复制走的。 */
export function hide(request: Request): Request {
  const pairs = (all: [string, string][]) => all.map(([name, value]): [string, string] => [name, hideValue(name, value)]);
  return {
    ...request, url: hideUrl(request.url), params: pairs(request.params), headers: pairs(request.headers), user: request.user && [request.user[0], request.user[1] && DOTS],
    body: request.body.map((part) => ("text" in part ? { text: hideText(part.text) } : part)), form: request.form.map((field) => (field.file ? field : { ...field, value: hideValue(field.name, field.value) })),
    proxy: request.proxy?.replace(/(\/\/|^)[^/@]*@/, `$1${DOTS}@`), left: request.left.map((one) => one.replace(/^(--(?:proxy-user|pass|key|cert|aws-sigv4|proxy-header|variable)) .*/, `$1 ${DOTS}`)).map(keep),
  };
}
export const hasSecret = (request: Request) => JSON.stringify(hide(request)) !== JSON.stringify(request);
