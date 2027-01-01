import { expect, test } from "nsh/test";
import { barNow, louder, menuOf } from "./bar";
import type { Device } from "./sound";

const out = (more: Partial<Device> = {}) => ({ id: "spk", name: "扬声器", now: true, muted: false, canMute: true, volume: 0.4, ...more }) as Device;

test("图标跟着音量，静音、调不了的也说得清", () => {
  const seen = [out(), out({ volume: 1 }), out({ volume: 0 }), out({ muted: true }), out({ volume: undefined }), undefined].map((one) => { const { parts, tip } = barNow(one); return [(parts![0] as { symbol: string }).symbol, tip]; });
  expect(seen).toEqual([["speaker.wave.2.fill", "扬声器  40%"], ["speaker.wave.3.fill", "扬声器  100%"], ["speaker.slash.fill", "扬声器  0%"], ["speaker.slash.fill", "扬声器  静音"], ["speaker.wave.3.fill", "扬声器"], ["speaker.slash.fill", "没有声音设备"]]);
});
test("滚一格调百分之二，不越过两头；正在用的喇叭打勾", () => {
  expect([louder(0.4, 1), louder(0.4, -3), louder(0.99, 5), louder(0.01, -5)]).toEqual([0.42, 0.34, 1, 0]);
  expect(menuOf([out(), out({ id: "bt", now: false })]).slice(0, 2)).toMatchObject([{ id: "use spk", on: true }, { id: "use bt", on: false }]);
});
