// 网络好不好：一句话说清是哪一段的毛病。只判断，不碰网络。
import { type NetCheck, type NetSpeed, say } from "atlas-sdk";

export type Look = NetCheck;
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
    case "off": return one("wifi.slash", say("未连接网络", "Not connected"), now.radio === false ? say("Wi-Fi 已关闭，也未连接网线", "Wi-Fi is off and no cable is plugged in") : say("未连接 Wi-Fi，也未连接网线", "Not connected to Wi-Fi and no cable is plugged in"));
    case "login": return one("person.badge.key", say("需要先登录此网络", "This network needs a sign-in"), say("酒店、机场等场所的网络通常需要登录。打开浏览器访问任意网页，即可显示登录页。", "This is common in hotels and airports. Open a browser and visit any page to sign in."));
    case "weak": return one("wifi.exclamationmark", say("Wi-Fi 信号弱", "Weak Wi-Fi signal"), now.outer === "ok" ? say("仍可上网，但速度不稳定。请靠近路由器。", "You’re online, but the connection may be unstable. Move closer to the router.") : say("目前无法上网。请靠近路由器后再试。", "You’re offline right now. Try moving closer to the router."));
    case "router": return one("wifi.router", say("路由器无响应", "The router isn’t responding"), wifi ? say("信号正常，但路由器没有响应。请尝试重新启动路由器。", "The signal is fine, but the router isn’t responding. Try restarting it.") : say("路由器没有响应。请检查网线，再重新启动路由器。", "The router isn’t responding. Check the cable, then restart it."));
    case "outer": return one("globe", say("无法连接互联网", "The internet is down"), say("到路由器的连接正常，问题出在路由器之外。请重新启动光猫，或联系运营商。", "The router is fine, so the problem is beyond it. Restart the modem or contact your provider."));
    case "unsure": return one("exclamationmark.triangle", say("无法上网", "No internet"), say("此路由器不响应检测，无法判断问题出在路由器还是互联网。请先尝试重新启动路由器。", "This router doesn’t respond to checks, so the problem could be the router or the internet beyond it. Try restarting the router first."));
    case "dns": return one("globe", say("网络已连接，但无法解析网址", "Online, but addresses can’t be looked up"), say("DNS 出现问题。请在系统设置的“网络”里更换 DNS，或重新启动路由器。", "This is a DNS problem. Change the DNS server in Network settings or restart the router."));
    case "web": return one("globe", say("网络已连接，但无法打开网页", "Online, but pages won’t open"), say("可能是代理或 VPN 未正常连接，请关闭后再试", "A proxy or VPN is the likely cause. Turn it off and try again."));
    case "near": return one("wifi.router", say("到路由器的连接较慢", "Slow connection to the router"), wifi ? say("信号强度足够，可能是受到干扰，或有人在大量下载。请改用 5 GHz 或靠近路由器。", "The signal is strong enough. There may be interference or someone downloading a lot. Try 5 GHz or move closer.") : say("可能有人在大量下载，或路由器负载过高", "Someone may be downloading a lot, or the router is overloaded"));
    case "far": return one("globe", say("互联网连接较慢", "The internet is slow"), say("到路由器的连接很快，延迟出现在路由器之外。可能与运营商、代理或 VPN 有关。", "The router responds quickly, so the delay is beyond it. It may be your provider, a proxy or a VPN."));
    case "fine": return one("checkmark", say("网络正常", "Network is fine"), wifi ? say("Wi-Fi、路由器和互联网均正常", "Wi-Fi, router and internet are all working") : say("路由器和互联网均正常", "Router and internet are working"), false);
  }
}
/** 一格写什么。路由器不答话又上得了网的，不是毛病。 */
export function factsOf(now: Look): { id: string; name: string; value: string; note?: string }[] {
  if (!now.up) return [];
  const ms = (n: number) => `${n < 10 ? Math.max(0.1, n).toFixed(1).replace(".0", "") : Math.round(n)} ms`;
  return [
    ...(now.wifi && now.signal !== undefined ? [{ id: "signal", name: say("Wi-Fi 信号", "Wi-Fi signal"), value: { good: say("好", "Good"), fair: say("一般", "Fair"), bad: say("弱", "Weak") }[strength(now.signal)], note: `${now.signal} dBm` }] : now.wifi === false ? [{ id: "signal", name: say("连接", "Connection"), value: say("网线", "Cable") }] : []),
    { id: "router", name: say("到路由器", "To the router"), value: now.router === undefined ? say("无响应", "No response") : ms(now.router) },
    { id: "outer", name: say("到互联网", "To the internet"), value: now.outer !== "ok" ? say("无响应", "No response") : now.delay === undefined ? say("正常", "OK") : ms(now.delay) },
  ];
}

export type Speed = NetSpeed;
/** 运营商说的“兆”，按比特算。 */
export function mega(bits: number): string {
  const n = bits / 1e6;
  return n >= 1000 ? `${(n / 1000).toFixed(1).replace(".0", "")} Gbps` : `${n < 10 ? n.toFixed(1).replace(".0", "") : Math.round(n)} Mbps`;
}
/** 这个速度够做什么。看下载，上传太慢的另说一句。 */
export function enough({ down, up }: Speed): string {
  const n = down / 1e6;
  const first = n >= 100 ? say("可供多人同时观看 4K 视频", "Enough for several 4K videos at once") : n >= 25 ? say("可流畅观看 4K 视频", "Enough for 4K video") : n >= 8 ? say("可流畅观看高清视频", "Enough for HD video") : n >= 2 ? say("可浏览网页，观看视频会卡顿", "Fine for browsing, choppy for video") : say("速度很慢，打开网页也需要等待", "Very slow, even for web pages");
  return up / 1e6 < 3 && n >= 8 ? say(`${first}，上传慢，视频会议可能卡`, `${first}. Upload is slow, so video calls may stutter.`) : first;
}
