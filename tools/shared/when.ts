// 从一句话里认出哪天、几点、多久重复一次，剩下的是要做的事。待办和日历共用。
export type Repeat = "" | "day" | "workday" | "week" | "month";
export interface Said {
  title: string;
  /** `2026-12-28`；没说是 `null`。存日期不存时刻，换了时区还是那一天。 */
  day: string | null;
  /** 当天第几分钟；没说是 `null`。 */
  time: number | null;
  repeat: Repeat;
}
/** 日历要多认几样：到几点或者多长，每年一次。 */
export interface Meant extends Omit<Said, "repeat"> {
  repeat: Repeat | "year";
  /** 多少分钟；没说是 `null`。 */
  minutes: number | null;
  /** `day` 是用户说的，不是照几点推出来的。 */
  dated: boolean;
}

const two = (n: number) => String(n).padStart(2, "0");
export const keyOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export function dateOf(day: string): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}
export function plus(day: string, days: number): string {
  const d = dateOf(day);
  d.setDate(d.getDate() + days);
  return keyOf(d);
}
/** 那个月没有这一天就用最后一天。 */
function inMonth(year: number, month: number, date: number): string {
  return keyOf(new Date(year, month, Math.min(date, new Date(year, month + 1, 0).getDate())));
}
/** 下一次是哪天。`first` 是用户定的那天：每月 31 号，过了二月还是 31 号。 */
export function next(day: string, repeat: Repeat, first: string): string {
  const d = dateOf(day);
  if (repeat === "week") return plus(day, 7);
  if (repeat === "month") return inMonth(d.getFullYear(), d.getMonth() + 1, dateOf(first).getDate());
  // 工作日只看周一到周五，不看调休
  return plus(day, repeat === "workday" ? [1, 1, 1, 1, 1, 3, 2][d.getDay()]! : 1);
}

const DIGITS = "零一二三四五六七八九";
function count(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  const [tens, ones] = text.replaceAll("两", "二").replaceAll("〇", "零").split("十") as [string, string?];
  const digit = (c: string) => Math.max(0, DIGITS.indexOf(c));
  return ones === undefined ? digit(tens) : (tens ? digit(tens) : 1) * 10 + digit(ones);
}
const NUM = "(\\d{1,2}|[零〇一二两三四五六七八九十]{1,3})";
/** “周五的会”“Friday’s notes”说的是哪个会，不是什么时候做。 */
const NOT_OF = "(?!\\s*的|['’]s)";
const ON = "(?:\\b(?:on|by|due|at)\\s+)?";
const NAMES = "(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sunday)";
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)";
const weekday = (word: string) => (/^[a-z]/i.test(word) ? DAYS.indexOf(word.slice(0, 3).toLowerCase()) : "日一二三四五六".indexOf(word.replace("天", "日")));
const PERIOD = "(凌晨|早上|早晨|清晨|上午|中午|下午|傍晚|晚上|夜里)";

export function read(typed: string, now = new Date()): Said {
  const { title, day, time, repeat } = parse(typed, now, false);
  return { title, day, time, repeat: repeat as Repeat };
}
/** 日程：起止、多长、每年也认。 */
export const readEvent = (typed: string, now = new Date()): Meant => parse(typed, now, true);

