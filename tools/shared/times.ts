// 从一句话里认出时刻，换成别的时区；时间戳互转；cron 说人话。
export interface Zone {
  /** `Intl` 认得的名字，或者 `+08:00` 这样的差。 */
  id: string;
  zh: string;
  en: string;
}
const CITIES: [string, string, string, string][] = [
  // 时区、中文、英文、其他写法
  ["Asia/Shanghai", "北京", "Beijing", "上海 中国 shanghai china"], ["Asia/Hong_Kong", "香港", "Hong Kong", "hk hkt"], ["Asia/Taipei", "台北", "Taipei", ""],
  ["Asia/Tokyo", "东京", "Tokyo", "日本 japan jst"], ["Asia/Seoul", "首尔", "Seoul", "韩国 korea kst"], ["Asia/Singapore", "新加坡", "Singapore", "sgt"],
  ["Asia/Kolkata", "印度", "India", "孟买 新德里 mumbai delhi"], ["Asia/Dubai", "迪拜", "Dubai", ""],
  ["Europe/London", "伦敦", "London", "英国 uk"], ["Europe/Paris", "巴黎", "Paris", "法国 france"], ["Europe/Berlin", "柏林", "Berlin", "德国 germany"], ["Europe/Moscow", "莫斯科", "Moscow", "msk"],
  ["America/New_York", "纽约", "New York", "美东 et eastern 华盛顿 波士顿 nyc"], ["America/Chicago", "芝加哥", "Chicago", "美中 ct central"], ["America/Denver", "丹佛", "Denver", "mt mountain"],
  ["America/Los_Angeles", "洛杉矶", "Los Angeles", "美西 pt pacific 旧金山 西雅图 sf seattle"], ["America/Sao_Paulo", "圣保罗", "São Paulo", "巴西 brazil"],
  ["Australia/Sydney", "悉尼", "Sydney", "澳洲 aedt aest"], ["Pacific/Auckland", "奥克兰", "Auckland", "新西兰 nzdt nzst"],
  ["UTC", "UTC", "UTC", "gmt z 格林尼治"],
];
/** 写法固定的缩写。有歧义的给几个候选。 */
const SHORT: Record<string, [string, string, string][]> = {
  est: [["-05:00", "美东标准时间", "US Eastern Standard"]], edt: [["-04:00", "美东夏令时", "US Eastern Daylight"]],
  cst: [["+08:00", "中国标准时间", "China Standard"], ["-06:00", "美中标准时间", "US Central Standard"]], cdt: [["-05:00", "美中夏令时", "US Central Daylight"]],
  mst: [["-07:00", "美国山区标准时间", "US Mountain Standard"]], mdt: [["-06:00", "美国山区夏令时", "US Mountain Daylight"]],
  pst: [["-08:00", "美西标准时间", "US Pacific Standard"]], pdt: [["-07:00", "美西夏令时", "US Pacific Daylight"]],
  ist: [["+05:30", "印度标准时间", "India Standard"], ["+01:00", "爱尔兰夏令时", "Irish Summer"], ["+02:00", "以色列标准时间", "Israel Standard"]],
  bst: [["+01:00", "英国夏令时", "British Summer"], ["+06:00", "孟加拉国时间", "Bangladesh"]],
  cet: [["+01:00", "中欧标准时间", "Central European"]], cest: [["+02:00", "中欧夏令时", "Central European Summer"]],
};
const ZONES: Zone[] = CITIES.map(([id, zh, en]) => ({ id, zh, en }));

/** 能选的城市。 */
export const cities = (): Zone[] => ZONES;
/** 句子里提到的城市和各自在哪，先出现的在前。英文要是整个词。 */
export function placesIn(text: string): { zone: Zone; at: number; end: number }[] {
  const lower = text.toLowerCase();
  const found = CITIES.flatMap(([, zh, en, more], i) => {
    const hits = [zh, en, ...more.split(" ")].filter(Boolean).flatMap((name) => {
      const word = name.toLowerCase();
      const at = /^[\x00-\x7f]+$/.test(word) ? lower.search(new RegExp(`(?<![a-z])${word}(?![a-z])`)) : lower.indexOf(word);
      return at < 0 ? [] : [{ zone: ZONES[i]!, at, end: at + word.length }];
    });
    return hits.sort((a, b) => b.end - b.at - (a.end - a.at)).slice(0, 1);
  });
  return found.sort((a, b) => a.at - b.at);
}

