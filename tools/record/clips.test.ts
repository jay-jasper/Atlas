import { expect, test } from "nsh/test";
import { nameOf, whenOf } from "./clips";
import { choices } from "./recorder";

test("名字和时间", () => {
  const now = new Date(2026, 11, 28, 15).getTime();
  expect(nameOf("/图片/Atlas/录屏 2026-12-28 15.00.00.mp4")).toBe("录屏 2026-12-28 15.00.00");
  expect(whenOf(new Date(2026, 11, 28, 9, 5).getTime(), now)).toBe("今天 9:05");
  expect(whenOf(new Date(2026, 11, 27, 23, 59).getTime(), now)).toBe("昨天 23:59");
  expect(whenOf(new Date(2026, 2, 3, 8, 0).getTime(), now)).toBe("3 月 3 日 8:00");
  expect(whenOf(new Date(2025, 2, 3, 8, 0).getTime(), now)).toBe("2025 年 3 月 3 日");
});
test("选过的设备拔掉了也列着", () => {
  const all = [{ id: "a", name: "内建麦克风" }];
  expect(choices(all, "不录", "").map((c) => c.title)).toEqual(["不录", "内建麦克风"]);
  expect(choices(all, "不录", "b").map((c) => c.value)).toEqual(["", "a", "b"]);
});
