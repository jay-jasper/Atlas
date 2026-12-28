// 用户打的"多久"或"到几点"，换成停下来的时刻。
/** 认不出是 `null`。"18:30"过了就算明天的。 */
export function untilOf(text: string, now: number): number | null {
  const typed = text.trim().toLowerCase().replace(/：/g, ":").replace(/半(?:个)?小时/, "30 分钟").replace(/个半小时/, " 小时 30 分钟");
  if (!typed) return null;
  const clock = /^(?:到|until\s*)?\s*(下午|晚上|上午|早上)?\s*(\d{1,2})(?::(\d{2})|\s*点\s*(半|\d{1,2})?\s*分?)\s*([ap]m)?$/.exec(typed) ?? /^(?:到|until\s*)?()(\d{1,2})()()\s*([ap]m)$/.exec(typed);
  if (clock) {
    let hour = Number(clock[2]);
    const minute = clock[4] === "半" ? 30 : Number(clock[3] || clock[4] || 0);
    if (/下午|晚上/.test(clock[1] ?? "") || clock[5] === "pm") hour = (hour % 12) + 12;
    else if (clock[5] === "am") hour %= 12;
    if (hour > 24 || minute > 59) return null;
    const at = new Date(now);
    at.setHours(hour, minute, 0, 0);
    if (at.getTime() <= now) at.setDate(at.getDate() + 1);
    return at.getTime();
  }
  let minutes = 0;
  const rest = typed.replace(/(\d+(?:\.\d+)?)\s*(小时|个小时|hours?|hrs?|h|分钟|分|minutes?|mins?|m)(?![a-z])/g, (_, n: string, unit: string) => {
    minutes += Number(n) * (/^(小时|个小时|h)/.test(unit) ? 60 : 1);
    return "";
  });
  if (/^\d+$/.test(typed)) minutes = Number(typed);
  else if (rest.trim()) return null;
  return minutes > 0 && minutes <= 7 * 24 * 60 ? now + Math.round(minutes * 60_000) : null;
}