/** 按名字找时区，中英文都行。 */
export function zoneNamed(name: string): Zone | undefined {
  const wanted = name.trim().toLowerCase();
  const at = CITIES.findIndex(([id, zh, en, more]) => [id, zh, en, ...more.split(" ")].some((n) => n && n.toLowerCase() === wanted));
  return ZONES[at];
}

/** 这个时刻在那个时区里的年月日时分秒。 */
export function wall(at: number, zone: string): number[] {
  const text = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at);
  const of = (type: string) => Number(text.find((p) => p.type === type)?.value);
  return [of("year"), of("month"), of("day"), of("hour") % 24, of("minute"), of("second")];
}
const utc = ([y, mo, d, h, mi, s]: number[]) => Date.UTC(y!, mo! - 1, d!, h!, mi!, s ?? 0);
export const offsetOf = (at: number, zone: string) => utc(wall(at, zone)) - Math.floor(at / 1000) * 1000;
/** 那个时区里的钟面时间是哪个时刻。换夏令时跳过的那一小时，往后算。 */
export function moment(parts: number[], zone: string): number {
  const guess = utc(parts);
  const [before, after] = [guess - 86_400_000, guess + 86_400_000].map((at) => guess - offsetOf(at, zone)) as [number, number];
  return offsetOf(before, zone) !== guess - before && offsetOf(after, zone) === guess - after ? after : before;
}

export interface Found {
  at: number;
  /** 原文是哪个时区；没写就是这台电脑的。 */
  zone: Zone | null;
}

const HOUR = /(?:(上午|早上|凌晨|中午|下午|晚上|傍晚)\s*)?(\d{1,2})\s*(?:[:：](\d{2})(?:[:：](\d{2}))?|\s*[点點时]\s*(半|(\d{1,2})\s*分?)?)?\s*([ap]\.?m\.?\b)?/giu;
const DAY = /(?:(\d{4})\s*[-/.年]\s*)?(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日号]?(?=\D|$)/u;
const WORDS: [RegExp, number][] = [[/大后天/, 3], [/后天|day after tomorrow/i, 2], [/明天|明日|明早|明晚|tomorrow/i, 1], [/今天|今日|今晚|today|tonight/i, 0], [/昨天|yesterday/i, -1]];
const WEEK: [RegExp, number][] = [[/(?:周|星期|礼拜)[日天]|\bsun(?:day)?\b/i, 0], [/(?:周|星期|礼拜)一|\bmon(?:day)?\b/i, 1], [/(?:周|星期|礼拜)二|\btue(?:s|sday)?\b/i, 2], [/(?:周|星期|礼拜)三|\bwed(?:nesday)?\b/i, 3], [/(?:周|星期|礼拜)四|\bthu(?:rs|rsday)?\b/i, 4], [/(?:周|星期|礼拜)五|\bfri(?:day)?\b/i, 5], [/(?:周|星期|礼拜)六|\bsat(?:urday)?\b/i, 6]];

/** 句子里写的是哪个时区；有歧义时不止一个。 */
function zonesIn(text: string): Zone[] {
  const offset = /(?:UTC|GMT|\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*([+-])(\d{1,2})(?::?(\d{2}))?(?!\d)/i.exec(text);
  if (offset) {
    const id = `${offset[1]}${offset[2]!.padStart(2, "0")}:${offset[3] ?? "00"}`;
    return [{ id, zh: `UTC${id}`, en: `UTC${id}` }];
  }
  if (/\d{2}(?:\.\d+)?Z\b/.test(text)) return [ZONES.at(-1)!];
  for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    const many = SHORT[word];
    if (many) return many.map(([id, zh, en]) => ({ id, zh, en }));
  }
  const lower = ` ${text.toLowerCase()} `;
  const at = CITIES.findIndex(([, zh, en, more]) => [zh, en, ...more.split(" ")].some((n) => n && (/^[\x00-\x7f]+$/.test(n) ? new RegExp(`(?<![a-z])${n.toLowerCase()}(?![a-z])`).test(lower) : lower.includes(n))));
  return ZONES[at] ? [ZONES[at]!] : [];
}

