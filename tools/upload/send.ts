// 传一个文件：S3 写法的云存储整个放上去，图床放进网页表单里传、从回答里取链接。密钥只写名字，由 Atlas 填。
import { type Filled, type Job, net, type NetAnswer, type NetRequest, say, type UploadOptions } from "atlas-sdk";
import { here } from "../shared/paths";
import { AUTHS, filled, HOSTS, keyOf, type Store, type Web } from "./hosts";

/** 能给用户看的一句话。 */
const wrong = (zh: string, en: string) => new Error(say(zh, en));
/** 没写 `https://` 的补上；不是网址就抛错。 */
function address(text: string, zh: string, en: string): URL {
  const typed = text.trim();
  try {
    const url = new URL(typed.includes("://") ? typed : `https://${typed}`);
    if (/^https?:$/.test(url.protocol) && url.hostname) return url;
  } catch {
    // 下面一起说
  }
  throw wrong(zh, en);
}
/** S3 要的写法：除了这几个，别的都写成 `%XX`。 */
const escape = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%2F/g, "/");
const two = (n: number) => String(n).padStart(2, "0");
/** 存成什么名字：`{year}/{month}/{name}-{random}.{ext}`。 */
export function placeOf(template: string, path: string, now = new Date()): string {
  const name = here.nameOf(path);
  const dot = name.lastIndexOf(".");
  const parts: Record<string, string> = {
    year: String(now.getFullYear()), month: two(now.getMonth() + 1), day: two(now.getDate()),
    random: Array.from({ length: 10 }, () => Math.floor(Math.random() * 16).toString(16)).join(""),
    ext: dot > 0 ? name.slice(dot + 1).toLowerCase() : "", name: (dot > 0 ? name.slice(0, dot) : name).replace(/ /g, "-"),
  };
  return (template.trim() || "{year}/{month}/{random}.{ext}").replace(/\{(year|month|day|random|ext|name)\}/g, (_, key: string) => parts[key]!).replace(/^\/+/, "");
}

export interface Target {
  /** 真正要连的地址，用户要先答应。大家都用的图床写在清单里，不用问。 */
  home?: string;
  put: (from: Parameters<typeof net.upload>[1], name: string, options?: UploadOptions) => Job<NetAnswer>;
  /** 传完给别人看的链接；没成就抛错，说为什么。 */
  link: (answer: NetAnswer, name: string) => string;
}

// ---- 云存储 ----

export interface Bucket extends Target {
  at: (name: string) => URL;
  ask: (name: string, request: NetRequest) => Job<NetAnswer>;
}
export function bucket(store: Store): Bucket {
  const [name, key, base] = [store.bucket.trim(), store.key.trim(), store.base.trim()];
  const end = address(store.end, "服务地址无效", "The endpoint isn’t valid");
  if (!name || !key) throw wrong("请填写存储桶、访问编号和密钥", "Fill in the bucket, access key and secret");
  const sign = { kind: "s3", key, secret: keyOf(store), region: store.region.trim() } as const;
  const at = (file: string) => {
    const url = new URL(end.href);
    if (store.inHost) {
      url.hostname = `${name}.${end.hostname}`;
      if (url.hostname !== `${name}.${end.hostname}`.toLowerCase()) throw wrong("此存储桶名不能写在域名里", "This bucket name can’t be used in the host name");
    }
    const path = `${end.pathname.replace(/\/+$/, "")}${store.inHost ? "" : `/${escape(name)}`}/${escape(file)}`;
    [url.pathname, url.search, url.hash] = [path, "", ""];
    // 网址和签名里写的路径要一字不差
    if (url.pathname !== path) throw wrong("文件名的路径不能包含 . 或 .. 这样的部分", "The file name can’t contain a . or .. part");
    return url;
  };
  return {
    at, home: at("a").href,
    ask: (file, request) => net.send(at(file).href, { ...request, sign }),
    put: (from, file, options) => net.upload(at(file).href, from, { ...options, sign }),
    link(answer, file) {
      if (answer.status < 200 || answer.status > 299) throw new Error(refusal(answer.status, answer.text));
      return base ? `${base.replace(/\/+$/, "")}/${escape(file)}` : at(file).href;
    },
  };
}
/** 服务器说的错，换成人话，留着原来的代号。 */
export function refusal(status: number, text: string): string {
  const name = /<Code>([^<]*)</.exec(text)?.[1] ?? String(status);
  const known: Record<string, string> = {
    SignatureDoesNotMatch: say("密钥错误", "Wrong secret key"), InvalidAccessKeyId: say("访问编号错误", "Wrong access key ID"), NoSuchBucket: say("没有这个存储桶", "Bucket not found"),
    AccessDenied: say("这个密钥没有权限", "This key isn’t allowed to do that"), RequestTimeTooSkewed: say("这台 Mac 的时间不准确", "This Mac’s clock is wrong"),
  };
  const words = known[name] ?? (text.includes("<Region>") || name === "AuthorizationHeaderMalformed" ? say("区域错误", "Wrong region") : undefined);
  return words ? say(`${words}（${name}）`, `${words} (${name})`) : say(`服务器返回：${name}`, `The server said: ${name}`);
}

