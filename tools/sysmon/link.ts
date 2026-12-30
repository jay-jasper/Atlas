// 网络好不好：一句话说清是哪一段的毛病。只判断，不碰网络。
import { say } from "atlas-sdk";

/** 量一次得到的。没有的就是没量到。 */
export interface Look {
  /** 连着网。 */
  up: boolean;
  /** Wi-Fi 开着没有，只在没连上时说。 */
  radio?: boolean;
  wifi?: boolean;
  /** 信号，dBm，越接近 0 越好。 */
  signal?: number;
  /** 到路由器来回多少毫秒。 */
  router?: number;
  outer?: "ok" | "login" | "dns" | "web" | "down";
  /** 到外面来回多少毫秒。 */
  delay?: number;
  /** 手机热点这类按流量算的。 */
  costly?: boolean;
}
export type Fault = "off" | "login" | "weak" | "router" | "outer" | "unsure" | "dns" | "web" | "near" | "far" | "fine";
/** 看最近几次。一次两次慢不算。 */
export const KEPT = 5;
const [WEAK, FAIR] = [-75, -67];
const [NEAR, FAR] = [80, 400];
export const strength = (signal: number) => (signal <= WEAK ? "bad" : signal <= FAIR ? "fair" : "good");
const middle = (all: number[]) => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)];

/** `answers` 是这台路由器以前答过话：断久了，最近几次里就看不出来了。`recent` 从旧到新。连着两次都不通才算不通，偶尔丢一个包不吓人。 */
export function faultOf(recent: Look[], answers = recent.some((one) => one.router !== undefined)): Fault | null {
  const now = recent.at(-1);
  if (!now) return null;
  if (!now.up) return "off";
  const bad = (one?: Look) => one !== undefined && one.up && one.outer !== "ok";
  if (now.outer === "login") return "login";
  const weak = now.wifi === true && now.signal !== undefined && strength(now.signal) === "bad";
  if (bad(now)) {
    // 刚打开时没有上一次可比，先不下结论
    if (!bad(recent.at(-2))) return recent.length > 1 ? faultOf(recent.slice(0, -1), answers) : null;
    if (now.outer === "dns" || now.outer === "web") return now.outer;
    if (now.router !== undefined) return "outer";
    if (weak) return "weak";
    // 有的路由器从来不答话，那就分不清是它还是外面
    return answers ? "router" : "unsure";
  }
  if (weak) return "weak";
  const near = middle(recent.flatMap((one) => one.router ?? []));
  const far = middle(recent.flatMap((one) => (one.outer === "ok" ? (one.delay ?? []) : [])));
  if (recent.length < 3) return "fine";
  return near !== undefined && near > NEAR ? "near" : far !== undefined && far > FAR ? "far" : "fine";
}

