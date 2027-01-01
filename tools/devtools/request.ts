// 把拆开的请求写成代码。正文原样带过去，不重新排，签过名的也对得上。
import { say } from "atlas-sdk";
import { bodyText, type Part, type Request } from "./curl";

export type Language = "fetch" | "python" | "go" | "curl";
export const LANGUAGES: { value: Language; title: string }[] = [{ value: "fetch", title: "fetch" }, { value: "python", title: "Python" }, { value: "go", title: "Go" }, { value: "curl", title: "curl" }];

/** JS 和 Python 都认的字符串。里面只有双引号就用单引号包，不用满眼反斜杠。 */
const text = (value: string) => (!/['\\\u0000-\u001f\u007f\u2028\u2029]/.test(value) && value.includes('"') ? `'${value}'` : JSON.stringify(value));
/** 有引号和换行的用反引号包；JSON 的写法 Go 也认。 */
const goText = (value: string) => (/["\\\n]/.test(value) && !/[`\r\u0000-\u0008\u000b-\u001f\ufeff]/.test(value) ? `\`${value}\`` : JSON.stringify(value));
const shell = (value: string) => (/^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`);
const query = (request: Request) => request.params.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join("&");
/** 带参数的整个网址。遮住的圆点不编码，不然看不出来。 */
export const fullUrl = (request: Request) => (request.params.length ? `${request.url}?${query(request).replace(/(%E2%80%A2)+/g, (dots) => decodeURIComponent(dots))}` : request.url);
const isForm = (request: Request) => request.form.length > 0;
const header = (request: Request, name: string) => request.headers.find(([one]) => one.toLowerCase() === name)?.[1];
/** 传表单时，分界线要由那边自己写。 */
const headersOf = (request: Request) => (isForm(request) ? request.headers.filter(([name]) => name.toLowerCase() !== "content-type") : request.headers);
const indent = (lines: string[], by: string) => lines.map((line) => line.replace(/^(?=.)/gm, by));
/** 正文里的一段写成一个表达式。 */
const piece = (part: Part, how: { text: (value: string) => string; file: (name: string) => string; trim: (value: string) => string; encode: (value: string) => string; join: (a: string, b: string) => string }) => {
  if ("text" in part) return how.text(part.text);
  const content = part.trim ? how.trim(how.file(part.file)) : how.file(part.file);
  return part.encode ? (part.name ? how.join(how.text(`${part.name}=`), how.encode(content)) : how.encode(content)) : content;
};

function fetchCode(request: Request): string {
  const top: string[] = [];
  const options: string[] = [];
  if (request.method !== "GET") options.push(`method: ${text(request.method)},`);
  const headers = [...headersOf(request), ...(request.user && !header(request, "authorization") ? [["Authorization", ""] as [string, string]] : [])];
  if (headers.length) {
    const seen = new Set(headers.map(([name]) => name.toLowerCase()));
    const line = ([name, value]: [string, string]) => (name === "Authorization" && !value && request.user ? `\`Basic \${btoa(${text(request.user.join(":"))})}\`` : text(value));
    // 同名的写了几次，对象里放不下，用一对一对的
    options.push(seen.size === headers.length ? `headers: {\n${indent(headers.map((one) => `${text(one[0])}: ${line(one)},`), "  ").join("\n")}\n},` : `headers: [\n${indent(headers.map((one) => `[${text(one[0])}, ${line(one)}],`), "  ").join("\n")}\n],`);
  }
  const files = request.body.some((part) => "file" in part) || request.form.some((field) => field.file);
  if (files) top.push(`import { readFile } from "node:fs/promises";`, "");
  if (isForm(request)) {
    top.push("const form = new FormData();", ...request.form.map((field) => (field.file ? `form.append(${text(field.name)}, new Blob([await readFile(${text(field.value)})]${field.type ? `, { type: ${text(field.type)} }` : ""}), ${text(field.filename ?? field.value.split(/[\\/]/).at(-1)!)});` : `form.append(${text(field.name)}, ${text(field.value)});`)), "");
    options.push("body: form,");
  } else if (request.body.length) {
    const whole = bodyText(request);
    const parts = request.body.map((part) => piece(part, { text, file: (name) => `await readFile(${text(name)}${request.body.length > 1 || ("file" in part && (part.trim || part.encode)) ? `, "utf8"` : ""})`, trim: (value) => `(${value}).replace(/[\\r\\n]/g, "")`, encode: (value) => `encodeURIComponent(${value})`, join: (a, b) => `${a} + ${b}` }));
    options.push(`body: ${whole !== null ? text(whole) : parts.length > 1 ? `[${parts.join(", ")}].join("&")` : parts[0]},`);
  }
  if (!request.follow) options.push(`redirect: "manual",`);
  if (request.seconds) options.push(`signal: AbortSignal.timeout(${Math.round(request.seconds * 1000)}),`);
  return [...top, `const response = await fetch(${text(fullUrl(request))}${options.length ? `, {\n${indent(options, "  ").join("\n")}\n}` : ""});`, "console.log(response.status, await response.text());"].join("\n");
}

function pythonCode(request: Request): string {
  const args: string[] = [];
  const dict = (all: [string, string][]) => `{\n${all.map(([name, value]) => `        ${text(name)}: ${text(value)},`).join("\n")}\n    }`;
  const same = new Set(request.params.map(([name]) => name)).size !== request.params.length;
  if (request.params.length) args.push(same ? `params=[\n${request.params.map(([name, value]) => `        (${text(name)}, ${text(value)}),`).join("\n")}\n    ]` : `params=${dict(request.params)}`);
  // 同名的头 requests 只收一个，用逗号接起来意思一样
  const merged = new Map<string, [string, string]>();
  for (const [name, value] of headersOf(request)) { const before = merged.get(name.toLowerCase()); merged.set(name.toLowerCase(), before ? [before[0], `${before[1]}${name.toLowerCase() === "cookie" ? "; " : ", "}${value}`] : [name, value]); }
  if (merged.size) args.push(`headers=${dict([...merged.values()])}`);
  if (request.user) args.push(`auth=(${request.user.map(text).join(", ")})`);
  const quote = request.body.some((part) => "file" in part && part.encode);
  if (isForm(request)) args.push(`files=[\n${request.form.map((field) => (field.file ? `        (${text(field.name)}, (${text(field.filename ?? field.value.split(/[\\/]/).at(-1)!)}, open(${text(field.value)}, "rb")${field.type ? `, ${text(field.type)}` : ""})),` : `        (${text(field.name)}, (None, ${text(field.value)})),`)).join("\n")}\n    ]`);
  else if (request.body.length) {
    const whole = bodyText(request);
    const parts = request.body.map((part) => piece(part, { text: (value) => `${text(value)}.encode()`, file: (name) => `open(${text(name)}, "rb").read()`, trim: (value) => `${value}.replace(b"\\r", b"").replace(b"\\n", b"")`, encode: (value) => `quote(${value}, safe="").encode()`, join: (a, b) => `${a} + ${b}` }));
    args.push(`data=${whole !== null ? `${text(whole)}.encode()` : parts.length > 1 ? `b"&".join([${parts.join(", ")}])` : parts[0]}`);
  }
  if (!request.follow) args.push("allow_redirects=False");
  if (request.insecure) args.push("verify=False");
  if (request.proxy) args.push(`proxies={"http": ${text(request.proxy)}, "https": ${text(request.proxy)}}`);
  if (request.seconds) args.push(`timeout=${request.seconds}`);
  const known = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(request.method);
  return [...(quote ? ["from urllib.parse import quote"] : []), "import requests", "", `response = requests.${known ? `${request.method.toLowerCase()}(` : "request("}`, ...(known ? [] : [`    ${text(request.method)},`]), `    ${text(request.url)},`, ...args.map((arg) => `    ${arg},`), ")", "print(response.status_code, response.text)"].join("\n");
}

function goCode(request: Request): string {
  const packages = new Set(["fmt", "io", "net/http"]);
  const before: string[] = [];
  const check = ["if err != nil {", "\tpanic(err)", "}"];
  let body = "nil";
  if (isForm(request)) {
    packages.add("bytes").add("mime/multipart");
    before.push("var body bytes.Buffer", "form := multipart.NewWriter(&body)");
    request.form.forEach((field, n) => {
      if (!field.file) return void before.push(`form.WriteField(${goText(field.name)}, ${goText(field.value)})`);
      packages.add("os");
      before.push(`file${n}, err := os.ReadFile(${goText(field.value)})`, ...check, `part${n}, err := form.CreateFormFile(${goText(field.name)}, ${goText(field.filename ?? field.value.split(/[\\/]/).at(-1)!)})`, ...check, `part${n}.Write(file${n})`);
    });
    before.push("form.Close()", "");
    body = "&body";
  } else if (request.body.length) {
    packages.add("strings");
    const whole = bodyText(request);
    if (whole !== null) body = `strings.NewReader(${goText(whole)})`;
    else {
      packages.add("os");
      const parts = request.body.map((part, n) => piece(part, {
        text: goText,
        file: (name) => { before.push(`file${n}, err := os.ReadFile(${goText(name)})`, ...check); return `string(file${n})`; },
        trim: (value) => `strings.NewReplacer("\\r", "", "\\n", "").Replace(${value})`,
        encode: (value) => { packages.add("net/url"); return `url.QueryEscape(${value})`; }, join: (a, b) => `${a}+${b}`,
      }));
      body = `strings.NewReader(${parts.join(`+"&"+`)})`;
    }
  }
  const client: string[] = [];
  if (!request.follow) client.push("CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },");
  if (request.seconds) { packages.add("time"); client.push(`Timeout: ${Math.round(request.seconds * 1000)} * time.Millisecond,`); }
  if (request.insecure || request.proxy) {
    const transport = [];
    if (request.insecure) { packages.add("crypto/tls"); transport.push("TLSClientConfig: &tls.Config{InsecureSkipVerify: true}"); }
    if (request.proxy) { packages.add("net/url"); transport.push("Proxy: http.ProxyURL(proxy)"); before.push(`proxy, err := url.Parse(${goText(/:\/\//.test(request.proxy) ? request.proxy : `http://${request.proxy}`)})`, ...check); }
    client.push(`Transport: &http.Transport{${transport.join(", ")}},`);
  }
  const lines = [
    ...before, `request, err := http.NewRequest(${goText(request.method)}, ${goText(fullUrl(request))}, ${body})`, ...check,
    ...headersOf(request).map(([name, value]) => (name.toLowerCase() === "host" ? `request.Host = ${goText(value)}` : `request.Header.Add(${goText(name)}, ${goText(value)})`)),
    ...(isForm(request) ? [`request.Header.Set("Content-Type", form.FormDataContentType())`] : []),
    ...(request.user ? [`request.SetBasicAuth(${request.user.map(goText).join(", ")})`] : []), "",
    ...(client.length ? ["client := &http.Client{", ...indent(client, "\t"), "}", "response, err := client.Do(request)"] : ["response, err := http.DefaultClient.Do(request)"]), ...check,
    "defer response.Body.Close()", "text, err := io.ReadAll(response.Body)", ...check, "fmt.Println(response.StatusCode, string(text))",
  ];
  // 反引号里的正文不能缩进，会变成内容
  return ["package main", "", "import (", ...[...packages].sort().map((name) => `\t"${name}"`), ")", "", "func main() {", ...lines.map((line) => (line ? `\t${line}` : "")), "}"].join("\n");
}

/** 重新写一条整齐的 curl，一行一样。 */
function curlCode(request: Request): string {
  const usual = isForm(request) || request.body.length ? "POST" : "GET";
  const lines = [`curl ${request.method === "HEAD" ? "-I " : request.method === usual ? "" : `-X ${shell(request.method)} `}${shell(fullUrl(request))}`];
  if (request.user) lines.push(`-u ${shell(request.user.join(":"))}`);
  for (const [name, value] of headersOf(request)) lines.push(`-H ${shell(value ? `${name}: ${value}` : `${name};`)}`);
  for (const part of request.body) lines.push("text" in part ? `--data-raw ${shell(part.text)}` : part.encode ? `--data-urlencode ${shell(`${part.name ?? ""}@${part.file}`)}` : `${part.trim ? "-d" : "--data-binary"} ${shell(`@${part.file}`)}`);
  for (const field of request.form) lines.push(field.file ? `-F ${shell(`${field.name}=@${field.value}${field.type ? `;type=${field.type}` : ""}${field.filename ? `;filename=${field.filename}` : ""}`)}` : `--form-string ${shell(`${field.name}=${field.value}`)}`);
  if (request.follow) lines.push("-L");
  if (request.insecure) lines.push("-k");
  if (request.proxy) lines.push(`-x ${shell(request.proxy)}`);
  if (request.seconds) lines.push(`-m ${request.seconds}`);
  return lines.join(" \\\n  ");
}
const WRITERS: Record<Language, (request: Request) => string> = { fetch: fetchCode, python: pythonCode, go: goCode, curl: curlCode };
export const write = (request: Request, language: Language) => WRITERS[language](request);
/** 换过去以后不一样的地方，照实说。 */
export function caveats(request: Request, language: Language): string[] {
  const out: string[] = [];
  if (request.left.length) out.push(say(`未包含：${request.left.join("，")}`, `Left out: ${request.left.join(", ")}`));
  if (language === "fetch") {
    if (header(request, "cookie") !== undefined) out.push(say("浏览器中的 fetch 不允许设置 Cookie，在 Node 中可以", "Browsers don’t let fetch set Cookie, but it works in Node"));
    if (request.insecure) out.push(say("fetch 无法跳过证书检查，未包含 -k", "fetch can’t skip certificate checks, so -k is left out"));
    if (request.proxy) out.push(say("fetch 无法指定代理，未包含 -x", "fetch can’t set a proxy, so -x is left out"));
  }
  if (language === "go" && request.form.some((field) => field.type)) out.push(say("未包含上传文件的类型，Go 一律按普通文件发送", "File types are left out. Go sends every file as plain data"));
  if (language !== "curl" && /\$\{?[A-Za-z_]\w*/.test(JSON.stringify([request.url, request.params, request.headers, request.user]))) out.push(say("其中包含 $TOKEN 这样的变量，请替换为实际的值", "It has variables such as $TOKEN. Replace them with real values"));
  return out;
}
