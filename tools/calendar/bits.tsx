// 大窗口、菜单栏小窗和设置页都用的：日期怎么写、日历的颜色和勾选。
import { inkOn, look, page, perform, say, SideHead } from "atlas-sdk";
import { Text, View } from "nsh";
import { calendars, clock, hidden, showCalendar, startOf } from "./live";
import type { Often, Slot } from "./said";

export const text = (at: number, how: Intl.DateTimeFormatOptions) => new Date(at).toLocaleDateString(look().chinese ? "zh-CN" : "en-US", how);
export const weekday = (at: number) => text(at, { weekday: "short" });
export const longDay = (at: number) => text(at, { month: "long", day: "numeric", weekday: "short" });
/** 日历给的颜色不一定规矩。 */
export const tint = (e: { color: string }) => (/^#[0-9a-f]{6}$/i.test(e.color) ? e.color : "#888888");

export const OFTEN: Often[] = ["", "day", "workday", "week", "month", "year"];
export const oftenName = (often: Often) => ({ "": say("不重复", "Never"), day: say("每天", "Every day"), workday: say("每个工作日", "Every weekday"), week: say("每周", "Every week"), month: say("每月", "Every month"), year: say("每年", "Every year"), other: say("按它自己的规则", "Custom") })[often];
/** 例如“1月4日 周一 09:00–10:00，每周”。 */
export function whenText(e: Slot): string {
  const last = e.allDay ? Math.max(e.start, e.end - 1) : e.end;
  const same = startOf(e.start) === startOf(last);
  const day = e.allDay ? (same ? say(`${longDay(e.start)} 全天`, `${longDay(e.start)}, all day`) : `${longDay(e.start)} – ${longDay(last)}`)
    : same ? `${longDay(e.start)} ${clock(e.start)}–${clock(e.end)}` : `${longDay(e.start)} ${clock(e.start)} – ${longDay(e.end)} ${clock(e.end)}`;
  return [day, e.repeat ? oftenName(e.repeat) : ""].filter(Boolean).join(say("，", ", "));
}

/** 每份日历看不看，按账号分开。 */
export function CalendarList() {
  const accounts = () => [...new Set(calendars().map((c) => c.account))];
  return (
    <Each of={accounts()}>
      {(account) => (
        <>
          <SideHead>{account() || say("日历", "Calendars")}</SideHead>
          <Each of={calendars().filter((c) => c.account === account())} key={(c) => c.id}>
            {(c) => {
              const on = () => !hidden().includes(c().id);
              return (
                <View role="checkbox" accessibilityLabel={c().title} accessibilityState={{ checked: on() }} onPress={() => void perform(() => showCalendar(c().id, !on()))} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 28, paddingHorizontal: 10, gap: 9, borderRadius: 8, flexDirection: "row", alignItems: "center" }}>
                  <View style={{ width: 15, height: 15, borderRadius: 4, borderWidth: 2, borderColor: tint(c()), backgroundColor: on() ? tint(c()) : "transparent", alignItems: "center", justifyContent: "center" }}>
                    <If when={on()}><Text style={{ fontSize: 10, lineHeight: 12, fontWeight: 700, color: inkOn(tint(c())) }}>✓</Text></If>
                  </View>
                  <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: on() ? page().text : page().sub }}>{c().title}</Text>
                </View>
              );
            }}
          </Each>
        </>
      )}
    </Each>
  );
}