export interface Said { title: string; note: string; bad: boolean; symbol: string }
export function wordsOf(fault: Fault, now: Look): Said {
  const wifi = now.wifi === true;
  const one = (symbol: string, title: string, note: string, bad = true): Said => ({ symbol, title, note, bad });
  switch (fault) {
    case "off": return one("wifi.slash", say("没有连上网", "Not connected"), now.radio === false ? say("Wi-Fi 关着，也没有插网线", "Wi-Fi is off and no cable is plugged in") : say("没有连上 Wi-Fi，也没有插网线", "No Wi-Fi network joined and no cable plugged in"));
    case "login": return one("person.badge.key", say("要先登录这个网络", "This network needs a sign-in"), say("像酒店、机场的那种。打开浏览器，随便进一个网页就会出来登录页", "Like in hotels and airports. Open a browser and visit any page to sign in"));
    case "weak": return one("wifi.exclamationmark", say("Wi-Fi 信号差", "Weak Wi-Fi signal"), now.outer === "ok" ? say("还能上网，但会时快时慢。离路由器近一点", "You’re online, but it will be patchy. Move closer to the router") : say("现在上不了网。离路由器近一点试试", "You’re offline right now. Try moving closer to the router"));
    case "router": return one("wifi.router", say("路由器不通", "The router isn’t responding"), wifi ? say("信号没问题，是路由器没有回应。重启它试试", "The signal is fine, but the router doesn’t answer. Try restarting it") : say("路由器没有回应。看看网线，再重启它试试", "The router doesn’t answer. Check the cable, then restart it"));
    case "outer": return one("globe", say("外网不通", "The internet is down"), say("到路由器是好的，断在它外面。重启光猫，或者问问运营商", "The router is fine; the break is beyond it. Restart the modem or contact your provider"));
    case "unsure": return one("exclamationmark.triangle", say("上不了网", "No internet"), say("这台路由器不答话，分不清是它还是外网。先重启路由器试试", "This router never answers, so it could be the router or the line beyond. Try restarting the router first"));
    case "dns": return one("globe", say("网是通的，查不到网址", "Online, but addresses can’t be looked up"), say("是 DNS 的问题。在系统设置的网络里换一个，或者重启路由器", "That’s a DNS problem. Change it in Network settings or restart the router"));
    case "web": return one("globe", say("网是通的，网页打不开", "Online, but pages won’t open"), say("多半是代理或 VPN 没连好，关掉再试", "A proxy or VPN is the likely cause. Turn it off and try again"));
    case "near": return one("wifi.router", say("到路由器这一段慢", "Slow between here and the router"), wifi ? say("信号够，可能是干扰，或者有人在大量下载。换 5 GHz 或靠近一点", "The signal is strong enough. It may be interference or a big download. Try 5 GHz or move closer") : say("可能有人在大量下载，或者路由器太忙", "Someone may be downloading a lot, or the router is overloaded"));
    case "far": return one("globe", say("外网慢", "The internet is slow"), say("到路由器很快，慢在它外面。可能是运营商，也可能是代理或 VPN", "The router is quick; the delay is beyond it. It may be your provider, a proxy or a VPN"));
    case "fine": return one("checkmark", say("网络正常", "Network is fine"), wifi ? say("Wi-Fi、路由器、外网都通", "Wi-Fi, router and internet all respond") : say("路由器、外网都通", "Router and internet respond"), false);
  }
}
/** 一格写什么。路由器不答话又上得了网的，不是毛病。 */
export function factsOf(now: Look): { id: string; name: string; value: string; note?: string }[] {
  if (!now.up) return [];
  const ms = (n: number) => `${n < 10 ? Math.max(0.1, n).toFixed(1).replace(".0", "") : Math.round(n)} ms`;
  return [
    ...(now.wifi && now.signal !== undefined ? [{ id: "signal", name: say("Wi-Fi 信号", "Wi-Fi signal"), value: { good: say("好", "Good"), fair: say("一般", "Fair"), bad: say("差", "Weak") }[strength(now.signal)], note: `${now.signal} dBm` }] : now.wifi === false ? [{ id: "signal", name: say("连接", "Connection"), value: say("网线", "Cable") }] : []),
    { id: "router", name: say("到路由器", "To the router"), value: now.router === undefined ? say("没回应", "No answer") : ms(now.router) },
    { id: "outer", name: say("到外网", "To the internet"), value: now.outer !== "ok" ? say("不通", "No answer") : now.delay === undefined ? say("通", "OK") : ms(now.delay) },
  ];
}

export interface Speed { down: number; up: number; delay?: number; used?: number }
/** 运营商说的“兆”，按比特算。 */
export function mega(bits: number): string {
  const n = bits / 1e6;
  return n >= 1000 ? `${(n / 1000).toFixed(1).replace(".0", "")} Gbps` : `${n < 10 ? n.toFixed(1).replace(".0", "") : Math.round(n)} Mbps`;
}
/** 这个速度够做什么。看下载，上传太慢的另说一句。 */
export function enough({ down, up }: Speed): string {
  const n = down / 1e6;
  const first = n >= 100 ? say("几个人同时看 4K 也够", "Enough for several 4K streams at once") : n >= 25 ? say("看 4K 够用", "Enough for 4K video") : n >= 8 ? say("看高清够用", "Enough for HD video") : n >= 2 ? say("看网页够用，看视频会卡", "Fine for browsing, choppy for video") : say("很慢，开网页也要等", "Very slow, even for web pages");
  return up / 1e6 < 3 && n >= 8 ? say(`${first}，上传慢，视频会议可能卡`, `${first}. Upload is slow, so video calls may stutter`) : first;
}
