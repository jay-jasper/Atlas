import { expect, test } from "nsh/test";
import { enough, factsOf, faultOf, type Look, mega, wordsOf } from "./link";

const good: Look = { up: true, wifi: true, signal: -52, router: 4, outer: "ok", delay: 30 };
const down: Look = { up: true, wifi: true, signal: -52, outer: "down" };
const twice = (one: Look) => faultOf([good, one, one]);
test("断在哪一段", () => {
  expect(faultOf([])).toBe(null);
  expect(faultOf([{ up: false }])).toBe("off");
  expect([twice(good), twice({ ...good, outer: "login" }), twice(down), twice({ ...down, router: 5 }), twice({ ...down, signal: -82 }), twice({ ...good, signal: -82 })]).toEqual(["fine", "login", "router", "outer", "weak", "weak"]);
  expect([twice({ ...good, outer: "dns" }), twice({ ...good, outer: "web" })]).toEqual(["dns", "web"]);
});
test("只丢一次不算断；刚打开没得比先不说；从不答话的路由器分不清就直说", () => {
  expect(faultOf([good, good, down])).toBe("fine");
  expect(faultOf([down])).toBe(null);
  expect(faultOf([down, down])).toBe("unsure");
  expect(faultOf(Array(5).fill(down), true)).toBe("router");
  expect(faultOf([{ ...good, router: undefined }, { ...good, router: undefined }, { ...good, router: undefined }])).toBe("fine");
});
test("慢要看好几次的中间数；插网线不说信号", () => {
  expect(faultOf([good, good, { ...good, router: 900 }])).toBe("fine");
  expect(faultOf([1, 2, 3].map(() => ({ ...good, router: 150 })))).toBe("near");
  expect(faultOf([1, 2, 3].map(() => ({ ...good, delay: 700 })))).toBe("far");
  const wired: Look = { up: true, wifi: false, router: 0.6, outer: "ok", delay: 12 };
  expect([faultOf([wired, wired, wired]), wordsOf("fine", wired).note, factsOf(wired).map((one) => one.value)]).toEqual(["fine", "路由器和互联网均正常", ["网线", "0.6 ms", "12 ms"]]);
  expect(factsOf({ ...good, router: undefined }).map((one) => one.value)).toEqual(["好", "无响应", "30 ms"]);
});
test("测速写成兆，说够做什么", () => {
  expect([mega(312e6), mega(4.26e6), mega(1.2e9), mega(1e9)]).toEqual(["312 Mbps", "4.3 Mbps", "1.2 Gbps", "1 Gbps"]);
  expect([enough({ down: 312e6, up: 48e6 }), enough({ down: 30e6, up: 1e6 }), enough({ down: 1e6, up: 1e6 })]).toEqual(["可供多人同时观看 4K 视频", "可流畅观看 4K 视频，上传慢，视频会议可能卡", "速度很慢，打开网页也需要等待"]);
});