function parse(typed: string, now: Date, event: boolean): Meant {
  let rest = typed.replace(/\s+/g, " ").trim().replace(/^(?:请?提醒我|记得|remind me(?: to)?\b)\s*/i, "")
    .replace(/今晚/g, "今天晚上").replace(/今早/g, "今天早上").replace(/明晚/g, "明天晚上").replace(/明早/g, "明天早上").replace(/每晚/g, "每天晚上").replace(/每早/g, "每天早上");
  const today = keyOf(now);
  const minute = now.getHours() * 60 + now.getMinutes();
  let [day, time, repeat, night]: [string | null, number | null, Repeat | "year", boolean] = [null, null, "", false];
  let minutes: number | null = null;
  /** 刚拿走的那段原来在哪。 */
  let cut = 0;
  /** 用户说死了哪天：时间过了也不往后挪。 */
  let fixed = false;
  const take = (pattern: string, use: (m: RegExpExecArray) => boolean | void): boolean => {
    const m = new RegExp(pattern, "i").exec(rest);
    if (!m || use(m) === false) return false;
    const [before, after] = [rest.slice(0, m.index), rest.slice(m.index + m[0].length)];
    cut = before.trimEnd().length;
    rest = `${before.trimEnd()}${/\s$/.test(before) || /^\s/.test(after) || /\s$/.test(m[0]) ? " " : ""}${after.trimStart()}`;
    return true;
  };
  /** 从今天算起最近的星期几，今天也算。 */
  const near = (to: number) => plus(today, (to - now.getDay() + 7) % 7);
  const monday = plus(today, -((now.getDay() + 6) % 7));
  const week = (word: string, ahead: number) => (ahead ? plus(monday, ahead * 7 + ((weekday(word) + 6) % 7)) : near(weekday(word)));
  const date = (y: number | null, m: number, d: number): boolean => {
    if (m < 1 || m > 12 || d < 1 || d > new Date(y ?? 2024, m, 0).getDate()) return false;
    const at = keyOf(new Date(y ?? now.getFullYear(), m - 1, d));
    day = y === null && at < today ? keyOf(new Date(now.getFullYear() + 1, m - 1, d)) : at;
    return (fixed = true);
  };
  /** 几号：这个月过了就是下个月。 */
  const nth = (d: number): boolean => {
    if (d < 1 || d > 31) return false;
    const at = inMonth(now.getFullYear(), now.getMonth(), d);
    day = at < today ? inMonth(now.getFullYear(), now.getMonth() + 1, d) : at;
    fixed = !repeat;
    return true;
  };
  const later = (minutes: number) => {
    const at = new Date(now.getTime() + minutes * 60_000);
    [day, time, fixed] = [keyOf(at), at.getHours() * 60 + at.getMinutes(), true];
  };
  const set = (hour: number, minutes: number, period = "", bare = true): boolean => {
    if (hour > 24 || minutes > 59) return false;
    let h = hour;
    if (/下午|傍晚|中午|p/i.test(period)) h = h < (period === "中午" ? 11 : 12) ? h + 12 : h;
    else if (/晚上|夜里/.test(period) || (night && !period)) {
      if (h >= 5 && h < 12) h += 12;
      else if (h === 12 || h < 5) h = (h % 12) + 24; // 晚上十二点、一点，已经是第二天
    } else if (/a|凌晨/i.test(period)) h %= 12;
    // 没说上午下午的一到五点，多半是下午
    else if (!period && bare && h >= 1 && h <= 5) h += 12;
    if (h >= 24) day = plus(day ?? today, 1);
    time = (h % 24) * 60 + minutes;
    return true;
  };

  /** 紧跟着开始的“到几点”。没说上午下午的，取开始以后最近的那个。 */
  const until = (): number | null => {
    let long: number | null = null;
    take(`(?<=^.{${cut}})\\s*(?:[-–—~～到至]|to\\b|until\\b)\\s*(?:${PERIOD}?\\s*(?:(\\d{1,2})[:：](\\d{2})|${NUM}\\s*[点點](?:钟|整|(半)|(一刻)|(三刻)|(\\d{2}|[一二三四五]?十[一二三四五六七八九]?)分?)?)|(\\d{1,2})(?::(\\d{2}))? ?([ap])\\.?m\\b)`, (m) => {
      const period = m[1] ?? m[11] ?? "";
      const [hour, minutes] = [count(m[2] ?? m[4] ?? m[9]!), m[5] ? 30 : m[6] ? 15 : m[7] ? 45 : m[8] ? count(m[8]) : Number(m[3] ?? m[10] ?? 0)];
      if (hour > 24 || minutes > 59) return false;
      const late = /下午|傍晚|中午|晚上|夜里|p/i.test(period);
      let end = (late ? (hour % 12) + (/晚上|夜里/.test(period) && hour === 12 ? 24 : 12) : /a|凌晨/i.test(period) ? hour % 12 : hour) * 60 + minutes;
      while (end <= time!) end += period ? 1440 : 720;
      long = end - time!;
      return true;
    });
    return long;
  };
  /** 多长：“半小时”“1.5 小时”“for 90 min”。“提前十分钟”“一小时的会”不是。 */
  const lasts = (): number | null => {
    let long: number | null = null;
    take("(?:\\bfor )?(?<!提前 ?|[\\d.:第])(\\d{1,3}(?:\\.\\d+)?|[一二两三四五六七八九十]{1,3}|半|\\bhalf an|\\ban?)\\s*个?(半)?\\s*(小时|钟头|分钟|hours?|hrs?|h|minutes?|mins?|m)(?![a-z])(?:\\s*(\\d{1,2})\\s*(?:分钟?|mins?\\b|m\\b))?(?!\\s*(?:之?前|以前|之?后|以后|的|before|early))", (m) => {
      const n = /^(?:半|half)/i.test(m[1]!) ? 0.5 : /^a/i.test(m[1]!) ? 1 : /^\d/.test(m[1]!) ? Number(m[1]) : count(m[1]!);
      long = Math.round((n + (m[2] ? 0.5 : 0)) * (/^(?:小时|钟头|h)/i.test(m[3]!) ? 60 : 1) + Number(m[4] ?? 0));
      return long > 0;
    });
    return long || null;
  };

  // 多久一次
  (event && take(`每年${NOT_OF}|\\bevery year\\b|\\b(?:yearly|annually)$`, () => void (repeat = "year")))
    || take(`每个?工作日${NOT_OF}|\\bevery weekday\\b|\\bon weekdays\\b`, () => void (repeat = "workday"))
    || take(`每个?(?:周|星期|礼拜)(?:([一二三四五六日天])(?!次))?(?:一次)?${NOT_OF}|\\bevery ${NAMES}s?\\b|\\bevery week\\b|\\bweekly$`, (m) => { repeat = "week"; if (m[1] ?? m[2]) day = near(weekday((m[1] ?? m[2])!)); })
    || take(`每个?月的?(?:${NUM}[号日])?${NOT_OF}|\\bevery month(?: on the (\\d{1,2})(?:st|nd|rd|th)?)?\\b|\\bmonthly$`, (m) => { repeat = "month"; return m[1] ?? m[2] ? nth(count((m[1] ?? m[2])!)) : undefined; })
    || take(`(?:每天|每日|天天)${NOT_OF}|\\bevery ?day\\b|\\bdaily$`, () => void (repeat = "day"));

  // 过多久
  const soon = take(`${NUM}\\s*分钟(?:之?后|以后)`, (m) => later(count(m[1]!)))
    || take(`(?:${NUM}|(半))\\s*个?(半)?\\s*小时(?:之?后|以后)`, (m) => later((m[2] ? 0.5 : count(m[1]!) + (m[3] ? 0.5 : 0)) * 60))
    || take("\\bin (\\d{1,3}|an?) ?(hours?|hrs?|h|minutes?|mins?|m)\\b", (m) => later((/^a/i.test(m[1]!) ? 1 : Number(m[1])) * (/^h/i.test(m[2]!) ? 60 : 1)));

  // 哪天
  let dated = soon || day !== null;
  if (!soon && !day) {
    take(`(大后天|后天|明天|明日|今天|今日)${NOT_OF}`, (m) => { day = plus(today, { 大后天: 3, 后天: 2, 明天: 1, 明日: 1 }[m[1]!] ?? 0); fixed = true; })
      || take(`${ON}\\b(day after tomorrow|tomorrow|today|tonight)\\b${NOT_OF}`, (m) => { const word = m[1]!.toLowerCase(); day = plus(today, word.startsWith("day") ? 2 : word === "tomorrow" ? 1 : 0); night = word === "tonight"; fixed = true; })
      || take(`(下下|下|这|本)?个?(?<![上一两三几])(?:周|星期|礼拜)([一二三四五六日天])(?![次起])${NOT_OF}`, (m) => void (day = week(m[2]!, m[1] === "下下" ? 2 : m[1] === "下" ? 1 : 0)))
      || take(`${ON}\\b(?:(next|this) )?${NAMES}\\b${NOT_OF}`, (m) => void (day = week(m[2]!, m[1]?.toLowerCase() === "next" ? 1 : 0)))
      || take(`(下)?(?:这|本)?个?周末${NOT_OF}|${ON}\\b(?:this|the) weekend\\b`, (m) => void (day = m[1] ? plus(monday, 12) : near(6)))
      || take(`下个?(?:周|星期|礼拜)${NOT_OF}|\\bnext week\\b`, () => void (day = plus(monday, 7)))
      || take(`下个?月(?:${NUM}[号日])?${NOT_OF}|\\bnext month\\b`, (m) => void (day = inMonth(now.getFullYear(), now.getMonth() + 1, m[1] ? count(m[1]) : 1)))
      || take(`(?<!\\d)(\\d{4})\\s*[-/.年]\\s*(\\d{1,2})\\s*[-/.月]\\s*(\\d{1,2})(?!\\d)[日号]?${NOT_OF}`, (m) => date(Number(m[1]), Number(m[2]), Number(m[3])))
      || take(`${NUM}\\s*月\\s*${NUM}\\s*[日号]?${NOT_OF}`, (m) => date(null, count(m[1]!), count(m[2]!)))
      || take(`${ON}\\b${MONTH}\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b`, (m) => date(null, MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) + 1, Number(m[2])))
      || take(`${ON}\\b(\\d{1,2})(?:st|nd|rd|th)? ${MONTH}\\b`, (m) => date(null, MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1, Number(m[1])))
      || take(`${ON}(?<![\\d/.])(\\d{1,2})/(\\d{1,2})(?![\\d/.])`, (m) => date(null, Number(m[1]), Number(m[2])))
      || take(`(?<![\\d第])${NUM}\\s*号(?![线楼门店院])${NOT_OF}`, (m) => nth(count(m[1]!)))
      || take(`${NUM}\\s*天(?:之?后|以后)|\\bin (\\d{1,3}) days?\\b`, (m) => { day = plus(today, count((m[1] ?? m[2])!)); fixed = true; })
      || take(`${NUM}\\s*个?(?:周|星期|礼拜)(?:之?后|以后)|\\bin (\\d{1,2}) weeks?\\b`, (m) => { day = plus(today, count((m[1] ?? m[2])!) * 7); fixed = true; });
    dated = day !== null;
  }

  // 几点
  if (time === null) {
    // 待办只要开始的钟点；日程的结束在下面认
    const clock = event ? "" : "(?:\\s*[-–~到至]\\s*\\d{1,2}[:：]\\d{2})?";
    const half = (m: RegExpExecArray, at: number) => { const [from, to] = [Number(m[at]) % 12 * 60 + Number(m[at + 1] ?? 0), Number(m[at + 2]) % 12 * 60 + Number(m[at + 3] ?? 0)]; return { from, to, long: (to - from + 720) % 720 || 720 }; };
    // “3-5pm”“11-1pm”：上午下午只写在后面
    (event && take(`${ON}(?:\\bfrom )?(?<![\\d:])(\\d{1,2})(?::(\\d{2}))? ?(?:[-–~]|to) ?(\\d{1,2})(?::(\\d{2}))? ?([ap])\\.?m\\b\\.?`, (m) => {
      if (Number(m[1]) > 12 || Number(m[3]) > 12) return false;
      const { from, to, long } = half(m, 1);
      const same = to > from ? m[5]! : /p/i.test(m[5]!) ? "a" : "p";
      minutes = long;
      return set(Number(m[1]), Number(m[2] ?? 0), same);
    })) || take(`${ON}(?<![\\d:])(\\d{1,2})(?::(\\d{2}))? ?([ap])\\.?m\\b\\.?`, (m) => (Number(m[1]) >= 1 && Number(m[1]) <= 12 ? set(Number(m[1]), Number(m[2] ?? 0), m[3]) : false))
      || take(`${ON}${PERIOD}?\\s*(?<![\\d:])(\\d{1,2})[:：](\\d{2})(?![\\d:])${clock}`, (m) => set(Number(m[2]), Number(m[3]), m[1], !m[2]!.startsWith("0")))
      // “早一点”“三点建议”不是时间
      || take(`(?<![早晚快慢多少大小高低好有差第\\d])${PERIOD}?\\s*${NUM}\\s*[点點](?:钟|整|(半)|(一刻)|(三刻)|(\\d{2}|[一二三四五]?十[一二三四五六七八九]?|零[一二三四五六七八九])分?(?![\\d个位名人块元]))?(?!建议|意见|要求|问题|想法|内容|外卖|[点赞子]|\\s*的)`, (m) => {
        const minutes = m[3] ? 30 : m[4] ? 15 : m[5] ? 45 : m[6] ? count(m[6]) : null;
        if (m[2] === "一" && !m[1] && minutes === null && !day) return false;
        return set(count(m[2]!), minutes ?? 0, m[1]);
      })
      || take("\\bat (\\d{1,2})(?::(\\d{2}))?\\b(?!:)", (m) => set(Number(m[1]), Number(m[2] ?? 0)))
      || take(`${ON}\\b(noon|midnight)\\b|中午${NOT_OF}`, (m) => (m[1]?.toLowerCase() === "midnight" ? set(24, 0, "x") : set(12, 0, "x")));
  }

  if (event && time !== null && minutes === null) minutes = until() ?? lasts();

  if (repeat || (time !== null && !day)) day ??= today;
  if ((repeat as Repeat) === "workday" && [0, 6].includes(dateOf(day!).getDay())) day = next(day!, "workday", day!);
  // 今天这个点已经过了，说的是下一次
  if (day === today && time !== null && time <= minute && !fixed) day = (repeat as string) === "year" ? plus(day, 1) : repeat ? next(day, repeat, day) : plus(day, new RegExp(NAMES + "|周|星期|礼拜", "i").test(typed) ? 7 : 1);
  const title = rest.replace(/\s+(?:at|on|by|in|due)$/i, "").replace(/^[\s,，。、;；:：-]+|[\s,，。、;；:：-]+$/g, "");
  return { title, day, time, repeat, minutes, dated };
}
