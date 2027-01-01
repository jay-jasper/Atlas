// 能传到哪：认 S3 写法的云存储，和图床。图床的差别只在几个名字，认识的先填好。
import { say } from "atlas-sdk";

export type Auth = "bearer" | "header" | "form" | "query" | "none";
/** 密钥怎么交给图床；`usual` 是没起名字时叫什么，空的不用起。 */
export const AUTHS: { id: Auth; usual: string; title: () => string }[] = [
  { id: "bearer", usual: "", title: () => "Bearer" }, { id: "header", usual: "Authorization", title: () => say("请求头", "Header") }, { id: "form", usual: "key", title: () => say("表单字段", "Form field") },
  { id: "query", usual: "key", title: () => say("网址参数", "URL parameter") }, { id: "none", usual: "", title: () => say("无需密钥", "No key needed") },
];

/** 一个图床的几格。 */
export interface Web {
  url: string;
  /** 放文件的那一格叫什么。 */
  field: string;
  auth: Auth;
  /** 密钥那一格叫什么。 */
  name: string;
  /** 另外带上的请求头和表单，一行一样。 */
  more: string;
  /** 链接在回答的哪里，几处用逗号隔开。 */
  pick: string;
}
const BLANK: Web = { url: "", field: "", auth: "bearer", name: "", more: "", pick: "" };

interface Known {
  title: () => string;
  /** 大家用同一个网址的。 */
  url?: string;
  /** 自己搭的，上传的地方在网址后面这里；用户只填到域名就行。 */
  path?: string;
  /** 密钥去哪拿。 */
  where: () => string | undefined;
  set: Partial<Web>;
}
/** 照各家的接口文档填的。 */
export const HOSTS = {
  lsky: { title: () => say("兰空图床", "Lsky Pro"), path: "/api/v1/upload", where: () => say("在图床的“设置 › 接口 Token”里获取", "Find it in the host’s settings, under API Token"), set: { field: "file", auth: "bearer", more: "Accept: application/json", pick: "data.links.url" } },
  chevereto: { title: () => "Chevereto", path: "/api/1/upload", where: () => say("在图床的“设置 › API”里获取", "Find it in the host’s Settings › API"), set: { field: "source", auth: "header", name: "X-API-Key", pick: "image.url" } },
  // 传过同一张时，链接在 images 里
  smms: { title: () => "SM.MS", url: "https://sm.ms/api/v2/upload", where: () => say("登录 sm.ms，在“API Token”里获取", "Sign in to sm.ms and open API Token"), set: { field: "smfile", auth: "header", name: "Authorization", pick: "data.url, images" } },
  imgbb: { title: () => "ImgBB", url: "https://api.imgbb.com/1/upload", where: () => say("登录后在 api.imgbb.com 获取", "Sign in and get it at api.imgbb.com"), set: { field: "image", auth: "query", name: "key", pick: "data.url" } },
  own: { title: () => say("其他（自定）", "Other (custom)"), where: () => undefined, set: {} },
} satisfies Record<string, Known> as Record<"lsky" | "chevereto" | "smms" | "imgbb" | "own", Known>;
export type Host = keyof typeof HOSTS;

export const EMPTY = {
  kind: "s3" as "s3" | "web", end: "", region: "", bucket: "", key: "", base: "", path: "{year}/{month}/{random}.{ext}", inHost: false, copy: "link",
  host: "lsky" as Host, webs: {} as Partial<Record<Host, Web>>,
};
export type Store = typeof EMPTY;

/** 用户在现在这个图床里填的。 */
export const mine = (store: Store): Web => ({ ...BLANK, ...store.webs[store.host] });
/** 加上认识的图床的几个名字；只填到域名的，把上传的地方接上。 */
export function filled(store: Store): Web {
  const { url, path, set } = HOSTS[store.host];
  const web = mine(store);
  const typed = web.url.trim();
  const bare = /^(\w+:\/\/)?[^/?#]+\/?$/.test(typed);
  return { ...web, ...set, url: url ?? (path && bare ? typed.replace(/\/$/, "") + path : typed) };
}
/** 密钥存成什么名字：每个图床各记各的，换来换去不会把这家的密钥送到那家。 */
export const keyOf = (store: Store) => (store.kind === "s3" ? "s3" : `web.${store.host}`);
/** 密钥用在哪个地址。 */
export const homeOf = (store: Store) => {
  const typed = (store.kind === "s3" ? store.end : filled(store).url).trim();
  return typed === "" || typed.includes("://") ? typed : `https://${typed}`;
};
/** 填够了没有；`has` 是密钥存过。 */
export const ready = (store: Store, has: boolean) => (store.kind === "s3" ? store.bucket !== "" : filled(store).url !== "" && (filled(store).auth === "none" || store.host === "own" || has));
