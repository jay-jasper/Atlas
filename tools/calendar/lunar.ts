// 农历和节气。只算，不联网，也不靠系统的历法：引擎里没有。
/**
 * 1899 到 2200 年，每年一个数（36 进制）：低 13 位是第几个月是不是三十天，再 4 位是闰几月（0 是没有），剩下的是正月初一在 1 月 1 日以后几天。
 * 由 macOS 自带的农历排出来，11 万天逐日对过，只有它自己写成“初零”的两天不一样。
 */
const YEARS = "34fkl 2dt5e 3tp3m 2yu1x 27nt6 3l9hn 2nkpn 1w8ra 3ctwq 2hyl5 1nh3m 34evm 2ao85 3qwpx 2t6x7 1z7or 3fo31 2njoq 1q7vt 3799l 2ghaq 3wjgy 2ytr9 24vgt 3laae 2qcae 1tfp1 3cu6s 2hz8p 1qbo2 34gb6 2algm 3o2ej 2t6xj 1z7p2 3fo7u 2njys 1t809 37809 2dms3 3tpqr 2ys6j 225i3 3ih7x 2qctm 1w9xx 3cv50 2hykp 1nhqr 34fit 2808d 3o2eu 2t6zx 221ey 3fn3m 2ks6d 1tave 3a2bu 2dqqd 3qwlz 2ys7q 24yph 3ih91 2qd3m 1w7fp 3cvqd 2hxl6 1ks5z 31me3 2atei 3o2ga 2t755 221qq 3ihci 2krol 1qmob 378ln 2dsq3 3qv1p 2vz3h 24yuh 3lay1 2qefm 1waat 3cvfp 2jsr1 3wity 31kty 27qut 3o2qd 2t7s9 2236a 3ihzm 2nl7q 1qdzq 34fh3 2dsra 3tobe 2vzdh 24urt 3l9op 2qd1v 1tfl7 3a0q3 2f597 1ngpm 31ld6 281g5 3qwtg 2w095 1z98z 3fo2d 2kqi5 1qkdp 34fjp 2dz8q 3tosy 2ytut 252dm 3lave 2qe8l 1w8q6 3a0ra 2f5bp 1ngs2 34es2 27smd 3o2sl 2t64r 1z6hj 3cvcb 2kqje 1qe3a 378tl 2ec7m 3tpw2 2ytd1 251sb 3ih57 2njjf 1tisb 3a0tp 2f5gq 1nhw2 34g42 2auxx 3o3z9 2t6xh 1z831 3fmwm 2hxh1 1qene 379hl 2gnte 3tqj6 2ytra 24ymu 3ih5j 2njkm 1tcr9 3a15h 2hxs9 1ksk3 31llf 2808b 3o2ej 2qdsr 1z87u 3fn1m 2krqd 1qmve 378sq 2dtw5 3tpqt 2vz1p 225kd 3ih85 2qcve 1tdph 3a2ed 2hyyy 1nogl 31ms6 2811q 3o2fq 2t705 1z8aa 3fnbm 2ksdh 1te8a 34eq3 2axzr 3qvfv 2vz2z 225li 3ihd6 2qd76 1w945 3a1wl 2f5aj 1knff 31l7v 27xwr 3o2i5 2w0bu 24vo2 3ihsi 2nl7p 1tgln 3a1qt 2dz1p 3tol2 2yshh 27sfe 3lb61 2t7rm 1z3fp 3fokq 2hydy 1nmwm 34ehm 2arbp 3o2tx 2vzgq 2200j 3iget 2kqi3 1qkbb 378nv 2h4yi 3toq2 2ytet 27ubu 3o3m2 2qdxx 1wf1n 3ctvx 2hygd 1ngq2 34eju 2arhh 3qx7p 2w0ne 222vp 3ihp2 2nkge 1qkdp 378pi 2f4c4 1kfqd 2yu1x 27slm 3l9jf 2qec7 1wcpi 3a1jv 2hyhm 1qggk 34evo 2ats5 3qwqt 2w03v 1zei3 3fmwd 2krcb 1tdnu 378ve 2gztg 3wjhe 31mx1 251ud 3lac5 2qcrx 1w6gd 3a111 2hz1m 1qht0 379gi 2auyu 3qx56 2w046 227na 3fn16 2krmd 1tfwq 3a15e 2ccyt 1klze 2ys7f 24yon 3ih7v 2qct6 1wd05 3cv3d 2hxsi 1no2t 34fmt 2audn 3o37x 2t6zx 221d6 3ig8k 2nim8".split(" ").map((one) => parseInt(one, 36));
const FIRST = 1899;
const DAY = 86_400_000;
const MONTHS = ["正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "冬", "腊"];
const ONES = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
const FEASTS: Record<string, string> = { "1-1": "春节", "1-15": "元宵", "5-5": "端午", "7-7": "七夕", "7-15": "中元", "8-15": "中秋", "9-9": "重阳", "12-8": "腊八" };

export interface Lunar { month: number; day: number; leap: boolean }
/** 公历的这一天是农历哪天；太早太晚的不知道，是 `null`。`m` 从 1 开始。 */
export function lunarOf(y: number, m: number, d: number): Lunar | null {
  const at = Date.UTC(y, m - 1, d);
  const startOf = (year: number) => { const one = YEARS[year - FIRST]; return one === undefined ? NaN : Date.UTC(year, 0, 1) + (one >> 17) * DAY; };
  const year = at >= startOf(y) ? y : y - 1;
  const one = YEARS[year - FIRST];
  if (one === undefined) return null;
  const leap = (one >> 13) & 15;
  let left = Math.round((at - startOf(year)) / DAY);
  for (let n = 0; n < (leap ? 13 : 12); n++) {
    const long = one & (1 << n) ? 30 : 29;
    // 闰月紧跟在同名的月后面
    if (left < long) return { month: leap && n >= leap ? n : n + 1, day: left + 1, leap: leap > 0 && n === leap };
    left -= long;
  }
  return null;
}
/** 格子里写的（节日优先，初一写月份），和全的：“正月初一 春节”。 */
export function moon(y: number, m: number, d: number): { short: string; full: string } | null {
  const now = lunarOf(y, m, d);
  if (!now) return null;
  const month = `${now.leap ? "闰" : ""}${MONTHS[now.month - 1]}月`;
  const day = now.day === 10 ? "初十" : now.day === 20 ? "二十" : now.day === 30 ? "三十" : `${["初", "十", "廿"][Math.floor(now.day / 10)]}${ONES[(now.day % 10) - 1]}`;
  // 除夕是春节前一天，腊月有大有小
  const next = lunarOf(y, m, d + 1);
  const feast = (now.leap ? undefined : FEASTS[`${now.month}-${now.day}`]) ?? (next?.month === 1 && next.day === 1 && !next.leap ? "除夕" : undefined);
  return { short: feast ?? (now.day === 1 ? month : day), full: `${month}${day}${feast ? ` ${feast}` : ""}` };
}

const TERMS = ["春分", "清明", "谷雨", "立夏", "小满", "芒种", "夏至", "小暑", "大暑", "立秋", "处暑", "白露", "秋分", "寒露", "霜降", "立冬", "小雪", "大雪", "冬至", "小寒", "大寒", "立春", "雨水", "惊蛰"];
/** 太阳的视黄经，度。误差约 0.01 度，合十几分钟。`at` 是毫秒。 */
function sun(at: number): number {
  const t = (at / DAY + 2440587.5 + 69 / 86400 - 2451545) / 36525;
  const rad = Math.PI / 180;
  const m = (357.52911 + 35999.05029 * t - 0.0001537 * t * t) * rad;
  const c = (1.914602 - 0.004817 * t) * Math.sin(m) + (0.019993 - 0.000101 * t) * Math.sin(2 * m) + 0.000289 * Math.sin(3 * m);
  const long = 280.46646 + 36000.76983 * t + 0.0003032 * t * t + c - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * t) * rad);
  return ((long % 360) + 360) % 360;
}
/** 这一天（北京时间）交什么节气。 */
export function term(y: number, m: number, d: number): string | undefined {
  const from = Date.UTC(y, m - 1, d, -8);
  const [a, b] = [Math.floor(sun(from) / 15), Math.floor(sun(from + DAY) / 15)];
  return a === b ? undefined : TERMS[b];
}
