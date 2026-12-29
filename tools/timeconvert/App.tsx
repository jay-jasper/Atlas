import { Answers, type Result, results, say, look, setting, tool } from "atlas-sdk";
import { explain, findTimes, nextRuns, offsetOf, stamp, wall, type Zone, zoneNamed } from "../shared/times";

const LOCAL = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const two = (n: number) => String(n).padStart(2, "0");
const WEEK = () => (look().chinese ? ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);

function written(at: number, zone: string): string {
  const [y, mo, d, h, mi, s] = wall(at, zone) as [number, number, number, number, number, number];
  return `${y}-${two(mo)}-${two(d)} ${WEEK()[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]} ${two(h)}:${two(mi)}${s ? `:${two(s)}` : ""}`;
}
function away(at: number): string {
  const minutes = Math.round((at - Date.now()) / 60_000);
  const n = Math.abs(minutes);
  const [count, zh, en] = n < 60 ? [n, "分钟", "minutes"] : n < 48 * 60 ? [Math.round(n / 60), "小时", "hours"] : [Math.round(n / 1440), "天", "days"];
  return minutes >= 0 ? say(`${count} ${zh}后`, `in ${count} ${en}`) : say(`${count} ${zh}前`, `${count} ${en} ago`);
}

/** 用户另外想看的时区，不和这台电脑的重复。 */
function others(at: number): Zone[] {
  const mine = offsetOf(at, LOCAL);
  return (setting<string>("zones") ?? "").split(/[,，、]/).flatMap((name) => zoneNamed(name) ?? []).filter((zone) => offsetOf(at, zone.id) !== mine);
}

function all(at: number, from: Zone | null): Result[] {
  const iso = new Date(at).toISOString().replace(".000Z", "Z");
  const label = from ? say(`${from.zh}，换成你这里`, `${from.en}, in your time`) : say("你这里", "Your time");
  return [
    { title: written(at, LOCAL), note: `${label}，${away(at)}` },
    ...others(at).map((zone) => ({ title: written(at, zone.id), note: say(zone.zh, zone.en) })),
    { title: String(Math.floor(at / 1000)), note: say("时间戳，秒", "Timestamp in seconds") },
    { title: iso, note: "ISO 8601" },
  ];
}

function convert(text: string, now: boolean): Result[] {
  const line = text.trim();
  if (!line) return now ? all(Date.now(), null) : [];
  const plain = explain(line, look().chinese);
  if (plain) return [{ title: plain, note: "cron" }, ...nextRuns(line, Date.now(), LOCAL, 5).map((at) => ({ title: written(at, LOCAL), note: away(at) }))];
  const at = stamp(line);
  if (at !== null) return all(at, null);
  const found = findTimes(line, Date.now(), LOCAL);
  // 缩写有歧义：每种都只给换算好的那一行
  return found.length > 1 ? found.map(({ at: when, zone }) => ({ title: written(when, LOCAL), note: say(`如果是${zone!.zh}`, `If ${zone!.en}`) })) : found.flatMap((one) => all(one.at, one.zone));
}

results((text) => convert(text, false));
tool({
  convert: {
    view: (input) => (
      <Answers
        find={(text) => convert(text, true)}
        text={input.text}
        placeholder={say("打时间、时间戳或 cron", "Type a time, a timestamp or cron")}
        hint=""
        empty={say("没找到时间。可以写“明天下午 3 点 纽约”“1700000000”“0 9 * * 1-5”", "No time found. Try “3pm EST tomorrow”, “1700000000” or “0 9 * * 1-5”")}
      />
    ),
  },
});