// ---- 图床 ----

/** 没写从哪取链接时，挨个看这些地方。 */
const USUAL = "data.links.url, data.url, data.link, image.url, url, link, data.0.url, 0.url";
/** `has` 是密钥存过；自己填的图床可以没有。 */
export function web(store: Store, has: boolean): Target {
  const set: Web = filled(store);
  const url = address(set.url, "图床网址无效", "The image host’s address isn’t valid");
  const headers: Record<string, Filled> = {};
  const form: Record<string, Filled | string[]> = {};
  const query: Record<string, Filled> = {};
  /** 用户另外填的，可能也是密钥。对方原样写回来时盖住；太短的盖住了，正常的话也没法看。 */
  const hidden = [...url.searchParams.values(), url.password];
  if (url.username || url.password) {
    headers.Authorization = `Basic ${btoa(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`)}`;
    [url.username, url.password] = ["", ""];
  }
  set.more.split("\n").forEach((line, n) => {
    if (!line.trim()) return;
    // 冒号是请求头，等号是表单里的一格；哪个在前算哪个。报错只说第几行，里面可能有密钥
    const [, name, mark, value] = /^\s*([^:=]+?)\s*([:=])\s*(.*?)\s*$/.exec(line) ?? [];
    if (!name) throw wrong(`无法识别“附加内容”的第 ${n + 1} 行。请写成“名称: 值”或“名称=值”。`, `Couldn’t read line ${n + 1} of “Extra fields”. Write it as “Name: value” or “name=value”.`);
    if (mark === ":") headers[name] = value!;
    else form[name] = [...((form[name] as string[] | undefined) ?? []), value!];
    hidden.push(value!);
  });
  const secret = keyOf(store);
  const name = set.name.trim() || AUTHS.find((one) => one.id === set.auth)!.usual;
  if (!has) {
    if (store.host !== "own" && set.auth !== "none") throw wrong("尚未填写密钥", "No key has been entered yet");
  } else if (set.auth === "bearer") headers.Authorization = { secret, before: "Bearer " };
  else if (set.auth === "header") headers[name] = { secret };
  else if (set.auth === "form") form[name] = { secret };
  else if (set.auth === "query") query[name] = { secret };
  const covered = (text: string) => hidden.filter((one) => one.length >= 6).sort((a, b) => b.length - a.length).reduce((all, one) => all.replaceAll(one, "••••"), text);
  return {
    home: HOSTS[store.host].url ? undefined : url.href,
    put: (from, file, options) => net.upload(url.href, from, { ...options, headers, form, query, file: { field: set.field.trim() || "file", name: file } }),
    link: ({ status, text }) => linkIn(status, text, set.pick.trim(), url, covered),
  };
}
/** `data.links.url`、`data.0.url`、`data[0].url`。 */
function at(answer: unknown, path: string): string | undefined {
  const found = path.trim().replaceAll("[", ".").replaceAll("]", "").split(".").filter(Boolean).reduce<unknown>((now, part) => (now && typeof now === "object" && Object.hasOwn(now, part) ? (now as Record<string, unknown>)[part] : undefined), answer);
  return typeof found === "string" && found ? found : undefined;
}
/** 从回答里取链接；取不到就说为什么。 */
export function linkIn(status: number, text: string, pick: string, base: URL, covered = (said: string) => said): string {
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    // 有的只回一行网址
  }
  if (status >= 200 && status < 300) {
    const whole = text.trim();
    const found = answer !== undefined ? (pick || USUAL).split(/[,，]/).map((path) => at(answer, path)).find(Boolean) : whole && !/[\n <]/.test(whole) ? whole : undefined;
    try {
      // 有的只给后半截，接在图床的网址后面。网址后面的参数先去掉，里面可能有密钥，链接是要发给别人的
      const link = found && new URL(found, base.origin + base.pathname);
      if (link && /^https?:$/.test(link.protocol)) return link.href;
    } catch {
      // 不是网址，和没有一样
    }
  }
  const said = ["error.message", "message", "msg", "error"].map((path) => at(answer, path)).find(Boolean);
  const why =
    status < 300 ? say("未获取到链接", "No link was returned")
    : status < 400 ? say("图床网址已更改，请填写新网址", "The host has moved. Enter its new address.")
    : status === 401 || status === 403 ? say("密钥错误或没有权限", "Wrong key, or the key isn’t allowed to upload")
    : status === 404 || status === 405 ? say("网址错误，无法上传到此处", "Wrong address. It doesn’t accept uploads.")
    : status === 413 ? say("文件太大，超出图床限制", "The file is too large for this host")
    : status === 429 ? say("上传过于频繁，请稍后再试", "Too many uploads. Try again later.")
    : say("图床出现错误", "The host reported an error");
  const quoted = said && [...covered(said)].slice(0, 160).join("");
  throw new Error(quoted ? say(`${why}。服务器返回：${quoted}（${status}）。`, `${why}. The server said: ${quoted} (${status}).`) : say(`${why}（${status}）`, `${why} (${status})`));
}

export interface Sent {
  file: string;
  link?: string;
  failed?: string;
}
/** 同时传几个。 */
const AT_ONCE = 2;
/** 传一批。`stop` 以后 `done` 抛错。 */
export function sendAll(target: Target, files: string[], nameOf: (path: string) => string, step: (at: number) => void): { done: Promise<Sent[]>; stop: () => void } {
  const parts = files.map(() => 0);
  const going = new Set<Job<NetAnswer>>();
  const sent: Sent[] = [];
  let next = 0;
  let stopped = false;
  const one = async (n: number) => {
    const file = files[n]!;
    try {
      const name = nameOf(file);
      const job = target.put(file, name, { onProgress: (at) => { parts[n] = at; step(parts.reduce((sum, part) => sum + part, 0) / files.length); } });
      going.add(job);
      sent[n] = { file, link: target.link(await job.finally(() => going.delete(job)), name) };
    } catch (error) {
      sent[n] = { file, failed: (error as Error).message };
    }
    parts[n] = 1;
  };
  const lane = async () => { while (!stopped && next < files.length) await one(next++); };
  const done = Promise.all(Array.from({ length: AT_ONCE }, lane)).then(() => {
    if (stopped) throw wrong("已取消", "Canceled");
    return sent;
  });
  return { done, stop: () => { stopped = true; going.forEach((job) => job.stop()); } };
}

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR42mPQ7/2KFTEMLQkAGr5sQbxJ0FAAAAAASUVORK5CYII=";
/** 真的传一个小文件；存储桶里的再删掉，读写都通才算通。返回要说的话。 */
export async function tryOut(store: Store, has: boolean): Promise<string> {
  if (store.kind === "web") {
    const target = web(store, has);
    const link = target.link(await target.put({ bytes: PIXEL }, "atlas-test.png", { type: "image/png" }), "atlas-test.png");
    return say(`连接正常。已上传一张测试图片：${link}`, `It works. A small test picture was uploaded to ${link}`);
  }
  const target = bucket(store);
  const name = placeOf(store.path, "/atlas-test.txt");
  target.link(await target.put({ text: "Atlas" }, name, { type: "text/plain" }), name);
  const gone = await target.ask(name, { method: "DELETE" }).then(({ status }) => status < 300, () => false);
  return gone ? say("连接正常，可以上传", "It works. You can upload files.") : say(`可以上传，但无法删除测试文件 ${name}，此密钥没有删除权限`, `Uploads work. The test file ${name} couldn’t be deleted with this key.`);
}
