// 问时间：“东京几点”“3 点纽约是几点”“纽约 9 点是几点”。时区和认时刻的办法和“换算时间”工具用的是同一份。
import { findTimes, offsetOf, placesIn, wall, type Zone } from "../../tools/shared/times";

export interface When {
  /** 例如 `15:04`，那边是哪天在 `day`。 */
  time: string;
  /** 说的是哪里的时间；空的是用户这里。 */
  place: Zone | null;
  /** 和用户这里比：那边的日子早一天是 -1。 */
  day: number;
  /** 比这里早几个小时，晚的是负数。 */
  ahead: number;
  /** 那边是星期几，周日是 0。 */
  weekday: number;
}

const NOW = /几点|时间|多少点|\btime\b|\bnow\b|\bclock\b/i;
const TO = /^\s*(?:时间)?\s*(?:是|换成|转成|等于|就是)?\s*(?:几点|多少|什么时间|什么时候)|^\s*(?:呢|$)/;

export function askTime(text: string, now: number, local: string): When | null {
  const places = placesIn(text);
  if (!places.length || places.length > 2) return null;
  const clock = findTimes(places.reduce((rest, { zone }) => rest.replaceAll(zone.zh, " ").replace(new RegExp(zone.en, "gi"), " "), text), now, local)[0];
  const answer = (at: number, zone: Zone | null): When => {
    const id = zone?.id ?? local;
    const [there, here] = [wall(at, id), wall(at, local)];
    const date = (of: number[]) => Date.UTC(of[0]!, of[1]! - 1, of[2]!);
    return {
      time: [there[3], there[4]].map((n) => String(n).padStart(2, "0")).join(":"), place: zone,
      day: Math.round((date(there) - date(here)) / 86_400_000), ahead: (offsetOf(at, id) - offsetOf(at, local)) / 3_600_000, weekday: new Date(date(there)).getUTCDay(),
    };
  };
  if (!clock) return places.length === 1 && NOW.test(text) ? answer(now, places[0]!.zone) : null;
  // 钟点在哪：第一个带“点”“:”或 am/pm 的数
  const at = text.search(/\d{1,2}\s*(?:[:：]\d|[点點时]|[ap]\.?m)/i);
  const [first, second] = places as [(typeof places)[number], (typeof places)[number] | undefined];
  if (second) {
    const [from, to] = first.at < at || !/\b(to|in)\b/i.test(text.slice(at, second.at)) ? [first, second] : [second, first];
    return answer(findTimes(`${from.zone.zh} ${text.slice(at).replace(from.zone.zh, "").replace(to.zone.zh, "")}`, now, local)[0]?.at ?? clock.at, to.zone);
  }
  // 地名在后面，而且问的是它那里几点：钟点是用户这里的
  const asksThere = first.at > at && (/[一-鿿]/.test(text) ? TO.test(text.slice(first.end)) && !/^\s*$/.test(text.slice(first.end)) : /\bto\b/i.test(text.slice(at, first.at)));
  if (asksThere) return answer(clock.at, first.zone);
  const there = findTimes(`${first.zone.zh} ${text.replace(first.zone.zh, "").replace(new RegExp(first.zone.en, "i"), "")}`, now, local)[0];
  return there ? answer(there.at, null) : null;
}