/** 认出时刻；认不出是空的。`local` 是这台电脑的时区。 */
export function findTimes(text: string, now: number, local: string): Found[] {
  const zones = zonesIn(text);
  // 先把日期和时区差拿走，免得当成钟点
  const day = DAY.exec(text);
  const rest = (day ? text.replace(day[0], " ") : text).replace(/(?:UTC|GMT)\s*[+-]\s*\d{1,2}(:?\d{2})?/gi, " ").replace(/(\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*[+-]\d{2}:?\d{2}/, "$1");
  let clock: number[] | null = null;
  for (const m of rest.matchAll(HOUR)) {
    const [, part, h, min, sec, cn, cnMin, ap] = m;
    const spoken = /[点點时]/.test(m[0]);
    if (min === undefined && !spoken && !ap) continue; // 光一个数字不算
    let hour = Number(h);
    const minute = cn === "半" ? 30 : Number(min ?? cnMin ?? 0);
    const late = ap ? /^p/i.test(ap) : part && /下午|晚上|傍晚/.test(part);
    if (late && hour < 12) hour += 12;
    if (part === "中午" && hour < 11) hour += 12;
    if ((ap && /^a/i.test(ap)) || part === "凌晨") hour %= 12;
    if (hour > 24 || minute > 59 || Number(sec ?? 0) > 59) continue;
    clock = [hour, minute, Number(sec ?? 0)];
    break;
  }
  if (!clock && !(day?.[1] && /^\s*\S+\s*$/.test(text))) return [];
  if (day && (Number(day[2]) > 12 || Number(day[3]) > 31 || Number(day[2]) < 1 || Number(day[3]) < 1)) return [];
  return (zones.length ? zones : [null]).map((zone) => {
    const id = zone?.id ?? local;
    const [y, mo, d] = wall(now, id);
    let date = [y!, mo!, d!];
    if (day) date = [Number(day[1] ?? y), Number(day[2]), Number(day[3])];
    else {
      const word = WORDS.find(([pattern]) => pattern.test(text));
      const week = word ? undefined : WEEK.find(([pattern]) => pattern.test(text));
      const today = new Date(Date.UTC(y!, mo! - 1, d!)).getUTCDay();
      const ahead = word?.[1] ?? (week ? (/下周|下星期|next/i.test(text) ? ((week[1] + 6) % 7) - ((today + 6) % 7) + 7 : (week[1] - today + 7) % 7) : 0);
      date = [y!, mo!, d! + ahead];
    }
    return { at: moment([...date, ...(clock ?? [0, 0, 0])], id), zone };
  });
}

/** 时间戳：按位数猜单位。太早太晚的不认。 */
export function stamp(text: string): number | null {
  const plain = text.trim();
  if (!/^\d{9,19}$/.test(plain)) return null;
  const at = Number(plain.length <= 11 ? `${plain}000` : plain.length <= 14 ? plain : plain.length <= 17 ? plain.slice(0, -3) : plain.slice(0, -6));
  return at > 0 && at < 7_258_118_400_000 ? at : null;
}

interface Part { from: number; to: number; names?: string[] }
const CRON: Part[] = [{ from: 0, to: 59 }, { from: 0, to: 23 }, { from: 1, to: 31 }, { from: 1, to: 12, names: "jan feb mar apr may jun jul aug sep oct nov dec".split(" ") }, { from: 0, to: 7, names: "sun mon tue wed thu fri sat".split(" ") }];
const ALIAS: Record<string, string> = { "@hourly": "0 * * * *", "@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@weekly": "0 0 * * 0", "@monthly": "0 0 1 * *", "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *" };

/** 五段的 cron，每段展开成一组数字；写得不对是 `null`。 */
export function cron(text: string): { sets: Set<number>[]; text: string } | null {
  const line = ALIAS[text.trim().toLowerCase()] ?? text.trim().toLowerCase();
  const parts = line.split(/\s+/);
  if (parts.length !== 5) return null;
  const sets: Set<number>[] = [];
  for (const [i, part] of parts.entries()) {
    const { from, to, names } = CRON[i]!;
    const number = (word: string) => (names?.includes(word) ? names.indexOf(word) + (i === 3 ? 1 : 0) : /^\d+$/.test(word) ? Number(word) : NaN);
    const set = new Set<number>();
    for (const piece of part.split(",")) {
      const m = /^(\*|[a-z0-9]+)(?:-([a-z0-9]+))?(?:\/(\d+))?$/.exec(piece);
      if (!m || (m[1] === "*" && m[2])) return null;
      const step = Number(m[3] ?? 1);
      const low = m[1] === "*" ? from : number(m[1]!);
      const high = m[1] === "*" ? to : m[2] ? number(m[2]) : m[3] ? to : low;
      if (!(low >= from && high <= to && low <= high && step >= 1)) return null;
      for (let n = low; n <= high; n += step) set.add(i === 4 ? n % 7 : n);
    }
    sets.push(set);
  }
  return { sets, text: line };
}

/** 接下来几次是什么时候，按 `zone` 的钟面算。 */
export function nextRuns(text: string, now: number, zone: string, count: number): number[] {
  const parsed = cron(text);
  if (!parsed) return [];
  const [minutes, hours, days, months, weekdays] = parsed.sets as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>];
  const [, , dayPart, , weekPart] = parsed.text.split(" ");
  const found: number[] = [];
  const [y, mo, d] = wall(now, zone);
  // 二月二十九这种最多隔八年
  for (let ahead = 0; ahead < 366 * 9 && found.length < count; ahead++) {
    const date = new Date(Date.UTC(y!, mo! - 1, d! + ahead));
    if (!months.has(date.getUTCMonth() + 1)) continue;
    const [byDay, byWeek] = [days.has(date.getUTCDate()), weekdays.has(date.getUTCDay())];
    // cron 的老规矩：两段都写了，符合一个就算
    if (!(dayPart!.startsWith("*") || weekPart!.startsWith("*") ? byDay && byWeek : byDay || byWeek)) continue;
    for (const h of [...hours].sort((a, b) => a - b)) {
      for (const m of [...minutes].sort((a, b) => a - b)) {
        const at = moment([date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), h, m, 0], zone);
        if (at > now && found.length < count && !found.includes(at)) found.push(at);
      }
    }
  }
  return found;
}

