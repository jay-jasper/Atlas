// 上网里 `fetch` 做不好的：请求里要密钥的、传大文件、抓网页和订阅源。普通的接口照旧用 `fetch`。
// 去哪个网站要哪项权限：清单里写了 `network:主机` 的；用户自己填的地址，先 `allowAddress`（`network.custom`）；或者 `network.any`，外面的网站都行，本机和局域网的还是要用户自己加。
import { AtlasError, call } from "./host";
import { type Job, job, type JobOptions } from "./job";
import { hosts, onCheck, onUsage, speed } from "./stats";

/** 一个值；密钥只写名字，由 Atlas 填。`before` 是前面的字，例如 `Bearer `。 */
export type Filled = string | { secret: string; before?: string };
/** S3 一类云存储的签名，由 Atlas 算。`key` 是访问编号，`secret` 是 `secrets` 里的名字。 */
export interface S3Sign {
  kind: "s3";
  key: string;
  secret: string;
  /** 不写是 `auto`。 */
  region?: string;
}
export interface NetRequest {
  /** 不写时：有 `body` 是 `POST`，没有是 `GET`。 */
  method?: string;
  headers?: Record<string, Filled>;
  /** 接在网址后面的参数。 */
  query?: Record<string, Filled>;
  body?: string;
  sign?: S3Sign;
  /** 最多等几秒，默认 60。 */
  seconds?: number;
}
/** 对方答了什么。不成功的也照样给，自己看 `status`。里面的密钥换成圆点。 */
export interface NetAnswer {
  status: number;
  url: string;
  headers: Record<string, string>;
  text: string;
}
export interface UploadOptions extends JobOptions, Omit<NetRequest, "body" | "seconds"> {
  /** 不写就按文件名猜。 */
  type?: string;
  /** 放进网页表单里传：文件那一格叫什么、文件叫什么。不写就整个请求都是这个文件，默认 `PUT`。 */
  file?: { field: string; name?: string };
  /** 表单里别的几格。 */
  form?: Record<string, Filled | string[]>;
}
export interface DownloadOptions extends JobOptions, Pick<NetRequest, "headers" | "query"> {
  /** 下了多少字节、一共多少；对方没说一共多少时，`onProgress` 不会来。 */
  onBytes?: (got: number, all?: number) => void;
}
export interface FeedPost {
  id: string;
  title: string;
  link: string;
  /** Markdown。 */
  body: string;
  /** 1970 年以来的毫秒；没写是 0。 */
  at: number;
}
export interface Page {
  /** 跳转以后真正的网址。 */
  url: string;
  etag: string;
  modified: string;
  type: string;
  /** 和上次的 `etag`、`modified` 比没变，下面的都没有。 */
  same: boolean;
}
interface PageOptions {
  /** 上次给的，没变就不重下。 */
  etag?: string;
  modified?: string;
}
interface ReadOptions extends PageOptions {
  /** 图片不下载，只留说明，前面写上这几个字。 */
  picture?: string;
}

/** 两边读网址的办法要一样，所以先写成标准的样子。 */
function clean(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    throw new AtlasError("failed", "address");
  }
}

function page(url: string, options?: PageOptions): Job<Page & { text?: string }>;
function page(url: string, options: ReadOptions & { as: "feed" }): Job<Page & { feed?: { title: string; site: string; posts: FeedPost[] }; /** 不是订阅源时，网页里写的源在哪。 */ feeds?: string[] }>;
function page(url: string, options: ReadOptions & { as: "article" }): Job<Page & { /** 正文，Markdown；没找到是 `null`。 */ article?: string | null }>;
function page(url: string, options: ReadOptions & { as?: string } = {}): Job<Page> {
  return job<Page>("net.page", { ...options, url: clean(url) });
}

export const net = {
  /** 发一个请求，收文字，最多 8 MB。跳到别家时密钥不带过去。 */
  send: (url: string, request: NetRequest = {}) => job<NetAnswer>("net.send", { ...request, url: clean(url) }),
  /** 传一个文件，多大都行：有进度，能 `stop()`。`from` 是路径（用户选过的，或者有文件夹权限的），或者直接给内容，`bytes` 是 base64。不跟跳转。 */
  upload: (url: string, from: string | { text: string } | { bytes: string }, { onProgress, ...rest }: UploadOptions = {}) => job<NetAnswer>("net.upload", { ...rest, ...(typeof from === "string" ? { path: from } : from), url: clean(url) }, { onProgress }),
  /**
   * 下载一个文件，多大都行：有进度，能 `stop()`。没下完的是旁边的 `.part`，断了自己接着下；停了、Atlas 关了，再调用一次同样的网址和 `to` 就接着下。
   * 要 `to` 那里的写权限。跳转以后的网站也要是能去的。同名的不盖掉，返回真正放在哪。
   */
  download: (url: string, to: string, { onProgress, onBytes, ...rest }: DownloadOptions = {}) =>
    job<{ path: string; size: number }>("net.download", { ...rest, path: to, url: clean(url) }, {
      onSay: (what) => {
        const { got, all } = what as { got: number; all: number | null };
        onBytes?.(got, all ?? undefined);
        if (all) onProgress?.(got / all);
      },
    }),
  /** 抓一个网页，自动认 GBK 这类老编码，最多 8 MB。`as: "feed"` 读订阅源，`as: "article"` 取正文。不是 200 就抛错。 */
  page,
  // 网络好不好、测速、每个应用的网速，写法见 `stats.ts`
  onCheck, speed, onUsage, hosts,
};

/** 让 `net` 能去用户自己填的地址，例如自建的服务器；已经加过的不再问。要 `network.custom`。工具自己用 `fetch` 去的，用 `addAddress`。 */
export const allowAddress = (url: string) => call<boolean>("network.add", { url, only: "net" });

/**
 * 密钥。只能放，不能读：用的时候在 `net` 的请求里写名字，由 Atlas 填，只填给 `for` 写的那一家。
 * 不进数据库、备份和同步。换了地址要让用户重填。
 */
export const secrets = {
  /** `for` 是用在哪个地址；写的是 `https://` 就不会在没加密的连接上发。同名的盖掉。 */
  set: (name: string, value: string, options: { for: string }) => call("secrets.set", { name, value, for: options.for }),
  /** 存过没有；写了 `for`，还要是给这一家的。 */
  has: (name: string, options: { for?: string } = {}) => call<boolean>("secrets.has", { name, for: options.for ?? null }),
  /** 丢掉这个密钥。 */
  remove: (name: string) => call("secrets.remove", { name }),
  /** OBS 那种登录：对方给两段随机的字，用密码算出答案，密码不出来。 */
  answer: (name: string, options: { for: string; salt: string; challenge: string }) => call<string>("secrets.answer", { name, ...options }),
};
