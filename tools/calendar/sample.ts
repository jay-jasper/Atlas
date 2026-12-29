// 示例的一周：第一次打开、还没允许读日历时看，设置里的菜单栏预览也用。
import { say } from "atlas-sdk";
import { atMinute } from "./grid";
import type { Event } from "./live";

const make = (title: string, start: number, end: number, color: string, more: Partial<Event> = {}): Event => ({ id: title, title, start, end, color, allDay: false, calendar: "", calendarId: "", place: "", notes: "", writable: false, repeats: false, repeat: "", guests: 0, cut: false, ...more });
const [BLUE, GREEN, ORANGE] = ["#2f7de1", "#34a853", "#f29900"];
export const sample = (days: number[]): Event[] => {
  const on = (day: number, from: number, to: number) => [atMinute(days[day]!, from * 60), atMinute(days[day]!, to * 60)] as const;
  return [
    make(say("站会", "Stand-up"), ...on(1, 9.5, 10), BLUE), make(say("评审首页", "Homepage review"), ...on(1, 14, 15.5), BLUE, { place: say("二楼小会议室", "Room 2B") }), make(say("午饭", "Lunch"), ...on(2, 12, 13), GREEN),
    make(say("看牙", "Dentist"), ...on(3, 10, 11), GREEN), make(say("写周报", "Weekly report"), ...on(3, 14, 16), BLUE), make(say("接孩子", "School pick-up"), ...on(4, 16.5, 17), GREEN), make(say("站会", "Stand-up"), ...on(5, 9.5, 10), BLUE), make(say("长跑", "Long run"), ...on(6, 9, 10.5), ORANGE),
    make(say("出差", "Work trip"), days[2]!, days[3]!, BLUE, { allDay: true }),
  ].map((e, i) => ({ ...e, id: `sample${i}` }));
};