const WEEK_ZH = "日一二三四五六", WEEK_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const two = (n: number) => String(n).padStart(2, "0");
/** cron 说人话。 */
export function explain(text: string, chinese: boolean): string | null {
  const parsed = cron(text);
  if (!parsed) return null;
  const [minutes, hours, days, months, weekdays] = parsed.sets.map((s) => [...s].sort((a, b) => a - b)) as [number[], number[], number[], number[], number[]];
  const parts = parsed.text.split(" ");
  const every = (i: number) => /^\*\/(\d+)$/.exec(parts[i]!)?.[1];
  const list = (all: (number | string)[]) => (chinese ? all.join("、") : all.join(", "));
  const when: string[] = [];
  if (parts[3] !== "*") when.push(chinese ? `${list(months)} 月` : `in ${list(months.map((m) => new Date(2024, m - 1, 1).toLocaleString("en", { month: "long" })))}`);
  if (parts[2] !== "*") when.push(chinese ? `${list(days)} 号` : `on day ${list(days)}`);
  if (parts[4] !== "*") {
    const work = weekdays.join() === "1,2,3,4,5";
    when.push(chinese ? (work ? "周一到周五" : `每${list(weekdays.map((w) => `周${WEEK_ZH[w]}`))}`) : work ? "Monday to Friday" : `on ${list(weekdays.map((w) => WEEK_EN[w]!))}`);
  }
  if (!when.length && parts[1] !== "*" && !every(1)) when.push(chinese ? "每天" : "every day");
  if (parts[0] === "*" && parts[1] === "*") when.push(chinese ? "每分钟" : "every minute");
  else if (every(0) && parts[1] === "*") when.push(chinese ? `每 ${every(0)} 分钟` : `every ${every(0)} minutes`);
  else if (parts[1] === "*") when.push(chinese ? `每小时的第 ${list(minutes)} 分` : `at minute ${list(minutes)} of every hour`);
  else if (every(1)) when.push(chinese ? `每 ${every(1)} 小时，第 ${list(minutes)} 分` : `every ${every(1)} hours at minute ${list(minutes)}`);
  else if (hours.length * minutes.length <= 6) when.push(`${chinese ? "" : "at "}${list(hours.flatMap((h) => minutes.map((m) => `${two(h)}:${two(m)}`)))}`);
  else when.push(chinese ? `${list(hours)} 点，第 ${parts[0] === "*" ? "每" : list(minutes)} 分` : `during hours ${list(hours)}, minute ${parts[0] === "*" ? "every" : list(minutes)}`);
  return when.join(chinese ? "，" : " ");
}
